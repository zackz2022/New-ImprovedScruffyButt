-- STAGING ONLY. Apply to an isolated D1 database after signature-schema.sql.
-- A private R2 bucket is the primary PDF archive; only opaque object keys
-- and integrity metadata belong here. Never include customer names in keys.
CREATE TABLE IF NOT EXISTS custom_order_archive_items (
  source TEXT NOT NULL DEFAULT 'tally-live' CHECK(source='tally-live'),
  source_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision >= 1),
  document_kind TEXT NOT NULL CHECK(document_kind IN
    ('signed-agreement','final-invoice','payment-receipt')),
  object_key TEXT NOT NULL UNIQUE,
  sha256 TEXT NOT NULL CHECK(length(sha256)=64),
  byte_length INTEGER NOT NULL CHECK(byte_length BETWEEN 5 AND 10000000),
  archived_at TEXT NOT NULL,
  PRIMARY KEY(source,source_id,revision,document_kind),
  FOREIGN KEY(source,source_id,revision)
    REFERENCES custom_order_signature_records(source,source_id,revision)
) WITHOUT ROWID;

-- Keep external-provider results independent from private PDF storage.
-- Only an authorized processing job may read this table.
CREATE TABLE IF NOT EXISTS custom_order_sync_jobs (
  source TEXT NOT NULL DEFAULT 'tally-live' CHECK(source='tally-live'),
  source_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  document_kind TEXT NOT NULL,
  destination TEXT NOT NULL CHECK(destination IN ('google-drive','asana')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK(status IN ('pending','processing','succeeded','blocked')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 10),
  next_attempt_at TEXT,
  lease_expires_at TEXT,
  external_id TEXT,
  completed_at TEXT,
  error_code TEXT,
  PRIMARY KEY(source,source_id,revision,document_kind,destination),
  FOREIGN KEY(source,source_id,revision,document_kind)
    REFERENCES custom_order_archive_items(source,source_id,revision,document_kind)
) WITHOUT ROWID;
