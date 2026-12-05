-- Preview Project Journey ONLY. Not live storefront schema.
-- An owner-approved, immutable price snapshot is required before a PayPal draft can be created.
-- PO and customer identities are always fetched from journey_orders; never from a customer payload.
CREATE TABLE IF NOT EXISTS journey_approved_invoice_quotes (
  order_id INTEGER NOT NULL REFERENCES journey_orders(id),
  revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 999),
  phase TEXT NOT NULL CHECK(phase IN ('upfront','final')),
  quote_id TEXT NOT NULL UNIQUE,
  purchase_order TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD' CHECK(currency='USD'),
  expected_cents INTEGER NOT NULL CHECK(expected_cents BETWEEN 1 AND 999999999),
  approved_lines_json TEXT NOT NULL,
  owner_approved_at TEXT NOT NULL,
  owner_approved_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY(order_id,revision,phase)
);
CREATE TABLE IF NOT EXISTS journey_invoice_draft_attempts (
  order_id INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  phase TEXT NOT NULL,
  paypal_request_id TEXT NOT NULL UNIQUE,
  attempted_at TEXT NOT NULL,
  invoice_id TEXT UNIQUE,
  completed_at TEXT,
  outcome TEXT NOT NULL DEFAULT 'attempted'
    CHECK(outcome IN ('attempted','registered','review')),
  PRIMARY KEY(order_id,revision,phase),
  FOREIGN KEY(order_id,revision,phase)
    REFERENCES journey_approved_invoice_quotes(order_id,revision,phase)
);
