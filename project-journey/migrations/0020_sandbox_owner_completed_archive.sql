CREATE TABLE IF NOT EXISTS journey_sandbox_owner_completed_archives (
  order_id INTEGER NOT NULL REFERENCES journey_orders(id),
  revision INTEGER NOT NULL CHECK (revision BETWEEN 1 AND 999),
  archive_ref TEXT NOT NULL,
  archive_sha256 TEXT NOT NULL CHECK (length(archive_sha256) = 64),
  completed_at TEXT NOT NULL,
  stored_at TEXT NOT NULL,
  restore_verified_at TEXT NOT NULL,
  PRIMARY KEY (order_id, revision)
) WITHOUT ROWID;
