CREATE TABLE IF NOT EXISTS journey_sandbox_release_intake_signatures (
  order_id INTEGER NOT NULL REFERENCES journey_orders(id),
  revision INTEGER NOT NULL CHECK(revision=1),
  role TEXT NOT NULL CHECK(role IN ('owner','client')),
  packet_sha256 TEXT NOT NULL CHECK(length(packet_sha256)=64),
  signer_name TEXT NOT NULL,
  actor_email TEXT NOT NULL,
  choices_json TEXT NOT NULL CHECK(json_valid(choices_json)),
  signed_at TEXT NOT NULL,
  PRIMARY KEY(order_id,revision,role)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS journey_sandbox_release_intake_pdfs (
  order_id INTEGER NOT NULL REFERENCES journey_orders(id),
  revision INTEGER NOT NULL CHECK(revision=1),
  kind TEXT NOT NULL CHECK(kind IN ('agreement','liability')),
  packet_sha256 TEXT NOT NULL CHECK(length(packet_sha256)=64),
  ref TEXT NOT NULL,
  sha256 TEXT NOT NULL CHECK(length(sha256)=64),
  PRIMARY KEY(order_id,revision,kind)
) WITHOUT ROWID;
