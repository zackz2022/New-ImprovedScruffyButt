-- PRIVATE STAGING. Apply explicitly to isolated D1 before wiring the intake.
-- Cloudflare edge IP is stored only in restricted request audit, not public PO files.
CREATE TABLE IF NOT EXISTS custom_order_request_connections (
 request_id TEXT PRIMARY KEY NOT NULL,
 source TEXT NOT NULL CHECK(source IN ('tally-live','website-direct')),
 source_id TEXT NOT NULL,
 received_at TEXT NOT NULL,
 second_bucket INTEGER NOT NULL,
 duration_ms INTEGER NOT NULL CHECK(duration_ms>=0),
 connection_ip TEXT,
 ip_role TEXT NOT NULL CHECK(ip_role IN ('webhook-provider','website-visitor')),
 result_code TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_request_connections_second
 ON custom_order_request_connections(second_bucket,source,result_code);
CREATE INDEX IF NOT EXISTS idx_request_connections_submission
 ON custom_order_request_connections(source,source_id);
-- Restrict table to server/owner accounts. Recommended IP retention 30 days:
-- DELETE FROM custom_order_request_connections
-- WHERE second_bucket < CAST(strftime('%s','now','-30 days') AS INTEGER);
-- Schedule retention only after owner approval and checking legal obligations.
