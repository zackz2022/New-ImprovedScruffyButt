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

CREATE TABLE IF NOT EXISTS custom_order_purchase_orders (
  source TEXT NOT NULL CHECK (source = 'tally-live'),
  source_id TEXT NOT NULL,
  purchase_order TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (source, source_id),
  FOREIGN KEY (source, source_id) REFERENCES custom_order_leads (source, source_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS custom_order_agreement_email (
  source TEXT NOT NULL CHECK (source = 'tally-live'),
  source_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  token TEXT NOT NULL UNIQUE,
  recipient TEXT NOT NULL,
  reply_to TEXT NOT NULL,
  sender TEXT NOT NULL,
  resend_id TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (source, source_id, revision),
  FOREIGN KEY (source, source_id, revision) REFERENCES custom_order_lead_decisions (source, source_id, revision)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS custom_order_agreement_replies (
  email_id TEXT PRIMARY KEY NOT NULL,
  source TEXT NOT NULL CHECK (source = 'tally-live'),
  source_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('filed', 'needs-review')),
  recorded_at TEXT NOT NULL,
  FOREIGN KEY (source, source_id, revision) REFERENCES custom_order_agreement_email (source, source_id, revision)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS custom_order_project_closeout (
  source TEXT NOT NULL CHECK (source = 'tally-live'),
  source_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  agreement_verified_at TEXT,
  upfront_invoice_id TEXT UNIQUE,
  upfront_cents INTEGER,
  upfront_payment_refs TEXT,
  started_at TEXT,
  work_summary TEXT,
  final_total_cents INTEGER,
  final_invoice_id TEXT UNIQUE,
  final_balance_cents INTEGER,
  final_payment_refs TEXT,
  settled_at TEXT,
  rights_pdf BLOB,
  rights_status TEXT CHECK (rights_status IN ('verified', 'not-required')),
  delivery_summary TEXT,
  receipt_confirmed_at TEXT,
  completed_at TEXT,
  completion_record TEXT,
  PRIMARY KEY (source, source_id, revision),
  FOREIGN KEY (source, source_id, revision) REFERENCES custom_order_lead_decisions (source, source_id, revision)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS custom_order_pending_invoices (
  source_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  phase TEXT NOT NULL CHECK (phase IN ('upfront', 'final')),
  invoice_id TEXT NOT NULL UNIQUE,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  total_cents INTEGER NOT NULL CHECK (total_cents >= amount_cents),
  PRIMARY KEY (source_id, revision, phase)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS custom_order_rights_email (
  source_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  token TEXT NOT NULL UNIQUE,
  sender TEXT NOT NULL,
  recipient TEXT NOT NULL,
  reply_to TEXT NOT NULL,
  pdf BLOB NOT NULL,
  created_at TEXT NOT NULL,
  resend_id TEXT,
  PRIMARY KEY (source_id, revision)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS custom_order_rights_replies (
  email_id TEXT PRIMARY KEY NOT NULL,
  source_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('filed', 'needs-review')),
  FOREIGN KEY (source_id, revision) REFERENCES custom_order_rights_email (source_id, revision)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS custom_order_completion_mail (
  source_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  resend_id TEXT NOT NULL,
  PRIMARY KEY (source_id, revision)
) WITHOUT ROWID;
