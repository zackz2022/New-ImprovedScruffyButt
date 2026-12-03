CREATE TABLE IF NOT EXISTS bookstore_activity (
  day TEXT NOT NULL,
  country TEXT NOT NULL,
  event TEXT NOT NULL,
  page TEXT NOT NULL,
  book_id INTEGER NOT NULL,
  total INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (day, country, event, page, book_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS bookstore_daily_ip_visits (
  day TEXT NOT NULL,
  ip_key TEXT NOT NULL,
  visits INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (day, ip_key)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS bookstore_purchases (
  order_key TEXT NOT NULL,
  book_id INTEGER NOT NULL,
  day TEXT NOT NULL,
  country TEXT NOT NULL,
  payment_environment TEXT NOT NULL CHECK (payment_environment IN ('live', 'sandbox')),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (order_key, book_id)
) WITHOUT ROWID;

CREATE VIEW IF NOT EXISTS bookstore_daily_engagement AS
SELECT day, country, SUM(CASE WHEN event = 'visit' THEN total ELSE 0 END) AS visits,
       SUM(CASE WHEN event = 'page_view' THEN total ELSE 0 END) AS page_views,
       SUM(CASE WHEN event = 'click' THEN total ELSE 0 END) AS clicks
FROM bookstore_activity
GROUP BY day, country;

CREATE VIEW IF NOT EXISTS bookstore_page_popularity AS
SELECT day, country, page, event, total
FROM bookstore_activity
WHERE event IN ('page_view', 'click');

CREATE VIEW IF NOT EXISTS bookstore_item_interest AS
SELECT day, country, book_id, event, SUM(total) AS total
FROM bookstore_activity
WHERE book_id > 0 AND event IN ('page_view', 'book_preview', 'book_add')
GROUP BY day, country, book_id, event;

CREATE VIEW IF NOT EXISTS bookstore_item_sales AS
SELECT day, country, book_id, payment_environment,
       COUNT(*) AS orders, SUM(quantity) AS copies
FROM bookstore_purchases
GROUP BY day, country, book_id, payment_environment;

CREATE TABLE IF NOT EXISTS bookstore_checkout_reviews (
  id INTEGER PRIMARY KEY,
  order_key TEXT NOT NULL UNIQUE,
  payment_environment TEXT NOT NULL CHECK (payment_environment IN ('live', 'sandbox')),
  stars INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
  feedback TEXT NOT NULL,
  display_name TEXT NOT NULL,
  is_public INTEGER NOT NULL CHECK (is_public IN (0, 1)),
  needs_alert INTEGER NOT NULL CHECK (needs_alert IN (0, 1)),
  photo_key TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS bookstore_checkout_reviews_public
ON bookstore_checkout_reviews (payment_environment, is_public, id DESC);

CREATE TABLE IF NOT EXISTS bookstore_feedback_alerts (
  review_id INTEGER PRIMARY KEY REFERENCES bookstore_checkout_reviews(id),
  available_at INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  sent_at INTEGER
);

CREATE TRIGGER IF NOT EXISTS bookstore_queue_feedback_alert
AFTER INSERT ON bookstore_checkout_reviews
WHEN NEW.needs_alert = 1 AND NEW.payment_environment = 'live'
BEGIN
  INSERT INTO bookstore_feedback_alerts (review_id) VALUES (NEW.id);
END;

CREATE TABLE IF NOT EXISTS bookstore_review_reminders (
  order_key TEXT PRIMARY KEY,
  buyer_email TEXT,
  due_at INTEGER NOT NULL,
  next_attempt INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  send_state TEXT NOT NULL DEFAULT 'pending' CHECK (send_state IN ('pending', 'sent', 'reviewed'))
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS bookstore_review_reminders_pending
ON bookstore_review_reminders (send_state, next_attempt);
