-- Native project intake and customer milestone tracking, isolated from existing Tally/PayPal tables.
-- Apply ONLY to sandbox D1 before pointing a preview Worker at this module.
CREATE TABLE IF NOT EXISTS journey_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  submission_key TEXT NOT NULL UNIQUE,
  purchase_order TEXT UNIQUE,
  client_name TEXT NOT NULL,
  client_email TEXT NOT NULL,
  client_email_normalized TEXT NOT NULL,
  service TEXT NOT NULL,
  description TEXT NOT NULL,
  requested_date TEXT,
  stage TEXT NOT NULL DEFAULT 'request'
    CHECK(stage IN ('request','agreement','design','invoice','delivery','completed')),
  asana_task_gid TEXT,
  owner_email_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_journey_client_email ON journey_orders (client_email_normalized);
CREATE INDEX IF NOT EXISTS idx_journey_po_stage ON journey_orders (purchase_order, stage);
CREATE TABLE IF NOT EXISTS journey_access_tokens (
  token_hash TEXT PRIMARY KEY NOT NULL,
  order_id INTEGER NOT NULL REFERENCES journey_orders(id),
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_journey_token_expiry ON journey_access_tokens(expires_at);
CREATE TABLE IF NOT EXISTS journey_access_attempts (
  key_hash TEXT PRIMARY KEY NOT NULL,
  next_allowed_at TEXT NOT NULL,
  last_requested_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS journey_events (
  event_id TEXT PRIMARY KEY NOT NULL,
  order_id INTEGER NOT NULL REFERENCES journey_orders(id),
  event_type TEXT NOT NULL,
  provider_id TEXT,
  happened_at TEXT NOT NULL
);
