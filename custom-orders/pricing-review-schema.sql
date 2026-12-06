-- Additive migration. Both workers must bind the same review database.
CREATE TABLE IF NOT EXISTS pricing_reviews (
  review_id TEXT PRIMARY KEY,
  submission_key TEXT NOT NULL UNIQUE,
  cart_digest TEXT NOT NULL,
  cart_json TEXT NOT NULL,
  quote_json TEXT NOT NULL,
  client_email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','confirmed','rejected','superseded')),
  approved_quote_json TEXT,
  owner_identity TEXT,
  notification_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pricing_review_events (
  event_id TEXT PRIMARY KEY,
  review_id TEXT NOT NULL REFERENCES pricing_reviews(review_id),
  event_type TEXT NOT NULL,
  actor TEXT NOT NULL,
  happened_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS pricing_review_status_idx ON pricing_reviews(status, created_at);
