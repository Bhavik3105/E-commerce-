import crypto from 'crypto';
import { z } from 'zod';
import { config } from '../config';

export function razorpayConfigured(): boolean {
  return Boolean(config.razorpayKeyId && config.razorpayKeySecret);
}

export class RazorpayError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function authorization(): string {
  const auth = Buffer.from(`${config.razorpayKeyId}:${config.razorpayKeySecret}`).toString('base64');
  return `Basic ${auth}`;
}

export async function createRazorpayOrder(amount: number, receipt: string): Promise<{ id: string; amount: number; currency: string }> {
  if (!Number.isInteger(amount) || amount < 100) {
    throw new RazorpayError('The order total must be at least ₹1.', 400);
  }
  const response = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: {
      Authorization: authorization(),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ amount, currency: 'INR', receipt }),
  });
  const body = (await response.json().catch(() => ({}))) as {
    id?: string;
    amount?: number;
    currency?: string;
    error?: { description?: string };
  };
  if (response.status === 401) {
    throw new RazorpayError('Razorpay rejected the API keys.', 401);
  }
  if (!response.ok || !body.id || body.amount !== amount) {
    throw new RazorpayError(body.error?.description || 'Razorpay could not start this payment.', 500);
  }
  return { id: body.id, amount: body.amount, currency: body.currency || 'INR' };
}

function signatureMatches(data: Buffer | string, signature: string, secret: string): boolean {
  if (!secret || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = crypto.createHmac('sha256', secret).update(data).digest();
  return crypto.timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}

export function paymentSignatureMatches(orderId: string, paymentId: string, signature: string): boolean {
  return signatureMatches(`${orderId}|${paymentId}`, signature, config.razorpayKeySecret);
}

export function webhookSignatureMatches(rawBody: Buffer, signature: string): boolean {
  return signatureMatches(rawBody, signature, config.razorpayWebhookSecret);
}

export const razorpayPayment = z.object({
  id: z.string().min(1),
  order_id: z.string().min(1),
  amount: z.number().int().positive(),
  currency: z.string().min(1),
  status: z.enum(['created', 'authorized', 'captured', 'refunded', 'failed']),
  captured: z.boolean(),
  amount_refunded: z.number().int().nonnegative().optional(),
});

export type RazorpayPayment = z.infer<typeof razorpayPayment>;

const paymentList = z.object({ count: z.number().int(), items: z.array(razorpayPayment) });

export async function fetchOrderPayments(orderId: string): Promise<RazorpayPayment[]> {
  if (!razorpayConfigured()) throw new RazorpayError('Payments are not configured.', 503);
  const response = await fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(orderId)}/payments`, {
    headers: { Authorization: authorization() },
    signal: AbortSignal.timeout(5000),
  });
  const result = paymentList.safeParse(response.ok ? await response.json() : null);
  if (!result.success || result.data.count !== result.data.items.length ||
      result.data.items.some((payment) => payment.order_id !== orderId)) {
    throw new RazorpayError('Payment status is unavailable.', 503);
  }
  return result.data.items;
}

const razorpayRefund = z.object({
  id: z.string().min(1),
  payment_id: z.string().min(1),
  amount: z.number().int().positive(),
  currency: z.string().min(1),
  status: z.enum(['pending', 'processed', 'failed']),
  receipt: z.string().nullish(),
  acquirer_data: z.unknown().optional(),
});

export type RazorpayRefund = z.infer<typeof razorpayRefund>;

const refundList = z.object({ count: z.number().int(), items: z.array(razorpayRefund) });

export function refundReference(refund: RazorpayRefund): string | undefined {
  const data = refund.acquirer_data;
  if (!data || typeof data !== 'object') return undefined;
  for (const field of ['rrn', 'arn', 'utr']) {
    const value = (data as Record<string, unknown>)[field];
    if (typeof value === 'string' && value) return value;
  }
  return undefined;
}

export async function fetchPaymentRefunds(paymentId: string): Promise<RazorpayRefund[]> {
  if (!razorpayConfigured()) throw new RazorpayError('Payments are not configured.', 503);
  const response = await fetch(
    `https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}/refunds?count=100`,
    { headers: { Authorization: authorization() }, signal: AbortSignal.timeout(5000) }
  );
  const result = refundList.safeParse(response.ok ? await response.json() : null);
  if (!result.success || result.data.count !== result.data.items.length || result.data.items.length >= 100 ||
      result.data.items.some((refund) => refund.payment_id !== paymentId || refund.currency !== 'INR')) {
    throw new RazorpayError('Refund status is unavailable.', 503);
  }
  return result.data.items;
}

/** Razorpay definitely refused this refund, so no money moved. */
export class RefundRejected extends Error {}

export async function createRefund(paymentId: string, amount: number, key: string): Promise<RazorpayRefund> {
  if (!razorpayConfigured()) throw new RazorpayError('Payments are not configured.', 503);
  const response = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}/refund`, {
    method: 'POST',
    headers: { Authorization: authorization(), 'Content-Type': 'application/json', 'X-Refund-Idempotency': key },
    body: JSON.stringify({ amount, speed: 'normal', receipt: key }),
    signal: AbortSignal.timeout(8000),
  });
  const body = (await response.json().catch(() => ({}))) as { error?: { description?: string } };
  if (response.status === 400 || response.status === 401 || response.status === 403 || response.status === 404) {
    const reason = body.error?.description || 'Razorpay refused this refund.';
    // These can mean an earlier copy of the same request exists or is still running.
    if (/in progress|duplicate/i.test(reason)) throw new RazorpayError(reason, 503);
    throw new RefundRejected(reason);
  }
  const result = razorpayRefund.safeParse(response.ok ? body : null);
  if (!result.success || result.data.payment_id !== paymentId || result.data.amount !== amount ||
      result.data.currency !== 'INR') {
    throw new RazorpayError('Razorpay did not confirm the refund.', 503);
  }
  return result.data;
}
