// PRIVATE STAGING ORCHESTRATOR. No public HTTP route is exposed.
// The caller must have already verified customer identity, CSRF, rate limits,
// and read the approved document bytes from owner-controlled private storage.
// Never accept ownerApprovedDocuments from a public client request.
import {sha256Hex,recordAuthenticatedSignature,validateSigningPayload} from "./signature-records.mjs";
import {assembleAuthenticatedPacket} from "./packet-handoff.mjs";
import {checkVerifiedSession} from "./email-verification.mjs";

export async function finalizeVerifiedCustomerSignature({
  db, inviteId, token, emailSessionToken, authenticatedEmail, payload, ownerApprovedDocuments
}) {
  if (!db || typeof authenticatedEmail !== "string" ||
      !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(authenticatedEmail) ||
      typeof inviteId !== "string" || !/^[a-f0-9-]{36}$/i.test(inviteId) ||
      typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token) ||
      typeof emailSessionToken !== "string" || !/^[a-f0-9]{64}$/.test(emailSessionToken)) {
    throw new TypeError("Authenticated signing session required");
  }
  validateSigningPayload(payload);
  const now = new Date();
  if (!await checkVerifiedSession(db,{inviteId,sessionToken:emailSessionToken,now}))
    throw new Error("Email verification is missing, expired, or already used");
  const tokenHash = await sha256Hex(token);
  const invite = await db.prepare(`
    SELECT i.source_id,i.revision,i.customer_email,i.agreement_sha256,
           p.purchase_order
    FROM custom_order_signature_invites AS i
    JOIN custom_order_purchase_orders AS p ON p.source=i.source AND p.source_id=i.source_id
    JOIN custom_order_lead_decisions AS d
      ON d.source=i.source AND d.source_id=i.source_id AND d.revision=i.revision
    WHERE i.invite_id=? AND i.token_sha256=? AND i.consumed_at IS NULL
      AND i.revoked_at IS NULL AND i.expires_at>? AND d.decision='approve'
      AND d.revision=(SELECT MAX(revision) FROM custom_order_lead_decisions
        WHERE source=d.source AND source_id=d.source_id)
  `).bind(inviteId,tokenHash,now.toISOString()).first();
  if (!invite || invite.customer_email.trim().toLowerCase() !== authenticatedEmail.trim().toLowerCase() ||
      invite.purchase_order !== payload.purchaseOrder || invite.revision !== payload.revision ||
      invite.agreement_sha256 !== payload.agreementSha256) {
    throw new Error("Signing invitation is expired, used, or does not match authenticated customer");
  }
  const assembled = await assembleAuthenticatedPacket({
    invitedManifestSha256:invite.agreement_sha256,
    payload,ownerApprovedDocuments,now
  });
  // Current D1 signed-packet column is intentionally capped to 1.5 MB.
  // Large files require a separately reviewed private R2 storage migration.
  if (assembled.pdf.byteLength > 1_500_000) {
    throw new RangeError("Signed PDF too large for current private database storage");
  }
  const stored = await recordAuthenticatedSignature(db,{
    inviteId,token,emailSessionToken,payload:assembled.record,signedPdf:assembled.pdf,
    signedAt:assembled.record.signedAt
  });
  if (stored.pdfHash !== assembled.sha256 ||
      stored.purchaseOrder !== invite.purchase_order ||
      stored.revision !== invite.revision) throw new Error("Signed PDF record mismatch");
  // Do not send customer data to email or mark an invoice paid here.
  return Object.freeze({
    purchaseOrder:stored.purchaseOrder,revision:stored.revision,
    signedAt:stored.signedAt,pdfHash:stored.pdfHash,
    status:"filed-for-owner-review"
  });
}
