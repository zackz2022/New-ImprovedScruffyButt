CREATE TABLE sandbox_service_checkouts (
  request_id TEXT PRIMARY KEY,
  cart_json TEXT NOT NULL,
  summary_json TEXT NOT NULL,
  paypal_order_id TEXT UNIQUE,
  capture_id TEXT UNIQUE,
  receipt_state TEXT CHECK (receipt_state IN ('pending', 'sent', 'expired')),
  receipt_created_at INTEGER,
  receipt_next_attempt INTEGER,
  receipt_message_id TEXT
);
