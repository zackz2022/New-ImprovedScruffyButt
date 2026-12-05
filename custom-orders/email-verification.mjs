// Staging-only private email possession check for one signing invitation.
// This module has no HTTP routes or email provider integration. An authenticated
// owner service must initiate and deliver a code to the stored invite email.
// Never return a challenge code through a public HTTP response.
import { sha256Hex } from "./signature-records.mjs";

const identifier = /^[a-f0-9-]{36}$/i;
const HEX = /^[a-f0-9]{64}$/;
function randomHex(bytes) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)),
    n => n.toString(16).padStart(2, "0")).join("");
}
async function codeDigest(inviteId, code, secret) {
  if (!secret || typeof secret !== "string" || secret.length < 32)
    throw new TypeError("Signing challenge secret required");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret),
    {name:"HMAC", hash:"SHA-256"},false,["sign"]);
  const data=new TextEncoder().encode(inviteId+":"+code);
  return Array.from(new Uint8Array(await crypto.subtle.sign("HMAC",key,data)),
    n => n.toString(16).padStart(2,"0")).join("");
}
export async function issueEmailChallenge(db, {inviteId, hmacSecret, now = new Date()}) {
  if (!db || !identifier.test(inviteId || "") || !(now instanceof Date) ||
      !Number.isFinite(now.getTime())) throw new TypeError("Invalid challenge request");
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 100_000_000).padStart(8,"0");
  const hash = await codeDigest(inviteId,code,hmacSecret);
  const expiresAt = new Date(now.getTime()+10*60*1000).toISOString();
  const result=await db.prepare(`
    INSERT INTO custom_order_signing_email_challenges
      (invite_id,challenge_hash,issued_at,expires_at)
    SELECT i.invite_id,?,?,? FROM custom_order_signature_invites AS i
    JOIN custom_order_lead_decisions AS d
      ON d.source=i.source AND d.source_id=i.source_id AND d.revision=i.revision
    WHERE i.invite_id=? AND i.consumed_at IS NULL AND i.revoked_at IS NULL
      AND i.expires_at>? AND d.decision='approve'
      AND d.revision=(SELECT MAX(revision) FROM custom_order_lead_decisions
        WHERE source=d.source AND source_id=d.source_id)
    ON CONFLICT DO NOTHING
  `).bind(hash,now.toISOString(),expiresAt,inviteId,now.toISOString()).run();
  if (result.meta.changes !== 1) throw new Error("Challenge unavailable or already issued");
  // Deliver only via a private email provider to the invite's stored address.
  return {code,expiresAt};
}

export async function verifyEmailChallenge(db,{inviteId,code,hmacSecret,now=new Date()}) {
  if (!db || !identifier.test(inviteId || "") || !/^\d{8}$/.test(code || "") ||
      !(now instanceof Date) || !Number.isFinite(now.getTime())) throw new TypeError("Invalid verification request");
  const hashed = await codeDigest(inviteId,code,hmacSecret);
  const current=await db.prepare(`
    SELECT c.challenge_hash FROM custom_order_signing_email_challenges AS c
    JOIN custom_order_signature_invites AS i ON i.invite_id=c.invite_id
    WHERE c.invite_id=? AND c.expires_at>? AND c.attempts<5 AND c.verified_at IS NULL
      AND i.expires_at>? AND i.consumed_at IS NULL AND i.revoked_at IS NULL
  `).bind(inviteId,now.toISOString(),now.toISOString()).first();
  if (!current) return null;
  const matched=hashed === current.challenge_hash;
  // Every valid-shaped attempt counts, including a successful one.
  // D1 UPDATE predicates enforce one winner under concurrent verification.
  const session=matched ? randomHex(32) : null;
  const sessionHash=session ? await sha256Hex(session) : null;
  const expires=new Date(now.getTime()+15*60*1000).toISOString();
  const result=await db.prepare(`
    UPDATE custom_order_signing_email_challenges
    SET attempts=attempts+1,
        verified_at=CASE WHEN challenge_hash=? THEN ? ELSE verified_at END,
        session_hash=CASE WHEN challenge_hash=? THEN ? ELSE session_hash END,
        session_expires_at=CASE WHEN challenge_hash=? THEN ? ELSE session_expires_at END
    WHERE invite_id=? AND expires_at>? AND attempts<5 AND verified_at IS NULL
  `).bind(hashed,now.toISOString(),hashed,sessionHash,hashed,expires,inviteId,now.toISOString()).run();
  if (result.meta.changes !== 1 || !matched) return null;
  return {sessionToken:session,expiresAt:expires};
}
export async function checkVerifiedSession(db,{inviteId,sessionToken,now=new Date()}) {
  if (!db || !identifier.test(inviteId || "") || !HEX.test(sessionToken || "") ||
      !(now instanceof Date) || !Number.isFinite(now.getTime())) return false;
  const hash=await sha256Hex(sessionToken);
  const row=await db.prepare(`
    SELECT 1 AS valid FROM custom_order_signing_email_challenges c
    JOIN custom_order_signature_invites i ON i.invite_id=c.invite_id
    WHERE c.invite_id=? AND c.session_hash=? AND c.verified_at IS NOT NULL
      AND c.consumed_at IS NULL AND c.session_expires_at>?
      AND i.revoked_at IS NULL AND i.consumed_at IS NULL AND i.expires_at>?
  `).bind(inviteId,hash,now.toISOString(),now.toISOString()).first();
  return Boolean(row);
}
