import crypto from 'crypto';
import mongoose from 'mongoose';
import { Order, type OrderDoc } from '../models/Order';
import { Product } from '../models/Product';
import type { cancelReasonValues, RefundStatus } from './cancel-reasons';
import { RefundRejected, createRefund, fetchPaymentRefunds, refundReference, type RazorpayRefund } from './razorpay';

type Refund = {
  status: RefundStatus;
  key?: string | null;
  amount?: number | null;
  razorpayRefundId?: string | null;
  reference?: string | null;
  error?: string | null;
  checkedAt?: Date | null;
};

const newKey = (order: OrderDoc) => `rf_${order._id.toString()}_${crypto.randomBytes(6).toString('hex')}`;

/** Cancel an undispatched paid order and restore its stock in one transaction. */
export async function cancelPaidOrder(order: OrderDoc, reason: (typeof cancelReasonValues)[number]) {
  return mongoose.connection.transaction(async (session) => {
    const cancelled = await Order.findOneAndUpdate(
      { _id: order._id, paymentStatus: 'paid', orderStatus: { $ne: 'cancelled' }, shipmentStatus: { $nin: ['shipped', 'delivered'] } },
      {
        $set: {
          orderStatus: 'cancelled',
          cancelReason: reason,
          stockReleased: true,
          refund: { status: 'requested', key: newKey(order), amount: order.total, checkedAt: new Date() },
        },
      },
      { session, returnDocument: 'after' }
    );
    if (!cancelled) return null;
    if (order.stockReleased) return cancelled;

    const missing: string[] = [];
    for (const item of cancelled.items) {
      const result = await Product.updateOne(
        { _id: item.productId, variants: { $elemMatch: { size: item.size, colour: item.colour } } },
        { $inc: { 'variants.$.stock': item.quantity } },
        { session }
      );
      // A renamed or deleted variant must not hold up the customer's refund.
      if (result.modifiedCount !== 1) missing.push(`${item.productName} (${item.size} / ${item.colour}) × ${item.quantity}`);
    }
    if (!missing.length) return cancelled;
    return Order.findOneAndUpdate(
      { _id: order._id },
      { $set: { unrestockedItems: missing } },
      { session, returnDocument: 'after' }
    ).orFail();
  });
}

const sum = (refunds: RazorpayRefund[]) => refunds.reduce((total, refund) => total + refund.amount, 0);
const activeRefunds = (refunds: RazorpayRefund[]) => refunds.filter((refund) => refund.status !== 'failed');
const reload = (order: OrderDoc): Promise<OrderDoc> => Order.findById(order._id).orFail().exec();

/** Write only if nobody changed the refund since it was read. Processed is final. */
async function save(order: OrderDoc, refund: Refund, done = false): Promise<OrderDoc | null> {
  return Order.findOneAndUpdate(
    {
      _id: order._id,
      orderStatus: 'cancelled',
      paymentStatus: 'paid',
      'refund.key': order.refund?.key ?? null,
      'refund.status': order.refund?.status ?? null,
    },
    { $set: { refund: { ...refund, checkedAt: new Date() }, ...(done && { paymentStatus: 'refunded' }) } },
    { returnDocument: 'after' }
  );
}

function current(order: OrderDoc): Refund {
  const refund = order.refund;
  return {
    status: refund?.status ?? 'requested',
    key: refund?.key,
    amount: refund?.amount,
    razorpayRefundId: refund?.razorpayRefundId,
    reference: refund?.reference,
    error: refund?.error,
  };
}

/** Record what Razorpay reports. Returns null when part of the payment is still unrefunded. */
async function recordCovered(order: OrderDoc, refunds: RazorpayRefund[]): Promise<OrderDoc | null> {
  const active = activeRefunds(refunds);
  if (sum(active) < order.total) return null;
  const done = sum(active.filter((refund) => refund.status === 'processed')) >= order.total;
  const latest = active.find((refund) => refund.receipt && refund.receipt === order.refund?.key) ?? active[0];
  const write = (target: OrderDoc) => save(target, {
    ...current(target),
    status: done ? 'processed' : 'pending',
    razorpayRefundId: latest.id,
    reference: refundReference(latest),
    error: null,
  }, done);
  const saved = await write(order);
  if (saved) return saved;
  const fresh = await reload(order);
  return (await write(fresh)) ?? reload(order);
}

function trackable(order: OrderDoc): boolean {
  return order.orderStatus === 'cancelled' && order.paymentStatus === 'paid' && Boolean(order.razorpayPaymentId);
}

/** Refresh refund status from Razorpay without moving money. */
export async function syncRefund(order: OrderDoc): Promise<OrderDoc> {
  if (!trackable(order)) return order;
  const refunds = await fetchPaymentRefunds(order.razorpayPaymentId!);
  const covered = await recordCovered(order, refunds);
  if (covered) return covered;
  if (!order.refund) return order;

  const state = current(order);
  const ours = refunds.find((refund) => state.key && refund.receipt === state.key);
  const failed = ours?.status === 'failed' || state.status === 'pending';
  const next: Refund = failed
    ? { ...state, status: 'failed', razorpayRefundId: ours?.id ?? state.razorpayRefundId, error: 'Razorpay could not complete this refund.' }
    : state;
  return (await save(order, next)) ?? reload(order);
}

/** Refund whatever part of the payment has not been refunded. Safe to call repeatedly. */
export async function issueRefund(order: OrderDoc): Promise<OrderDoc> {
  if (!trackable(order)) return order;
  const paymentId = order.razorpayPaymentId!;
  let refunds: RazorpayRefund[];
  try {
    refunds = await fetchPaymentRefunds(paymentId);
  } catch {
    if (!order.refund) throw new Error('Could not reach Razorpay. No refund was started.');
    return (await save(order, { ...current(order), error: 'Could not reach Razorpay. Please try again.' })) ?? reload(order);
  }
  const covered = await recordCovered(order, refunds);
  if (covered) return covered;

  const remaining = order.total - sum(activeRefunds(refunds));
  const state = current(order);
  // Reuse the key of an unconfirmed request so Razorpay cannot refund it twice.
  const reuse = state.status === 'requested' && state.key && state.amount === remaining &&
    !refunds.some((refund) => refund.receipt === state.key);
  const key = reuse ? state.key! : newKey(order);
  const claimed = await save(order, { status: 'requested', key, amount: remaining });
  if (!claimed) return reload(order);

  try {
    const created = await createRefund(paymentId, remaining, key);
    const all = [created, ...refunds.filter((refund) => refund.id !== created.id)];
    const recorded = await recordCovered(claimed, all);
    if (recorded) return recorded;
    return (await save(claimed, {
      status: 'failed', key, amount: remaining, razorpayRefundId: created.id,
      error: 'Razorpay could not complete this refund.',
    })) ?? reload(order);
  } catch (err) {
    const rejected = err instanceof RefundRejected;
    if (rejected) {
      // An earlier copy may have gone through, so look again before calling it failed.
      try {
        const latest = await recordCovered(claimed, await fetchPaymentRefunds(paymentId));
        if (latest) return latest;
      } catch {
        return (await save(claimed, { ...current(claimed), error: 'Razorpay has not confirmed this refund yet.' })) ?? reload(order);
      }
    }
    console.error('Refund not completed', order.orderNumber, err instanceof Error ? err.message : '');
    return (await save(claimed, {
      ...current(claimed),
      status: rejected ? 'failed' : 'requested',
      error: rejected ? (err as Error).message : 'Razorpay has not confirmed this refund yet. Retrying is safe.',
    })) ?? reload(order);
  }
}

/** Keep a pending refund fresh for the customer even when webhooks are off. */
export async function refreshStaleRefund(order: OrderDoc): Promise<OrderDoc> {
  if (order.refund?.status !== 'pending') return order;
  const age = Date.now() - (order.refund.checkedAt?.getTime() ?? 0);
  if (age < 10 * 60_000) return order;
  return syncRefund(order).catch(() => order);
}
