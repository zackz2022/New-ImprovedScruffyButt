-- STAGING ONLY: private durable intake ledger. Do not apply to production
-- until first-party route, secure payload store, and recovery sweeper exist.
CREATE TABLE IF NOT EXISTS website_order_jobs (
 task_id TEXT PRIMARY KEY NOT NULL,
 idempotency_hash TEXT NOT NULL UNIQUE,
 state TEXT NOT NULL DEFAULT 'pending'
  CHECK(state IN ('waiting','pending','queued','processing','completed','failed')),
 admission_lane TEXT NOT NULL DEFAULT 'immediate'
  CHECK(admission_lane IN ('immediate','waiting')),
 created_at TEXT NOT NULL,
 queued_at TEXT,
 completed_at TEXT,
 attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0),
 lease_token TEXT,
 lease_until TEXT,
 payload_sha256 TEXT NOT NULL CHECK(length(payload_sha256)=64),
 private_payload_key TEXT NOT NULL UNIQUE,
 error_code TEXT
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_website_order_jobs_waiting
 ON website_order_jobs(state,created_at);
CREATE INDEX IF NOT EXISTS idx_website_order_jobs_recovery
 ON website_order_jobs(state,created_at);
CREATE INDEX IF NOT EXISTS idx_website_order_jobs_lease
 ON website_order_jobs(state,lease_until);
-- Intentionally no client IP/PII in queue or indexed ledger.
-- Store connection IP only in the existing restricted audit table.
