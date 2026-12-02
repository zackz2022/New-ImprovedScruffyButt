CREATE TABLE IF NOT EXISTS custom_order_leads (
  source TEXT NOT NULL,
  source_id TEXT NOT NULL,
  title TEXT NOT NULL,
  submitted_at TEXT NOT NULL,
  PRIMARY KEY (source, source_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS custom_order_lead_details (
  source TEXT NOT NULL,
  source_id TEXT NOT NULL,
  answers TEXT NOT NULL,
  PRIMARY KEY (source, source_id),
  FOREIGN KEY (source, source_id) REFERENCES custom_order_leads (source, source_id)
) WITHOUT ROWID;
