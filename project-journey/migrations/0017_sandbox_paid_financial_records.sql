CREATE TABLE IF NOT EXISTS journey_sandbox_paid_financial_records (
  order_id INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  invoice_id TEXT NOT NULL,
  evidence_sha256 TEXT NOT NULL CHECK(length(evidence_sha256)=64),
  artifacts_json TEXT NOT NULL CHECK(json_valid(artifacts_json)),
  recorded_at TEXT NOT NULL,
  PRIMARY KEY(order_id,revision),
  FOREIGN KEY(order_id,revision) REFERENCES journey_sandbox_copyright_signing(order_id,revision)
) WITHOUT ROWID;
