// Run with `node --import tsx --test test/payments.test.ts` and mongod on PATH.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import mongoose from 'mongoose';
import nodemailer from 'nodemailer';
import { app } from '../src/app';
import { config } from '../src/config';
import { signCustomerToken } from '../src/lib/customer-auth';
import { checkExpiredReservations } from '../src/lib/reservations';
import { adminToken } from '../src/lib/admin-auth';
import { Customer } from '../src/models/Customer';
import { Order } from '../src/models/Order';
import { Product } from '../src/models/Product';

test('Razorpay payment recovery', async (t) => {
  // Never use the configured Atlas database, API keys, or SMTP transport.
  Object.assign(config, {
    mongoUri: '', adminPassword: 'test-only', razorpayKeyId: 'test', razorpayKeySecret: 'api-test',
    razorpayWebhookSecret: 'hook-test', smtpHost: 'test', smtpUser: 'test', smtpPass: 'test',
    mailFrom: 'shop@example.test', adminEmail: 'admin@example.test',
  });
  const mail: string[] = [];
  t.mock.method(nodemailer, 'createTransport', () => ({
    sendMail: async ({ subject }: { subject: string }) => mail.push(subject),
  }));

  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = (probe.address() as AddressInfo).port;
  probe.close();
  await once(probe, 'close');
  const dir = await mkdtemp(join(tmpdir(), 'jummip-payment-test-'));
  const mongo = spawn('mongod', ['--dbpath', dir, '--port', String(port), '--bind_ip', '127.0.0.1',
    '--replSet', 'payments'], { stdio: ['ignore', 'pipe', 'inherit'] });
  mongo.stdout.on('data', (chunk) => {
    if (/"s"\s*:\s*"[EF]"/.test(chunk.toString())) console.error(chunk.toString());
  });
  const exited = once(mongo, 'close');
  t.after(async () => {
    await mongoose.disconnect();
    mongo.kill();
    await exited;
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const uri = `mongodb://127.0.0.1:${port}/payments_test`;
  const client = new mongoose.mongo.MongoClient(`${uri}?directConnection=true`, { serverSelectionTimeoutMS: 45000 });
  try {
    const admin = client.db('admin');
    const options = await admin.command({ getCmdLineOpts: 1 });
    assert.equal(options.parsed.storage.dbPath, dir);
    await admin.command({ replSetInitiate: { _id: 'payments', members: [{ _id: 0, host: `127.0.0.1:${port}` }] } });
  } finally {
    await client.close();
  }
  await mongoose.connect(`${uri}?replicaSet=payments`);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const http = globalThis.fetch;
  const customer = await Customer.create({
    name: 'Test', email: 'test@example.test', phone: '9000000000', passwordHash: 'unused',
  });
  const product = await Product.create({
    name: 'Test', slug: 'test', price: 10000, description: 'Test', category: new mongoose.Types.ObjectId(),
    images: [{ url: '/test.jpg', alt: 'Test' }],
    variants: [{ size: 'M', colour: 'Red', colourHex: '#ff0000', stock: 5 }],
  });
  const checkoutToken = 'test-checkout-token';
  const captured = {
    id: 'pay_test', order_id: 'order_test', amount: 19900, currency: 'INR',
    status: 'captured', captured: true, amount_refunded: 0,
  };
  let attempts: typeof captured[] | null = [captured];
  type FakeRefund = { id: string; payment_id: string; amount: number; currency: string; status: string; receipt: string | null };
  let refunds: FakeRefund[] = [];
  let refundMode: 'ok' | 'reject' | 'lost' | 'down' = 'ok';
  const refundKeys: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url === 'https://api.razorpay.com/v1/payments/pay_test/refunds?count=100') {
      return Response.json({ count: refunds.length, items: refunds });
    }
    if (url === 'https://api.razorpay.com/v1/payments/pay_test/refund') {
      const key = (init.headers as Record<string, string>)['X-Refund-Idempotency'];
      refundKeys.push(key);
      const { amount, receipt, speed } = JSON.parse(String(init.body));
      assert.equal(speed, 'normal');
      if (refundMode === 'down') return new Response(null, { status: 502 });
      if (refundMode === 'reject') {
        return Response.json({ error: { description: 'Your account does not have enough balance.' } }, { status: 400 });
      }
      let refund = refunds.find((entry) => entry.receipt === receipt);
      if (!refund) {
        refund = { id: `rfnd_${refunds.length}`, payment_id: 'pay_test', amount, currency: 'INR', status: 'pending', receipt };
        refunds.push(refund);
      }
      if (refundMode === 'lost') throw new Error('timeout');
      return Response.json(refund);
    }
    if (url === 'https://api.razorpay.com/v1/orders') {
      const { amount, currency } = JSON.parse(String(init.body));
      return Response.json({ id: captured.order_id, amount, currency });
    }
    assert.equal(url, 'https://api.razorpay.com/v1/orders/order_test/payments');
    if (!attempts) return new Response(null, { status: 503 });
    return Response.json({ count: attempts.length, items: attempts });
  });
  const reset = async () => {
    mail.length = 0;
    attempts = [captured];
    await Order.deleteOne({ orderNumber: 'JMP-TEST' });
    await Order.create({
      orderNumber: 'JMP-TEST', customerId: customer._id, customer: customer.toObject(),
      deliveryAddress: { line1: 'Test', city: 'Pune', state: 'Maharashtra', pincode: '411001' },
      items: [{ productId: product._id, productName: 'Test', productSlug: 'test', productImage: '/test.jpg',
        size: 'M', colour: 'Red', quantity: 1, priceAtPurchase: 10000 }],
      checkoutToken, razorpayOrderId: captured.order_id, subtotal: 10000, shipping: 9900, total: captured.amount,
    });
  };
  const sign = (body: string, secret: string) => createHmac('sha256', secret).update(body).digest('hex');
  const webhook = (payment = captured, event = 'payment.captured', secret = 'hook-test') => {
    const body = JSON.stringify({ event, payload: {
      payment: { entity: payment },
      order: { entity: { id: captured.order_id, status: 'paid', amount_paid: captured.amount, currency: 'INR' } },
    } }, null, 2);
    return http(`${base}/webhooks/razorpay`, {
      method: 'POST', body, headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': sign(body, secret) },
    });
  };
  const post = (path: string, body: object = {}, token = '') => http(`${base}/orders/JMP-TEST/${path}`, {
    method: 'POST', body: JSON.stringify({ checkoutToken, ...body }),
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
  });
  const callback = {
    razorpayPaymentId: captured.id, razorpayOrderId: captured.order_id,
    razorpaySignature: sign('order_test|pay_test', 'api-test'),
  };

  await t.test('rejects incorrect signatures, amount, currency and non-captured events', async () => {
    await reset();
    config.razorpayWebhookSecret = '';
    const unavailable = await webhook();
    config.razorpayWebhookSecret = 'hook-test';
    assert.equal(unavailable.status, 503);
    assert.equal((await webhook(captured, 'payment.captured', 'api-test')).status, 401);
    assert.equal((await post('payment', { ...callback, razorpaySignature: 'invalid' })).status, 400);
    assert.equal((await webhook({ ...captured, order_id: 'order_other' }, 'order.paid')).status, 400);
    assert.equal((await webhook({ ...captured, amount: 1 })).status, 409);
    assert.equal((await webhook({ ...captured, currency: 'USD' })).status, 409);
    assert.equal((await webhook({ ...captured, captured: false, status: 'authorized' })).status, 409);
    assert.equal((await webhook(captured, 'payment.failed')).status, 204);
    assert.equal((await Order.findOne().orFail()).paymentStatus, 'pending');
    assert.equal(mail.length, 0);
  });

  await t.test('an unavailable payment API cannot cancel an uncertain order', async () => {
    await reset();
    attempts = null;
    assert.ok((await post('cancel')).status >= 500);
    const order = await Order.findOne().orFail();
    assert.equal(order.paymentStatus, 'pending');
    assert.equal(order.stockReleased, false);
    assert.equal((await webhook(captured, 'order.paid')).status, 204);
    assert.equal((await Order.findOne().orFail()).paymentStatus, 'paid');
  });

  await t.test('webhook alone recovers a closed browser; retries cannot reset shipping', async () => {
    await reset();
    assert.equal((await webhook()).status, 204);
    const order = await Order.findOne().orFail();
    assert.equal(order.paymentStatus, 'paid');
    assert.equal(order.orderStatus, 'confirmed');
    assert.equal(order.razorpayPaymentId, captured.id);
    await Order.updateOne({}, { orderStatus: 'processing' });
    assert.equal((await webhook(captured, 'order.paid')).status, 204);
    assert.equal((await Order.findOne().orFail()).orderStatus, 'processing');
    assert.equal(mail.length, 2);
  });

  await t.test('concurrent callbacks, dismiss and webhooks confirm once', async () => {
    await reset();
    const results = await Promise.all([post('payment', callback), post('cancel'), webhook(), webhook(captured, 'order.paid')]);
    assert.deepEqual(results.map((r) => r.status), [200, 200, 204, 204]);
    assert.equal((await Order.findOne().orFail()).paymentStatus, 'paid');
    assert.equal((await Product.findOne().orFail()).variants[0].stock, 5);
    assert.equal(mail.length, 2);
  });

  await t.test('authorization alone stays pending; signed-in owner can recover the capture', async () => {
    await reset();
    attempts = [{ ...captured, status: 'authorized', captured: false }];
    assert.equal((await post('payment', callback)).status, 202);
    assert.equal((await post('cancel')).status, 202);
    assert.equal((await Order.findOne().orFail()).paymentStatus, 'pending');
    assert.equal((await post('reconcile')).status, 401);
    attempts = [captured];
    const response = await post('reconcile', {}, signCustomerToken(customer.id));
    assert.equal((await response.json()).data.paymentStatus, 'paid');
    assert.equal(mail.length, 2);
  });

  await t.test('duplicate dismiss releases once; late payment needs review, not fulfilment', async () => {
    await reset();
    attempts = [];
    const results = await Promise.all([post('cancel'), post('cancel')]);
    assert.deepEqual(results.map((r) => r.status), [200, 200]);
    assert.equal((await webhook()).status, 204);
    assert.equal((await webhook()).status, 204);
    const order = await Order.findOne().orFail();
    assert.equal(order.orderStatus, 'cancelled');
    assert.equal(order.paymentStatus, 'paid');
    assert.equal(order.lateCapture, true);
    assert.equal((await Product.findOne().orFail()).variants[0].stock, 6);
    assert.deepEqual(mail, ['Refund review needed: JMP-TEST']);
  });

  const now = new Date();
  const later = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
  const stock = async () => (await Product.findById(product._id).orFail()).variants[0].stock;
  const dueOrder = async () => {
    await reset();
    await Order.updateOne({ orderNumber: 'JMP-TEST' }, { reservationCheckAt: now });
  };

  await t.test('only new checkouts with a deadline expire; two workers restore the exact quantity once', async () => {
    await reset();
    attempts = [];
    const before = await stock();
    const response = await http(`${base}/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${signCustomerToken(customer.id)}` },
      body: JSON.stringify({
        customer: { name: customer.name, email: customer.email, phone: customer.phone },
        deliveryAddress: { line1: 'Test Home', city: 'Pune', state: 'Maharashtra', pincode: '411001' },
        items: [{ productId: product.id, size: 'M', colour: 'Red', quantity: 2 }],
      }),
    });
    assert.equal(response.status, 201);
    const { data, payment } = await response.json();
    assert.equal(payment.timeout, 25 * 60);
    assert.equal(await stock(), before - 2);
    await checkExpiredReservations(later(29));
    assert.equal(await stock(), before - 2);
    await Promise.all([checkExpiredReservations(later(31)), checkExpiredReservations(later(31))]);
    await checkExpiredReservations(later(60));
    assert.equal(await stock(), before);
    const expired = await Order.findOne({ orderNumber: data.orderNumber }).orFail();
    assert.equal(expired.orderStatus, 'cancelled');
    assert.equal(expired.stockReleased, true);
    assert.ok(expired.reservationExpiredAt);
    assert.equal((await Order.findOne({ orderNumber: 'JMP-TEST' }).orFail()).orderStatus, 'pending');
    await Order.deleteOne({ _id: expired._id });
  });

  await t.test('outages and in-flight attempts hold stock; a later capture confirms the order', async () => {
    await dueOrder();
    const before = await stock();
    attempts = null;
    await checkExpiredReservations(now);
    attempts = [{ ...captured, status: 'created', captured: false }];
    await checkExpiredReservations(later(5));
    attempts = [{ ...captured, status: 'authorized', captured: false }];
    await checkExpiredReservations(later(10));
    assert.equal((await Order.findOne().orFail()).paymentStatus, 'pending');
    attempts = [captured];
    await checkExpiredReservations(later(15));
    assert.equal((await Order.findOne().orFail()).paymentStatus, 'paid');
    assert.equal(await stock(), before);
    assert.equal(mail.length, 2);
  });

  await t.test('failed attempts, dismissal and expiry racing cannot double-restock', async () => {
    await dueOrder();
    const before = await stock();
    attempts = [{ ...captured, status: 'failed', captured: false }];
    await Promise.all([checkExpiredReservations(now), post('cancel')]);
    assert.equal(await stock(), before + 1);
    assert.equal((await Order.findOne().orFail()).paymentStatus, 'failed');
  });

  await t.test('a checkout interrupted before Razorpay setup releases its reservation', async () => {
    await dueOrder();
    const before = await stock();
    await Order.updateOne({ orderNumber: 'JMP-TEST' }, { $unset: { razorpayOrderId: 1 } });
    await checkExpiredReservations(now);
    assert.equal(await stock(), before + 1);
  });

  await t.test('missing variants roll back the entire release and remain retryable', async () => {
    await dueOrder();
    const before = await stock();
    attempts = [];
    const order = await Order.findOne().orFail();
    await Order.updateOne({ _id: order._id }, { $push: { items: { ...order.items[0].toObject(), size: 'Removed' } } });
    await checkExpiredReservations(now);
    assert.equal(await stock(), before);
    assert.equal((await Order.findById(order._id).orFail()).stockReleased, false);
    await Order.updateOne({ _id: order._id }, { $pull: { items: { size: 'Removed' } } });
    await checkExpiredReservations(later(5));
    assert.equal(await stock(), before + 1);
  });

  const admin = (path: string, body?: object, method = 'POST') => http(`${base}/admin/orders${path}`, {
    method, body: body && JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken()}` },
  });
  const cancel = () => admin('/JMP-TEST/cancel', { reason: 'customer_request' });
  const refundAction = async (action: string) => (await (await admin('/JMP-TEST/refund', { action })).json()).data;
  const paidOrder = async () => {
    await reset();
    refunds = [];
    refundMode = 'ok';
    refundKeys.length = 0;
    await webhook();
    mail.length = 0;
  };
  const refundHook = (event: string) => {
    const body = JSON.stringify({ event, payload: { refund: { entity: refunds[0] } } });
    return http(`${base}/webhooks/razorpay`, {
      method: 'POST', body, headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': sign(body, 'hook-test') },
    });
  };

  await t.test('shipped and delivered orders cannot be cancelled', async () => {
    await paidOrder();
    const before = await stock();
    for (const shipmentStatus of ['shipped', 'delivered']) {
      assert.equal((await admin('/JMP-TEST', { shipmentStatus }, 'PATCH')).status, 200);
      assert.equal((await cancel()).status, 409);
    }
    assert.equal(await stock(), before);
    assert.equal(refunds.length, 0);
  });

  await t.test('cancelling twice refunds and restocks once; refunded orders stay visible', async () => {
    await paidOrder();
    const before = await stock();
    const results = await Promise.all([cancel(), cancel()]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    assert.equal(await stock(), before + 1);
    assert.equal(refunds.length, 1);
    assert.equal(refunds[0].amount, captured.amount);
    assert.deepEqual(mail, ['Your Jummip order JMP-TEST is cancelled']);
    assert.equal((await Order.findOne().orFail()).refund?.status, 'pending');
    assert.equal((await admin('/JMP-TEST', { shipmentStatus: 'shipped' }, 'PATCH')).status, 409);

    refunds[0].status = 'processed';
    assert.equal((await refundHook('refund.processed')).status, 204);
    assert.equal((await refundHook('refund.created')).status, 204);
    const list = (await (await admin('', undefined, 'GET')).json()).data;
    assert.equal(list[0].paymentStatus, 'refunded');
    assert.equal(list[0].refundStatus, 'processed');
    const mine = await http(`${base}/account/orders`, { headers: { Authorization: `Bearer ${signCustomerToken(customer.id)}` } });
    const [seen] = (await mine.json()).data;
    assert.match(seen.refundNote, /has been processed/);
    assert.equal(seen.refundError, undefined);
  });

  await t.test('a refused refund can be retried; concurrent retries refund once', async () => {
    await paidOrder();
    refundMode = 'reject';
    const { data } = await (await cancel()).json();
    assert.equal(data.refundStatus, 'failed');
    assert.match(data.refundError, /balance/);
    refundMode = 'ok';
    await Promise.all([refundAction('issue'), refundAction('issue')]);
    assert.equal(refunds.length, 1);
    assert.equal((await refundAction('check')).refundStatus, 'pending');
  });

  await t.test('an unconfirmed refund reuses its key and is never duplicated', async () => {
    await paidOrder();
    refundMode = 'down';
    assert.equal((await (await cancel()).json()).data.refundStatus, 'requested');
    refundMode = 'lost';
    assert.equal((await refundAction('issue')).refundStatus, 'requested');
    assert.equal(refundKeys[0], refundKeys[1]);
    assert.equal((await refundAction('issue')).refundStatus, 'pending');
    assert.equal(refunds.length, 1);
  });

  await t.test('late payments wait for admin approval and only the remainder is refunded', async () => {
    await reset();
    refunds = [{ id: 'rfnd_manual', payment_id: 'pay_test', amount: 900, currency: 'INR', status: 'processed', receipt: null }];
    refundMode = 'ok';
    attempts = [];
    await post('cancel');
    await webhook();
    assert.equal((await refundAction('check')).refundStatus, null);
    assert.equal(refunds.length, 1);
    assert.equal((await refundAction('issue')).refundStatus, 'pending');
    assert.equal(refunds[1].amount, captured.amount - 900);
  });

  await t.test('a removed variant is flagged and does not block the refund', async () => {
    await paidOrder();
    await Order.updateOne({ orderNumber: 'JMP-TEST' }, { 'items.0.size': 'Removed' });
    const { data } = await (await cancel()).json();
    assert.equal(data.refundStatus, 'pending');
    assert.equal(data.unrestockedItems.length, 1);
  });
});
