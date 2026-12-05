// For receipts and invoice views only. Pass reconciled PayPal payments from
// your server-side verifier; never trust payment fields posted by a customer.
export const PAYMENT_STATUSES = Object.freeze({
  PAID: "Paid",
  BALANCE_DUE: "Balance Due",
  UNPAID: "Unpaid",
  FINAL_PENDING: "Final Payment Pending"
});

export function summarizeVerifiedPayments(approvedTotalCents, verifiedPayments = [], finalInvoicePending = false) {
  if (!Number.isSafeInteger(approvedTotalCents) || approvedTotalCents < 0 ||
      !Array.isArray(verifiedPayments)) throw new TypeError("Invalid invoice");
  const references = new Set();
  let receivedCents = 0;
  const history = verifiedPayments.map(payment => {
    const { amountCents, transactionId, invoiceId, receivedAt, method } = payment || {};
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0 ||
        !/^[A-Za-z0-9-]{1,64}$/.test(transactionId ?? "") ||
        !/^INV2-[A-Z0-9-]{8,60}$/.test(invoiceId ?? "") ||
        Number.isNaN(Date.parse(receivedAt)) || typeof receivedAt !== "string" ||
        method !== "PayPal" || references.has(transactionId)) {
      throw new TypeError("Invalid or duplicate verified payment");
    }
    references.add(transactionId);
    receivedCents += amountCents;
    if (!Number.isSafeInteger(receivedCents)) throw new RangeError("Payment total overflow");
    return Object.freeze({ amountCents, transactionId, invoiceId, receivedAt, method });
  });
  const balanceDueCents = Math.max(0, approvedTotalCents - receivedCents);
  const status = balanceDueCents === 0 ? PAYMENT_STATUSES.PAID
    : receivedCents === 0 ? PAYMENT_STATUSES.UNPAID
    : finalInvoicePending ? PAYMENT_STATUSES.FINAL_PENDING
    : PAYMENT_STATUSES.BALANCE_DUE;
  return Object.freeze({
    status, approvedTotalCents, receivedCents,
    creditAppliedCents: Math.min(approvedTotalCents, receivedCents),
    balanceDueCents, overpaymentCents: Math.max(0, receivedCents - approvedTotalCents),
    paymentHistory: Object.freeze(history)
  });
}
