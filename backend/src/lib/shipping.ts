/** Amounts are paise. Delivery is ₹99 under ₹2,000, and free from ₹2,000. */
export const FREE_SHIPPING_THRESHOLD = 200000;
export const SHIPPING_CHARGE = 9900;

export function shippingFor(subtotal: number): number {
  if (subtotal <= 0) return 0;
  return subtotal >= FREE_SHIPPING_THRESHOLD ? 0 : SHIPPING_CHARGE;
}
