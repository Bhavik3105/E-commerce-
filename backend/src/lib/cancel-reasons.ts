export const cancelReasons = [
  { value: 'out_of_stock', label: 'The item is out of stock' },
  { value: 'unavailable', label: 'The item is no longer available' },
  { value: 'cannot_deliver', label: 'We cannot deliver to this address' },
  { value: 'customer_request', label: 'You asked us to cancel this order' },
  { value: 'payment_issue', label: 'There was a problem with the payment' },
] as const;

export const cancelReasonValues = cancelReasons.map((reason) => reason.value) as [
  (typeof cancelReasons)[number]['value'],
  ...(typeof cancelReasons)[number]['value'][],
];

// Only for orders cancelled before refunds were tracked.
export const refundNote = 'Your money will be refunded within 2 working days.';

export const refundStatuses = ['requested', 'pending', 'processed', 'failed'] as const;
export type RefundStatus = (typeof refundStatuses)[number];

export function refundStatusNote(status: RefundStatus, paise: number, reference?: string | null): string {
  const amount = new Intl.NumberFormat('en-IN', {
    style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2,
  }).format(paise / 100);
  const ref = reference ? ` Refund reference: ${reference}.` : '';
  switch (status) {
    case 'processed':
      return `Your refund of ${amount} has been processed. It can take 5 to 7 working days to appear in your account.${ref}`;
    case 'pending':
      return `Your refund of ${amount} has started. It usually reaches your original payment method in 5 to 7 working days.${ref}`;
    case 'requested':
      return `We are arranging your refund of ${amount}.`;
    default:
      return `Your refund of ${amount} is delayed. Our team will follow up, or you can contact us with your order number.`;
  }
}

export function cancelReasonLabel(value: string | null | undefined): string | null {
  if (!value) return null;
  return cancelReasons.find((reason) => reason.value === value)?.label ?? null;
}
