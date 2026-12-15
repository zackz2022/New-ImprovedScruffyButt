CREATE TABLE IF NOT EXISTS journey_sandbox_delivery_download_evidence (
  order_id INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  archive_sha256 TEXT NOT NULL CHECK(length(archive_sha256)=64),
  receipt_sha256 TEXT NOT NULL CHECK(length(receipt_sha256)=64),
  served_at TEXT,
  opened_at TEXT,
  opened_by TEXT,
  owner_notice_id TEXT UNIQUE,
  owner_notice_delivered_at TEXT,
  prior_archive_ref TEXT,
  prior_archive_sha256 TEXT,
  prior_notice_id TEXT,
  prior_notice_delivered_at TEXT,
  PRIMARY KEY(order_id,revision),
  FOREIGN KEY(order_id,revision) REFERENCES journey_sandbox_project_closeout(order_id,revision),
  CHECK ((opened_at IS NULL) = (opened_by IS NULL)),
  CHECK (opened_at IS NULL OR served_at IS NOT NULL)
) WITHOUT ROWID;
