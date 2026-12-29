import mongoose from 'mongoose';
import { Order, type OrderDoc } from '../models/Order';
import { Product } from '../models/Product';
import { reconcilePayment } from './payments';

const minute = 60_000;
export const reservationDuration = 30 * minute;
const retryDelay = 5 * minute;
const pending = { paymentStatus: 'pending', orderStatus: 'pending', stockReleased: false } as const;

export async function cancelPendingOrder(order: OrderDoc, expiredAt?: Date) {
  // Claim and restock in the same transaction, even if a dismiss and a sweep race.
  return mongoose.connection.transaction(async (session) => {
    const cancelled = await Order.findOneAndUpdate(
      {
        _id: order._id, ...pending,
        razorpayOrderId: order.razorpayOrderId ?? null,
        ...(expiredAt && { reservationCheckAt: order.reservationCheckAt }),
      },
      {
        $set: {
          paymentStatus: 'failed', orderStatus: 'cancelled', stockReleased: true,
          ...(expiredAt && { reservationExpiredAt: expiredAt }),
        },
        $unset: { reservationCheckAt: 1 },
      },
      { session, returnDocument: 'after' }
    );
    if (!cancelled) return Order.findById(order._id).session(session).orFail();
    for (const item of cancelled.items) {
      const result = await Product.updateOne(
        {
          _id: item.productId,
          variants: { $elemMatch: { size: item.size, colour: item.colour } },
        },
        { $inc: { 'variants.$.stock': item.quantity } },
        { session }
      );
      if (result.modifiedCount !== 1) throw new Error('Could not restore reserved stock');
    }
    return cancelled;
  });
}

export async function checkExpiredReservations(now = new Date()) {
  for (let i = 0; i < 20; i++) {
    // Moving the next check forward claims one order across replicas. A crash,
    // ambiguous payment or failed stock update automatically becomes retryable.
    const order = await Order.findOneAndUpdate(
      { ...pending, reservationCheckAt: { $lte: now }, razorpayPaymentId: null },
      { $set: { reservationCheckAt: new Date(now.getTime() + retryDelay) } },
      { sort: { reservationCheckAt: 1 }, returnDocument: 'after' }
    );
    if (!order) return;
    try {
      // An unlinked checkout was never handed to the browser. Otherwise only
      // release when Razorpay reports no attempts or exclusively failed ones.
      if (!order.razorpayOrderId || (await reconcilePayment(order)).canCancel) {
        await cancelPendingOrder(order, now);
      }
    } catch (error) {
      console.error('Reservation check will retry', order.orderNumber,
        error instanceof Error ? error.message : 'Unknown error');
    }
  }
}

let nextRun = 0;
let running = false;

export function runReservationCheckIfDue() {
  if (running || Date.now() < nextRun || mongoose.connection.readyState !== 1) return;
  running = true;
  nextRun = Date.now() + minute;
  void checkExpiredReservations()
    .catch(() => console.error('Reservation sweep failed; will retry'))
    .finally(() => { running = false; });
}
