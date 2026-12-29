export type RazorpaySuccess = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};

type RazorpayOptions = {
  key: string;
  amount: number;
  currency: string;
  timeout: number;
  name: string;
  description: string;
  order_id: string;
  prefill?: { name?: string; email?: string; contact?: string };
  theme?: { color?: string };
  handler: (response: RazorpaySuccess) => void;
  modal?: { ondismiss?: () => void };
};

type RazorpayCheckout = { open: () => void };

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayOptions) => RazorpayCheckout;
  }
}

export function loadRazorpay(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);
  return new Promise((resolve) => {
    const script = document.createElement('script');
    const timeout = window.setTimeout(() => resolve(false), 12000);
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    const finish = (loaded: boolean) => {
      window.clearTimeout(timeout);
      resolve(loaded);
    };
    script.onload = () => finish(true);
    script.onerror = () => finish(false);
    document.body.appendChild(script);
  });
}

// Keep only a reference, never checkout credentials. Order access still requires sign-in.
export function lastCheckout(customerId: string): string | null {
  try {
    return localStorage.getItem(`jummip-checkout-${customerId}`);
  } catch {
    return null;
  }
}

export function rememberCheckout(customerId: string, orderNumber: string | null) {
  try {
    const key = `jummip-checkout-${customerId}`;
    if (orderNumber) localStorage.setItem(key, orderNumber);
    else localStorage.removeItem(key);
  } catch {
    // Payment and webhook confirmation still work when storage is unavailable.
  }
}
