-- Sandbox-only immutable records of independently verified partial/full payments.
-- Creating this table DOES NOT validate or import any payment and DOES NOT send receipts.
-- A future provider-verification path must check the invoice, order, currency, amount,
-- true provider transaction date, and transaction id before inserting.
-- Refunds, disputes, and reversals require an additional verified adjustment ledger
-- before customer-facing balances can be considered complete.
CREATE TABLE IF NOT EXISTS journey_verified_payment_ledger (
  order_id INTEGER NOT NULL REFERENCES journey_orders(id),
  invoice_id TEXT NOT NULL REFERENCES journey_payment_invoices(invoice_id),
  provider TEXT NOT NULL CHECK(provider IN ('paypal')),
  transaction_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK(amount_cents>0),
  currency TEXT NOT NULL CHECK(currency='USD'),
  method_label TEXT NOT NULL CHECK(length(method_label) BETWEEN 2 AND 60),
  received_at TEXT NOT NULL,
  verified_at TEXT NOT NULL,
  verification_source TEXT NOT NULL,
  PRIMARY KEY(provider,transaction_id),
  CHECK(length(transaction_id) BETWEEN 1 AND 100),
  CHECK(length(received_at)>=10 AND length(verified_at)>=10),
  CHECK(length(verification_source)>=5)
);
CREATE INDEX IF NOT EXISTS idx_journey_verified_payment_invoice
  ON journey_verified_payment_ledger(invoice_id,received_at);
CREATE INDEX IF NOT EXISTS idx_journey_verified_payment_order
  ON journey_verified_payment_ledger(order_id,received_at);
