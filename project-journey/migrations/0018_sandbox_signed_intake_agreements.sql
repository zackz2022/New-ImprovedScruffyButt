CREATE TABLE IF NOT EXISTS journey_sandbox_signed_intake_agreements (
  order_id INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  customer_agreement_ref TEXT NOT NULL,
  customer_agreement_sha256 TEXT NOT NULL CHECK(length(customer_agreement_sha256)=64),
  liability_acknowledgment_ref TEXT NOT NULL,
  liability_acknowledgment_sha256 TEXT NOT NULL CHECK(length(liability_acknowledgment_sha256)=64),
  attested_by TEXT NOT NULL,
  attested_at TEXT NOT NULL,
  PRIMARY KEY(order_id,revision),
  FOREIGN KEY(order_id,revision) REFERENCES journey_sandbox_copyright_approval_versions(order_id,revision),
  CHECK(customer_agreement_sha256<>liability_acknowledgment_sha256)
) WITHOUT ROWID;
