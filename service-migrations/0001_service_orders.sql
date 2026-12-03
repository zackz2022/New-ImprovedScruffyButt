PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS service_requests (
 id TEXT PRIMARY KEY, customer_name TEXT NOT NULL, customer_email TEXT NOT NULL,
 specifications TEXT NOT NULL DEFAULT '', estimate_json TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending_review' CHECK(status IN ('pending_review','declined','approved','agreement_sent','awaiting_payment','deposit_paid','in_progress','awaiting_final_payment','completed','cancelled')),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS service_items (
 request_id TEXT NOT NULL REFERENCES service_requests(id), item_id TEXT NOT NULL,
 quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 20), unit_cents INTEGER NOT NULL CHECK(unit_cents >= 0),
 PRIMARY KEY(request_id,item_id)
);
CREATE TABLE IF NOT EXISTS project_approvals (
 request_id TEXT PRIMARY KEY REFERENCES service_requests(id), decision TEXT NOT NULL CHECK(decision IN ('approved','declined')),
 owner_identity TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', decided_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS customer_agreements (
 id TEXT PRIMARY KEY, request_id TEXT NOT NULL REFERENCES service_requests(id), version INTEGER NOT NULL CHECK(version > 0),
 terms_json TEXT NOT NULL, content_hash TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 accepted_at TEXT, accepted_hash TEXT, UNIQUE(request_id,version)
);
CREATE TABLE IF NOT EXISTS service_payments (
 id TEXT PRIMARY KEY, request_id TEXT NOT NULL REFERENCES service_requests(id), agreement_id TEXT NOT NULL REFERENCES customer_agreements(id),
 stage TEXT NOT NULL CHECK(stage IN ('initial','final')), amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
 currency TEXT NOT NULL DEFAULT 'USD' CHECK(currency='USD'), paypal_order_id TEXT UNIQUE, capture_id TEXT UNIQUE,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','captured','failed','cancelled','refunded')),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS email_notifications (
 id TEXT PRIMARY KEY, request_id TEXT NOT NULL REFERENCES service_requests(id), kind TEXT NOT NULL,
 recipient TEXT NOT NULL, provider_id TEXT, status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sent','failed')),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS project_history (
 id INTEGER PRIMARY KEY AUTOINCREMENT, request_id TEXT NOT NULL REFERENCES service_requests(id),
 event TEXT NOT NULL, actor TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS service_requests_status_idx ON service_requests(status,created_at);
CREATE INDEX IF NOT EXISTS service_history_request_idx ON project_history(request_id,created_at);
