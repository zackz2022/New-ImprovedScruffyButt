-- Isolated production Request rehearsal bootstrap. No sandbox records, customer
-- records, invoice tables, public routes, or credentials are migrated here.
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
, requested_work TEXT);
CREATE TABLE IF NOT EXISTS journey_request_form_inputs (
  order_id INTEGER PRIMARY KEY REFERENCES journey_orders(id),
  phone TEXT,
  nda_requested INTEGER CHECK (nda_requested IN (0, 1))
);
CREATE TABLE IF NOT EXISTS journey_agreement_drafts (
  order_id INTEGER NOT NULL REFERENCES journey_orders(id),
  revision INTEGER NOT NULL CHECK (revision > 0),
  template_id TEXT NOT NULL CHECK (template_id IN (
    'customer-agreement', 'project-specific-terms', 'copyright-transfer', 'nda',
    'liability-acknowledgment', 'service-schedule', 'invoice-and-receipt'
  )),
  design_id TEXT NOT NULL,
  values_json TEXT NOT NULL CHECK (json_valid(values_json)),
  prepared_at TEXT NOT NULL,
  PRIMARY KEY (order_id, revision, template_id)
) WITHOUT ROWID;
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
CREATE INDEX IF NOT EXISTS idx_journey_client_email ON journey_orders (client_email_normalized);
CREATE INDEX IF NOT EXISTS idx_journey_po_stage ON journey_orders (purchase_order, stage);
