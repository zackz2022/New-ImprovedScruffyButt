// PRIVATE staging: deliver a fictional invite's email verification code.
// No public route is registered. Requires a trusted owner operation and
// restricted Resend testing credentials. Never return the code from an API.
import { issueEmailChallenge } from "./email-verification.mjs";
import { emailAddress, resend } from "./agreement-email.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function sendSandboxSigningCode(env, {inviteId}) {
  if (!env?.ORDERS || !env.RESEND_API_KEY || !env.SIGNING_CODE_HMAC_SECRET ||
      !UUID.test(inviteId || "") || env.SIGNING_EMAIL_SANDBOX_ENABLED !== "true")
    throw new Error("Signing-code sandbox is not configured");
  const testRecipient=emailAddress(env.RESEND_TEST_RECIPIENT);
  const sender=emailAddress(env.RESEND_PROJECT_FROM);
  if (!testRecipient || !sender || !testRecipient.endsWith(".resend.app"))
    throw new Error("Restricted Resend test recipient or sender is missing");
  const invite=await env.ORDERS.prepare(`
    SELECT i.customer_email,p.purchase_order,i.revision
    FROM custom_order_signature_invites i
    JOIN custom_order_purchase_orders p ON p.source=i.source AND p.source_id=i.source_id
    JOIN custom_order_lead_decisions d ON d.source=i.source AND d.source_id=i.source_id AND d.revision=i.revision
    WHERE i.invite_id=? AND i.revoked_at IS NULL AND i.consumed_at IS NULL
      AND i.expires_at>? AND d.decision='approve'
      AND d.revision=(SELECT MAX(revision) FROM custom_order_lead_decisions
        WHERE source=d.source AND source_id=d.source_id)
  `).bind(inviteId,new Date().toISOString()).first();
  if (!invite || emailAddress(invite.customer_email)!==testRecipient)
    throw new Error("Signing code may only be sent to the configured fictional recipient");
  const {code,expiresAt}=await issueEmailChallenge(env.ORDERS,{
    inviteId,hmacSecret:env.SIGNING_CODE_HMAC_SECRET
  });
  // The code is never returned, logged or stored in plaintext. If Resend
  // fails after issuance, the challenge remains locked for manual test reset.
  const response=await resend(env,"/emails",{
    method:"POST",
    headers:{"Content-Type":"application/json",
      "Idempotency-Key":"signing-code/"+inviteId},
    body:JSON.stringify({
      from:sender,to:[testRecipient],
      subject:"Scruffy Butt signing verification (sandbox)",
      text:"This is a fictional-order verification code for "+invite.purchase_order+
        " (revision "+invite.revision+").\n\nCode: "+code+
        "\nExpires: "+expiresAt+
        "\n\nNever share this code. No live customer agreement is being signed."
    })
  });
  if (typeof response.id!=="string" || !response.id)
    throw new Error("Resend did not confirm signing verification email");
  return Object.freeze({sent:true,providerMessageId:response.id,expiresAt});
}
