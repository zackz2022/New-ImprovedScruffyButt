-- Isolated Project Journey sandbox only; use the native PO as the identifier.
-- Registration is owner-only and must follow a verified approved invoice.
CREATE TABLE IF NOT EXISTS journey_payment_invoices (
  invoice_id TEXT PRIMARY KEY NOT NULL,
  order_id INTEGER NOT NULL REFERENCES journey_orders(id),
  purchase_order TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision>0),
  phase TEXT NOT NULL CHECK(phase IN ('upfront','final')),
  expected_cents INTEGER NOT NULL CHECK(expected_cents>0),
  settled_at TEXT,
  transaction_refs TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(order_id,revision,phase)
);
CREATE TABLE IF NOT EXISTS journey_provider_events (
  provider TEXT NOT NULL CHECK(provider IN ('paypal','resend')),
  event_id TEXT NOT NULL,
  received_at TEXT NOT NULL,
  event_type TEXT NOT NULL,
  order_id INTEGER REFERENCES journey_orders(id),
  outcome TEXT NOT NULL CHECK(outcome IN ('verified','ignored','review')),
  PRIMARY KEY(provider,event_id)
) WITHOUT ROWID;
