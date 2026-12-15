-- Private Sandbox payment adjustments. No customer payments or notifications.
-- Rows require independent provider verification and reconciliation with
-- the corresponding original payment.
CREATE TABLE IF NOT EXISTS journey_verified_payment_adjustments (
  provider TEXT NOT NULL CHECK(provider='paypal'),
  adjustment_id TEXT NOT NULL,
  transaction_id TEXT NOT NULL,
  order_id INTEGER NOT NULL REFERENCES journey_orders(id),
  invoice_id TEXT NOT NULL REFERENCES journey_payment_invoices(invoice_id),
  adjustment_type TEXT NOT NULL CHECK(adjustment_type IN
    ('refund','reversal','dispute_open','dispute_closed')),
  amount_cents INTEGER NOT NULL CHECK(amount_cents>=0),
  currency TEXT NOT NULL CHECK(currency='USD'),
  effective_at TEXT NOT NULL,
  verified_at TEXT NOT NULL,
  verification_source TEXT NOT NULL,
  PRIMARY KEY(provider,adjustment_id),
  FOREIGN KEY(provider,transaction_id)
    REFERENCES journey_verified_payment_ledger(provider,transaction_id),
  CHECK(length(adjustment_id) BETWEEN 1 AND 100),
  CHECK(length(verification_source)>=5)
);
CREATE INDEX IF NOT EXISTS idx_journey_adjustment_invoice
 ON journey_verified_payment_adjustments(invoice_id,effective_at);
