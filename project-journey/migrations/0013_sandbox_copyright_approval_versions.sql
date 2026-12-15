CREATE TABLE IF NOT EXISTS journey_sandbox_copyright_approval_versions (
  order_id INTEGER NOT NULL REFERENCES journey_orders(id),
  revision INTEGER NOT NULL CHECK(revision > 0),
  invoice_id TEXT NOT NULL REFERENCES journey_payment_invoices(invoice_id),
  draft_sha256 TEXT NOT NULL CHECK(length(draft_sha256) = 64),
  draft_json TEXT NOT NULL CHECK(json_valid(draft_json)),
  approved_by TEXT NOT NULL,
  approved_at TEXT NOT NULL,
  PRIMARY KEY (order_id, revision)
) WITHOUT ROWID;
