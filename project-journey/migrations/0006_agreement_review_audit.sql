-- Audit immutable owner manual agreement review decisions.
-- Manual verification is an owner's recorded inspection, NOT a cryptographic proof of signer identity.
CREATE TABLE IF NOT EXISTS journey_agreement_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES journey_orders(id),
  revision INTEGER NOT NULL,
  agreement_kind TEXT NOT NULL,
  document_sha256 TEXT NOT NULL CHECK(length(document_sha256)=64),
  decision TEXT NOT NULL CHECK(decision IN ('verified','rejected')),
  reviewer TEXT NOT NULL,
  reviewed_at TEXT NOT NULL,
  review_note TEXT NOT NULL CHECK(length(review_note) BETWEEN 10 AND 1000),
  FOREIGN KEY(order_id,revision,agreement_kind)
    REFERENCES journey_agreement_evidence(order_id,revision,agreement_kind)
);
CREATE INDEX IF NOT EXISTS idx_journey_agreement_reviews_order
  ON journey_agreement_reviews(order_id,revision,agreement_kind);
