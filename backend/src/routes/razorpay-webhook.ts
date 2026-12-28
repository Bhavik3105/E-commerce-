import type { RequestHandler } from 'express';
import { config } from '../config';
import { recordCapture } from '../lib/payments';
import { razorpayPayment, webhookSignatureMatches } from '../lib/razorpay';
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
