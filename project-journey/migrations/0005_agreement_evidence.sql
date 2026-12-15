-- Private Sandbox-only agreement evidence for Project Journey POs.
-- Recording an artifact is NOT proof that signatures or terms are verified.
CREATE TABLE IF NOT EXISTS journey_agreement_evidence (
  order_id INTEGER NOT NULL REFERENCES journey_orders(id),
  revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 999),
  agreement_kind TEXT NOT NULL CHECK(agreement_kind IN ('sections_1_3','section_4','nda','other')),
  document_sha256 TEXT NOT NULL CHECK(length(document_sha256)=64),
  private_document_ref TEXT NOT NULL,
  received_at TEXT NOT NULL,
  recorded_by TEXT NOT NULL,
  verification_state TEXT NOT NULL DEFAULT 'received'
    CHECK(verification_state IN ('received','verified','rejected')),
  verified_at TEXT,
  verified_by TEXT,
  PRIMARY KEY (order_id,revision,agreement_kind),
  CHECK((verification_state='verified' AND verified_at IS NOT NULL AND verified_by IS NOT NULL)
       OR (verification_state!='verified' AND verified_at IS NULL AND verified_by IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_journey_agreement_by_order
  ON journey_agreement_evidence(order_id,revision);
