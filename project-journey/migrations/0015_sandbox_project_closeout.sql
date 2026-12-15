CREATE TABLE IF NOT EXISTS journey_sandbox_project_closeout (
  order_id INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  agreement_sha256 TEXT NOT NULL CHECK(length(agreement_sha256)=64),
  archive_sha256 TEXT NOT NULL CHECK(length(archive_sha256)=64),
  archive_ref TEXT NOT NULL,
  prepared_at TEXT NOT NULL,
  notice_id TEXT UNIQUE,
  notice_delivered_at TEXT,
  delivery_task_gid TEXT,
  confirmed_at TEXT,
  confirmed_by TEXT,
  asana_completed INTEGER NOT NULL DEFAULT 0 CHECK(asana_completed IN (0,1)),
  PRIMARY KEY (order_id,revision),
  FOREIGN KEY (order_id,revision) REFERENCES journey_sandbox_copyright_signing(order_id,revision),
  CHECK ((confirmed_at IS NULL) = (confirmed_by IS NULL)),
  CHECK (confirmed_at IS NULL OR notice_delivered_at IS NOT NULL)
) WITHOUT ROWID;
