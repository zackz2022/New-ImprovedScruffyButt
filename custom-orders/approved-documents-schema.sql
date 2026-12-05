-- STAGING ONLY. Private, owner-approved document sets; not public uploads.
-- Run after schema.sql and signature-schema.sql on an isolated D1 database.
CREATE TABLE IF NOT EXISTS custom_order_approved_document_sets (
  source TEXT NOT NULL DEFAULT 'tally-live' CHECK(source='tally-live'),
  source_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision>=1),
  purchase_order TEXT NOT NULL,
  approved_total_cents INTEGER NOT NULL CHECK(approved_total_cents>=0),
  included_hours INTEGER NOT NULL CHECK(included_hours BETWEEN 0 AND 10000),
  manifest_sha256 TEXT NOT NULL CHECK(length(manifest_sha256)=64),
  approved_at TEXT NOT NULL,
  PRIMARY KEY(source,source_id,revision),
  UNIQUE(manifest_sha256),
  FOREIGN KEY(source,source_id,revision)
    REFERENCES custom_order_lead_decisions(source,source_id,revision)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS custom_order_approved_documents (
  source TEXT NOT NULL DEFAULT 'tally-live' CHECK(source='tally-live'),
  source_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  document_index INTEGER NOT NULL CHECK(document_index BETWEEN 0 AND 6),
  document_kind TEXT NOT NULL CHECK(document_kind IN
    ('sections-1-3','section-4','nda','copyright-transfer','other-approved')),
  document_label TEXT NOT NULL CHECK(length(document_label) BETWEEN 1 AND 90),
  sha256 TEXT NOT NULL CHECK(length(sha256)=64),
  pdf BLOB NOT NULL CHECK(length(pdf) BETWEEN 5 AND 1500000),
  PRIMARY KEY(source,source_id,revision,document_index),
  FOREIGN KEY(source,source_id,revision)
    REFERENCES custom_order_approved_document_sets(source,source_id,revision)
) WITHOUT ROWID;
