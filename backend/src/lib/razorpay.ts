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
