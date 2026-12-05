// Internal-only signing storage helpers: no public endpoint or deployment.
// Caller must authenticate customer, show the approved PDF, enforce CSRF/rate
// limits, and authorize the purchase order before invoking these functions.
const utf8 = new TextEncoder();
export async function sha256Hex(bytes) {
  const result = await crypto.subtle.digest("SHA-256", typeof bytes === "string" ? utf8.encode(bytes) : bytes);
  return Array.from(new Uint8Array(result), n => n.toString(16).padStart(2, "0")).join("");
}
const isText = (x, max) => typeof x === "string" && x.trim() === x && x.length > 0 && x.length <= max;
const pdfBytes = value => value instanceof Uint8Array ? value :
  value instanceof ArrayBuffer ? new Uint8Array(value) : null;
const isPdf = value => {
  const bytes = pdfBytes(value);
  return Boolean(bytes && bytes.byteLength >= 5 &&
    new TextDecoder().decode(bytes.subarray(0, 5)) === "%PDF-");
};

export async function prepareSigningInvite(db, {sourceId, revision, customerEmail, agreementManifestSha256, expiration}) {
  if (!db || !isText(sourceId, 200) || !Number.isSafeInteger(revision) || revision < 1 ||
      !isText(customerEmail, 180) || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(customerEmail) ||
      !/^[a-f0-9]{64}$/.test(agreementManifestSha256 || "") || !Number.isFinite(Date.parse(expiration)) ||
      Date.parse(expiration) <= Date.now()) throw new TypeError("Invalid signing invitation");
  const token = Array.from(crypto.getRandomValues(new Uint8Array(32)),
    byte => byte.toString(16).padStart(2, "0")).join("");
  const inviteId = crypto.randomUUID();
  const tokenHash = await sha256Hex(token);
  const agreementHash = agreementManifestSha256;
  const result = await db.prepare(`
    INSERT INTO custom_order_signature_invites
      (source,source_id,revision,invite_id,token_sha256,agreement_sha256,
       customer_email,issued_at,expires_at)
    SELECT 'tally-live',?,?,?,?,?,?,?,?
    WHERE EXISTS (
      SELECT 1 FROM custom_order_lead_decisions AS d
      WHERE d.source='tally-live' AND d.source_id=? AND d.revision=?
      AND d.decision='approve'
      AND d.revision=(SELECT MAX(revision) FROM custom_order_lead_decisions
        WHERE source=d.source AND source_id=d.source_id)
    )
    ON CONFLICT DO NOTHING
  `).bind(sourceId,revision,inviteId,tokenHash,agreementHash,customerEmail,
    new Date().toISOString(),expiration,sourceId,revision).run();
  if (result.meta.changes !== 1) throw new Error("No current approval or invite already exists");
  // Only disclose token to the private authenticated invite-delivery service.
  return {inviteId, token, agreementHash};
}

const sections = ["Project agreement","Payment and invoices","Ownership and permitted use","Privacy and project materials"];
export function validateSigningPayload(payload) {
  if (!payload || typeof payload !== "object" ||
      !isText(payload.customer,100) || !isText(payload.printedName,100) ||
      payload.customer.toLowerCase() !== payload.printedName.toLowerCase() ||
      !/^SBDD-\d{4}-[A-Z0-9]{8}$/.test(payload.purchaseOrder || "") ||
      !Number.isSafeInteger(payload.revision) || payload.revision < 1 ||
      !Array.isArray(payload.initials) || payload.initials.length !== sections.length ||
      payload.initials.some((x,i) => x?.section !== sections[i] || !isText(x.initials,8)) ||
      !["yes","no"].includes(payload.gallery) || payload.ai !== "yes" ||
      !["yes","no"].includes(payload.photos) ||
      !["review","decline"].includes(payload.copyrightDecision) ||
      payload.electronicSignatureConsent !== true ||
      !["typed","drawn"].includes(payload.signatureType) ||
      !isText(payload.signature,150000) ||
      (payload.signatureType === "typed" &&
        payload.signature.toLowerCase() !== payload.printedName.toLowerCase()) ||
      (payload.signatureType === "drawn" &&
        !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(payload.signature)) ||
      !/^[a-f0-9]{64}$/.test(payload.agreementSha256 || "")) {
    throw new TypeError("Invalid signature payload");
  }
  return true;
}

export async function recordAuthenticatedSignature(db, {inviteId, token, emailSessionToken, payload, signedPdf, signedAt = new Date().toISOString()}) {
  validateSigningPayload(payload);
  if (!db || !isText(inviteId,64) || !/^[a-f0-9]{64}$/.test(token || "") ||
      !/^[a-f0-9]{64}$/.test(emailSessionToken || "") ||
      !isPdf(signedPdf) || signedPdf.byteLength > 1_500_000 ||
      typeof signedAt !== "string" || !Number.isFinite(Date.parse(signedAt)))
    throw new TypeError("Invalid signed document");
  const pdf = pdfBytes(signedPdf);
  const tokenHash = await sha256Hex(token);
  const emailSessionHash = await sha256Hex(emailSessionToken);
  const payloadJson = JSON.stringify(payload);
  const payloadHash = await sha256Hex(payloadJson);
  const pdfHash = await sha256Hex(signedPdf);
  const record = await db.prepare(`
    SELECT i.source_id, i.revision, i.agreement_sha256, p.purchase_order
    FROM custom_order_signature_invites i
    JOIN custom_order_purchase_orders p ON p.source=i.source AND p.source_id=i.source_id
    JOIN custom_order_lead_decisions d ON d.source=i.source AND d.source_id=i.source_id AND d.revision=i.revision
    JOIN custom_order_signing_email_challenges c ON c.invite_id=i.invite_id
    WHERE i.invite_id=? AND i.token_sha256=? AND c.session_hash=?
      AND c.verified_at IS NOT NULL AND c.consumed_at IS NULL
      AND c.session_expires_at>? AND i.consumed_at IS NULL
      AND i.revoked_at IS NULL AND i.expires_at>? AND d.decision='approve'
      AND d.revision=(SELECT MAX(revision) FROM custom_order_lead_decisions
        WHERE source=d.source AND source_id=d.source_id)
  `).bind(inviteId, tokenHash, emailSessionHash, signedAt, signedAt).first();
  if (!record || record.purchase_order !== payload.purchaseOrder ||
      record.revision !== payload.revision ||
      record.agreement_sha256 !== payload.agreementSha256) throw new Error("Invite or document mismatch");
  // D1 batch is transactional; consumed invite and signed record must commit
  // together. Caller must still supply an independently verified PDF.
  const statements = [
    db.prepare(`UPDATE custom_order_signature_invites SET consumed_at=?
      WHERE invite_id=? AND token_sha256=? AND consumed_at IS NULL
        AND revoked_at IS NULL AND expires_at>?`).bind(signedAt,inviteId,tokenHash,signedAt),
    db.prepare(`UPDATE custom_order_signing_email_challenges
      SET consumed_at=? WHERE invite_id=? AND session_hash=? AND verified_at IS NOT NULL
        AND consumed_at IS NULL AND session_expires_at>?`).bind(signedAt,inviteId,emailSessionHash,signedAt),
    db.prepare(`INSERT INTO custom_order_signature_records
      (source,source_id,revision,invite_id,agreement_sha256,payload_sha256,
       signature_type,signed_payload_json,signed_at,signed_pdf,pdf_sha256)
      VALUES ('tally-live',?,?,?,?,?,?,?,?,?,?)`).bind(
      record.source_id,record.revision,inviteId,record.agreement_sha256,
      payloadHash,payload.signatureType,payloadJson,signedAt,
      pdf.buffer.slice(pdf.byteOffset,pdf.byteOffset + pdf.byteLength),pdfHash)
  ];
  await db.batch(statements);
  return {purchaseOrder:record.purchase_order,revision:record.revision,
    signedAt,payloadHash,pdfHash};
}
