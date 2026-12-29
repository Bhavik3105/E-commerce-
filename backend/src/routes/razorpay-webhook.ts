import type { RequestHandler } from 'express';
import { config } from '../config';
import { recordCapture } from '../lib/payments';
import { razorpayPayment, webhookSignatureMatches } from '../lib/razorpay';
import { syncRefund } from '../lib/refunds';
import { Order } from '../models/Order';

export const razorpayWebhook: RequestHandler = async (req, res) => {
  if (!config.razorpayWebhookSecret) {
    res.sendStatus(503);
    return;
  }
  if (!Buffer.isBuffer(req.body) || !webhookSignatureMatches(req.body, req.get('X-Razorpay-Signature') ?? '')) {
    res.sendStatus(401);
    return;
  }

  let event;
  try {
    event = JSON.parse(req.body.toString('utf8'));
  } catch {
    res.sendStatus(400);
    return;
  }
  if (['refund.created', 'refund.processed', 'refund.failed'].includes(event?.event)) {
    const paymentId = event.payload?.refund?.entity?.payment_id;
    if (typeof paymentId !== 'string' || !paymentId) {
      res.sendStatus(400);
      return;
    }
    // Events can arrive out of order, so read the current refunds from Razorpay.
    const refunded = await Order.findOne({ razorpayPaymentId: paymentId, orderStatus: 'cancelled' });
    if (refunded) await syncRefund(refunded);
    res.sendStatus(204);
    return;
  }
  if (event?.event !== 'payment.captured' && event?.event !== 'order.paid') {
    res.sendStatus(204);
    return;
  }
  const payment = razorpayPayment.safeParse(event.payload?.payment?.entity);
  if (!payment.success) {
    res.sendStatus(400);
    return;
  }
  if (event.event === 'order.paid') {
    const entity = event.payload?.order?.entity;
    if (entity?.id !== payment.data.order_id || entity.status !== 'paid' ||
        entity.amount_paid !== payment.data.amount || entity.currency !== payment.data.currency) {
      res.sendStatus(400);
      return;
    }
  }

  const order = await Order.findOne({ razorpayOrderId: payment.data.order_id });
  if (!order) {
    // The same Razorpay account may also receive payments outside this store.
    res.sendStatus(204);
    return;
  }
  if (!await recordCapture(order, payment.data)) {
    console.error('Payment mismatch for order', order.orderNumber);
    res.sendStatus(409);
    return;
  }
  res.sendStatus(204);
};
