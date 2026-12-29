import { Order, toPublicOrder, type OrderDoc } from '../models/Order';
import { mailConfigured, sendAdminOrderEmail, sendLateCaptureAlert, sendOrderPlacedEmail } from './mail';
import { fetchOrderPayments, type RazorpayPayment } from './razorpay';

function notifyCapture(order: OrderDoc): void {
  if (!mailConfigured()) return;
  if (order.lateCapture) {
    void sendLateCaptureAlert(order.orderNumber).catch(() => console.error('Late payment alert failed', order.orderNumber));
    return;
  }
  const details = toPublicOrder(order);
  void sendOrderPlacedEmail(details).catch(() => console.error('Order confirmation email failed', order.orderNumber));
  void sendAdminOrderEmail(details).catch(() => console.error('Admin order email failed', order.orderNumber));
}

// Only a verified webhook or an authenticated Razorpay API response may supply the payment.
export async function recordCapture(order: OrderDoc, payment: RazorpayPayment): Promise<OrderDoc | null> {
  if (payment.status !== 'captured' || !payment.captured || payment.amount_refunded ||
      payment.order_id !== order.razorpayOrderId || payment.amount !== order.total ||
      payment.currency !== order.currency || payment.currency !== 'INR') {
    return null;
  }

  const match = {
    _id: order._id,
    razorpayOrderId: payment.order_id,
    total: payment.amount,
    currency: payment.currency,
  };
  const paid = { paymentStatus: 'paid', razorpayPaymentId: payment.id };

  // The callback, status checks and both webhook types can race. Only the winner sends mail.
  const confirmed = await Order.findOneAndUpdate(
    { ...match, paymentStatus: 'pending', orderStatus: 'pending', stockReleased: false },
    { $set: { ...paid, orderStatus: 'confirmed' }, $unset: { reservationCheckAt: 1 } },
    { returnDocument: 'after' }
  );
  if (confirmed) {
    notifyCapture(confirmed);
    return confirmed;
  }

  // Never reopen a cancelled order or sell stock that may have been allocated elsewhere.
  const late = await Order.findOneAndUpdate(
    { ...match, orderStatus: 'cancelled', paymentStatus: { $in: ['pending', 'failed'] } },
    { $set: { ...paid, lateCapture: true, cancelReason: 'payment_issue' } },
    { returnDocument: 'after' }
  );
  if (late) {
    console.warn('Captured payment requires refund review', late.orderNumber);
    notifyCapture(late);
    return late;
  }

  return Order.findOne({
    ...match,
    razorpayPaymentId: payment.id,
    paymentStatus: { $in: ['paid', 'refunded'] },
  });
}

export async function reconcilePayment(order: OrderDoc, expectedPaymentId?: string) {
  const lateCallback = expectedPaymentId && order.paymentStatus === 'failed' && order.orderStatus === 'cancelled';
  if (!order.razorpayOrderId || (order.paymentStatus !== 'pending' && !lateCallback)) {
    return { order, canCancel: false };
  }
  const attempts = await fetchOrderPayments(order.razorpayOrderId);
  const captured = attempts.find((attempt) => attempt.status === 'captured');
  if (captured) {
    if (expectedPaymentId && captured.id !== expectedPaymentId) {
      throw new Error('Razorpay returned a different payment');
    }
    const saved = await recordCapture(order, captured);
    if (!saved) throw new Error('Razorpay capture does not match the order');
    return { order: saved, canCancel: false };
  }
  // A failed attempt is not a failed order: Razorpay allows another attempt.
  return { order, canCancel: attempts.every((attempt) => attempt.status === 'failed' && !attempt.captured) };
}
