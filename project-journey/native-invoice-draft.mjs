// Pure PayPal Sandbox invoice draft builder; does not call PayPal or send email.
// Accept only a server-side, owner-approved, persisted quote snapshot.
const PO = /^SBDD-20\d{2}-\d{7}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CENTS_MAX = 999999999;

export function paypalDraftFromApprovedQuote({order, approvedQuote}) {
  if (!order || !approvedQuote || approvedQuote.approvalStatus !== 'approved' ||
      !approvedQuote.ownerApprovedAt || !approvedQuote.quoteId ||
      approvedQuote.purchaseOrder !== order.purchase_order ||
      !PO.test(order.purchase_order || '') ||
      !EMAIL.test(order.client_email || '') || order.client_email.length > 254) {
    throw new Error('Missing approved quote or authoritative purchase order');
  }
  const {revision,phase,currency,expectedCents,lines} = approvedQuote;
  if (!Number.isInteger(revision) || revision < 1 || revision > 999 ||
      !['upfront','final'].includes(phase) || currency !== 'USD' ||
      !Number.isSafeInteger(expectedCents) || expectedCents <= 0 ||
      expectedCents > CENTS_MAX || !Array.isArray(lines) ||
      lines.length < 1 || lines.length > 50) {
    throw new Error('Invalid approved invoice parameters');
  }
  let sum = 0;
  const items = lines.map(line => {
    const name = String(line?.name ?? '').trim();
    const quantity = line?.quantity;
    const unitCents = line?.unitCents;
    if (!name || name.length > 200 || !Number.isInteger(quantity) ||
        quantity < 1 || quantity > 10000 || !Number.isSafeInteger(unitCents) ||
        unitCents < 1 || unitCents > CENTS_MAX) {
      throw new Error('Invalid approved invoice line');
    }
    sum += quantity * unitCents;
    if (!Number.isSafeInteger(sum) || sum > CENTS_MAX) throw new Error('Invoice total overflow');
    return {name, quantity: String(quantity),
      unit_amount: {currency_code: 'USD', value: (unitCents / 100).toFixed(2)}};
  });
  if (sum !== expectedCents) throw new Error('Approved invoice line total mismatch');
  const idempotencyKey = `${order.purchase_order}:${revision}:${phase}`;
  // PayPal manages invoice numbers; the D1 PO is a distinct reference.
  return {
    idempotencyKey,
    purchaseOrder: order.purchase_order,
    expectedCents,
    phase,
    revision,
    payload: {
      detail: {currency_code: 'USD', reference: order.purchase_order,
        note: `Scruffy Butt Digital Designs — ${phase} payment for ${order.purchase_order}`},
      primary_recipients: [{billing_info: {email_address: order.client_email}}],
      items
    }
  };
}
