CREATE TABLE IF NOT EXISTS custom_order_leads (
  source TEXT NOT NULL,
  source_id TEXT NOT NULL,
  title TEXT NOT NULL,
  submitted_at TEXT NOT NULL,
  PRIMARY KEY (source, source_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS custom_order_resend_receipts (
  email_id TEXT PRIMARY KEY NOT NULL,
  recorded_at TEXT NOT NULL
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS custom_order_lead_details (
  source TEXT NOT NULL,
  source_id TEXT NOT NULL,
  answers TEXT NOT NULL,
  PRIMARY KEY (source, source_id),
  FOREIGN KEY (source, source_id) REFERENCES custom_order_leads (source, source_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS custom_order_lead_decisions (
  source TEXT NOT NULL CHECK (source = 'tally-live'),
  source_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision >= 1),
  decision TEXT NOT NULL CHECK (decision IN ('approve', 'decline', 'negotiate')),
  details TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (source, source_id, revision),
  FOREIGN KEY (source, source_id) REFERENCES custom_order_leads (source, source_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS custom_order_agreements (
  source TEXT NOT NULL CHECK (source = 'tally-live'),
  source_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  party TEXT NOT NULL CHECK (party IN ('owner', 'customer')),
  pdf BLOB NOT NULL,
  recorded_at TEXT NOT NULL,
  PRIMARY KEY (source, source_id, revision, party),
  FOREIGN KEY (source, source_id, revision) REFERENCES custom_order_lead_decisions (source, source_id, revision)
) WITHOUT ROWID;
