CREATE TABLE IF NOT EXISTS journey_sandbox_intake_signatures (
  order_id INTEGER NOT NULL REFERENCES journey_orders(id),
  revision INTEGER NOT NULL CHECK (revision = 1),
  role TEXT NOT NULL CHECK (role IN ('owner', 'client')),
  packet_sha256 TEXT NOT NULL CHECK (length(packet_sha256) = 64),
  signer_name TEXT NOT NULL,
  actor_email TEXT NOT NULL,
  signed_at TEXT NOT NULL,
  PRIMARY KEY (order_id, revision, role)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS journey_sandbox_intake_pdfs (
  order_id INTEGER NOT NULL REFERENCES journey_orders(id),
  revision INTEGER NOT NULL CHECK (revision = 1),
  template_id TEXT NOT NULL CHECK (template_id IN ('customer-agreement', 'liability-acknowledgment')),
  packet_sha256 TEXT NOT NULL CHECK (length(packet_sha256) = 64),
  document_sha256 TEXT NOT NULL CHECK (length(document_sha256) = 64),
  document_ref TEXT NOT NULL,
  PRIMARY KEY (order_id, revision, template_id)
) WITHOUT ROWID;
