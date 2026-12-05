-- STAGING ONLY: apply to an isolated D1 test database first.
-- Never deploy a customer signing endpoint without one-time token authentication,
-- current approved revision checks, rate limiting and private access controls.
CREATE TABLE IF NOT EXISTS custom_order_signature_invites (
  source TEXT NOT NULL DEFAULT 'tally-live' CHECK(source = 'tally-live'),
  source_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision >= 1),
  invite_id TEXT NOT NULL UNIQUE,
  token_sha256 TEXT NOT NULL UNIQUE CHECK(length(token_sha256) = 64),
  agreement_sha256 TEXT NOT NULL CHECK(length(agreement_sha256) = 64),
  customer_email TEXT NOT NULL,
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  revoked_at TEXT,
  PRIMARY KEY(source,source_id,revision),
  FOREIGN KEY(source,source_id,revision)
    REFERENCES custom_order_lead_decisions(source,source_id,revision)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS custom_order_signature_records (
  source TEXT NOT NULL DEFAULT 'tally-live' CHECK(source = 'tally-live'),
  source_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision >= 1),
  invite_id TEXT NOT NULL UNIQUE,
  agreement_sha256 TEXT NOT NULL CHECK(length(agreement_sha256) = 64),
  payload_sha256 TEXT NOT NULL CHECK(length(payload_sha256) = 64),
  signature_type TEXT NOT NULL CHECK(signature_type IN ('typed','drawn')),
  signed_payload_json TEXT NOT NULL,
  signed_at TEXT NOT NULL,
  signed_pdf BLOB,
  pdf_sha256 TEXT CHECK(pdf_sha256 IS NULL OR length(pdf_sha256) = 64),
  owner_reviewed_at TEXT,
  PRIMARY KEY(source,source_id,revision),
  FOREIGN KEY(source,source_id,revision)
    REFERENCES custom_order_lead_decisions(source,source_id,revision),
  FOREIGN KEY(invite_id) REFERENCES custom_order_signature_invites(invite_id)
) WITHOUT ROWID;

-- Staging only. Email code and verification tokens are never stored in plaintext.
-- Limit issuance to one challenge per invite; reissue a revoked invite for recovery.
CREATE TABLE IF NOT EXISTS custom_order_signing_email_challenges (
  invite_id TEXT PRIMARY KEY NOT NULL,
  challenge_hash TEXT NOT NULL CHECK(length(challenge_hash)=64),
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
  verified_at TEXT,
  session_hash TEXT UNIQUE CHECK(session_hash IS NULL OR length(session_hash)=64),
  session_expires_at TEXT,
  consumed_at TEXT,
  FOREIGN KEY(invite_id) REFERENCES custom_order_signature_invites(invite_id)
) WITHOUT ROWID;
