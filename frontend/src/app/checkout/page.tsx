'use client';

import React, { useEffect, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAccount } from '@/lib/account-context';
import { useCart } from '@/lib/cart-context';
import { CheckoutForm, CheckoutFormData } from '@/components/checkout/CheckoutForm';
import { EmptyState } from '@/components/ui/EmptyState';
import { Breadcrumb } from '@/components/ui/Breadcrumb';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { formatPrice } from '@/lib/utils';
import { shippingFor } from '@/lib/shipping';
import { apiBase } from '@/lib/api';
import { lastCheckout, loadRazorpay, rememberCheckout, type RazorpaySuccess } from '@/lib/razorpay';

type PaymentSession = {
  keyId: string;
  orderId: string;
  amount: number;
  currency: string;
  timeout: number;
  checkoutToken: string;
};

export default function CheckoutPage() {
  const router = useRouter();
  const { items, totalPrice, clearCart, ready } = useCart();
  const { customer, ready: accountReady, token, saveAddress } = useAccount();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [previousOrder, setPreviousOrder] = useState<string | null>(null);

  useEffect(() => {
    if (!accountReady) return;
    if (!customer) router.replace('/login?next=/checkout');
    else setPreviousOrder(lastCheckout(customer.id));
  }, [accountReady, customer, router]);

  const shippingCharge = shippingFor(totalPrice);
  const isFreeShipping = shippingCharge === 0;
  const grandTotal = totalPrice + shippingCharge;

  const handleFormSubmit = async (formData: CheckoutFormData) => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setError('');
    try {
      await startPayment(formData);
    } catch {
      setError('Could not start checkout. Check your connection and try again.');
      setIsSubmitting(false);
    }
  };

  async function startPayment(formData: CheckoutFormData) {
    if (!token || !customer) {
      router.replace('/login?next=/checkout');
      setIsSubmitting(false);
      return;
    }

    if (formData.saveAddress) {
      const saved = await saveAddress({
        label: 'Home',
        line1: formData.deliveryAddress.line1,
        line2: formData.deliveryAddress.line2,
        city: formData.deliveryAddress.city,
        state: formData.deliveryAddress.state,
        pincode: formData.deliveryAddress.pincode,
      });
      if (saved) {
        setError(saved);
        setIsSubmitting(false);
        return;
      }
    }

    // Do not reserve stock when the payment script cannot load.
    if (!await loadRazorpay() || !window.Razorpay) {
      setError('Razorpay could not be opened. Please try again.');
      setIsSubmitting(false);
      return;
    }

    const response = await fetch(`${apiBase()}/api/orders`, {
      method: 'POST',
      signal: AbortSignal.timeout(20000),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        customer: formData.customer,
        deliveryAddress: formData.deliveryAddress,
        notes: formData.notes,
        items: items.map((item) => ({
          productId: item.productId,
          size: item.size,
          colour: item.colour,
          quantity: item.quantity,
        })),
      }),
    });
    const body = (await response.json().catch(() => ({}))) as {
      message?: string;
      data?: { orderNumber: string };
      payment?: PaymentSession;
    };
    if (response.status === 401) {
      router.replace('/login?next=/checkout');
      setIsSubmitting(false);
      return;
    }
    if (!response.ok || !body.data || !body.payment) {
      setError(body.message || 'The order could not be started.');
      setIsSubmitting(false);
      return;
    }

    const payment = body.payment;
    const orderNumber = body.data.orderNumber;
    rememberCheckout(customer.id, orderNumber);
    let finished = false;
    const finish = (result?: RazorpaySuccess) => {
      if (finished) return;
      finished = true;
      void finishPayment(customer.id, orderNumber, payment.checkoutToken, result);
    };
    const options = {
      key: payment.keyId,
      amount: payment.amount,
      currency: payment.currency,
      timeout: payment.timeout,
      name: 'Jummip',
      description: `Order ${orderNumber}`,
      order_id: payment.orderId,
      prefill: {
        name: formData.customer.name,
        email: formData.customer.email,
        contact: formData.customer.phone,
      },
      theme: { color: '#0d8428' },
      handler: finish,
      modal: { ondismiss: () => finish() },
    };
    try {
      new window.Razorpay(options).open();
    } catch {
      finish();
    }
  }

  async function finishPayment(customerId: string, orderNumber: string, checkoutToken: string, result?: RazorpaySuccess) {
    try {
      const response = await fetch(`${apiBase()}/api/orders/${orderNumber}/${result ? 'payment' : 'cancel'}`, {
        method: 'POST',
        signal: AbortSignal.timeout(10000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          checkoutToken,
          razorpayOrderId: result?.razorpay_order_id,
          razorpayPaymentId: result?.razorpay_payment_id,
          razorpaySignature: result?.razorpay_signature,
        }),
      });
      const body = await response.json();
      if (response.ok && body.data?.paymentStatus === 'paid' && body.data.orderStatus !== 'cancelled') {
        clearCart();
        rememberCheckout(customerId, null);
      } else if (!result && response.ok && body.data?.paymentStatus === 'failed') {
        rememberCheckout(customerId, null);
        setPreviousOrder(null);
        setError(`Checkout closed for ${orderNumber}. Your cart is saved. If you were debited, contact us before paying again.`);
        setIsSubmitting(false);
        return;
      }
    } catch {
      // A dropped connection is not proof of a failed payment. Recheck on the status page.
    }
    setPreviousOrder(orderNumber);
    router.replace(`/order/${orderNumber}/status`);
  }

  if (!ready || !accountReady || !customer) {
    return (
      <div className="container py-8">
        <Breadcrumb items={[{ label: 'Checkout' }]} />
        <LoadingSpinner size="lg" label="Checking your account..." />
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="container py-8">
        <Breadcrumb items={[{ label: 'Checkout' }]} />
        <EmptyState
          title="Your cart is empty"
          message="You cannot checkout with an empty cart. Please add some garments to your cart first."
          actionLabel="Return to Shop"
          actionHref="/products"
        />
      </div>
    );
  }

  return (
    <div className="container py-6 space-y-6">
      <Breadcrumb
        items={[
          { label: 'Shopping Cart', href: '/cart' },
          { label: 'Checkout' },
        ]}
      />

      <div>
        <h1 className="text-2xl sm:text-3xl font-bold text-neutral-900">
          Secure Checkout
        </h1>
        <p className="text-xs sm:text-sm text-neutral-500 mt-1">
          Signed in as {customer.email}. After payment, this order stays on your account with its delivery status.
        </p>
      </div>

      {previousOrder && (
        <p role="status" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">
          Before paying again,{' '}
          <Link className="font-semibold underline" href={`/order/${encodeURIComponent(previousOrder)}/status`}>
            check payment status for {previousOrder}
          </Link>.
        </p>
      )}
      {error && <p role="alert" className="text-sm font-medium text-red-600">{error}</p>}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Checkout Form */}
        <div className="lg:col-span-7">
          <CheckoutForm
            onSubmit={handleFormSubmit}
            isLoading={isSubmitting}
            account={{ name: customer.name, email: customer.email, phone: customer.phone }}
            savedAddresses={customer.addresses}
          />
        </div>

        {/* Order Review Sidebar */}
        <div className="lg:col-span-5 lg:sticky lg:top-24 space-y-4">
          <div className="bg-white rounded-xl border border-neutral-200 p-6 shadow-sm space-y-4">
            <h3 className="font-semibold text-base text-neutral-900 pb-3 border-b border-neutral-100 flex justify-between items-center">
              <span>Order Summary</span>
              <span className="text-xs font-normal text-neutral-500">
                {items.length} {items.length === 1 ? 'item' : 'items'}
              </span>
            </h3>

            {/* Item Thumbnails */}
            <div className="max-h-64 overflow-y-auto space-y-3 pr-1">
              {items.map((item) => (
                <div
                  key={`${item.productId}__${item.size}__${item.colour}`}
                  className="flex gap-3 items-center text-xs"
                >
                  <div className="relative w-12 h-14 rounded-md overflow-hidden bg-neutral-100 flex-shrink-0">
                    <Image
                      src={item.productImage}
                      alt={item.productName}
                      fill
                      sizes="48px"
                      className="object-cover"
                      unoptimized
                    />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h5 className="font-medium text-neutral-900 truncate">
                      {item.productName}
                    </h5>
                    <p className="text-neutral-500 text-[11px]">
                      {item.size} • {item.colour} • Qty {item.quantity}
                    </p>
                  </div>
                  <div className="font-semibold text-neutral-800">
                    {formatPrice(item.price * item.quantity)}
                  </div>
                </div>
              ))}
            </div>

            {/* Calculations */}
            <div className="border-t border-neutral-100 pt-4 space-y-2 text-xs sm:text-sm text-neutral-600">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span>{formatPrice(totalPrice)}</span>
              </div>
              <div className="flex justify-between">
                <span>Courier Delivery</span>
                <span>
                  {isFreeShipping ? (
                    <span className="text-emerald-600 font-semibold">FREE</span>
                  ) : (
                    formatPrice(shippingCharge)
                  )}
                </span>
              </div>
              <div className="border-t border-neutral-100 pt-3 flex justify-between items-baseline font-bold text-neutral-900 text-base">
                <span>Total Due</span>
                <span className="text-lg text-primary-700">{formatPrice(grandTotal)}</span>
              </div>
            </div>

            <div className="p-3 bg-neutral-50 rounded-lg border border-neutral-200 text-[11px] text-neutral-500">
              <p className="font-medium text-neutral-700 mb-0.5">Pay with Razorpay</p>
              Cards, UPI, and netbanking open in Razorpay. Jummip does not store card numbers.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
