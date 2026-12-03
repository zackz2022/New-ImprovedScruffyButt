import { readWebhookBody } from "./tally-intake.mjs";
import { fileAgreementReply } from "./agreement-email.mjs";
import { fileRightsReply } from "./project-email.mjs";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const maxBodyBytes = 256 * 1024;
const toleranceSeconds = 300;

const headerValues = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };
const reply = status => new Response(null, { status, headers: headerValues });
const base64Bytes = value => Uint8Array.from(atob(value), character => character.charCodeAt(0));

async function verifySignature(headers, body, secret) {
  const id = headers.get("svix-id");
  const timestamp = headers.get("svix-timestamp");
  const signature = headers.get("svix-signature");
  if (!/^msg_[A-Za-z0-9]+$/.test(id ?? "") || !/^\d{1,12}$/.test(timestamp ?? "") || !signature ||
      Math.abs(Date.now() / 1000 - Number(timestamp)) > toleranceSeconds) return false;

  const keyBytes = base64Bytes(secret.slice("whsec_".length));
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const prefix = encoder.encode(`${id}.${timestamp}.`);
  const signed = new Uint8Array(prefix.length + body.length);
  signed.set(prefix);
  signed.set(body, prefix.length);

  for (const candidate of signature.split(/\s+/)) {
    if (!/^v1,[A-Za-z0-9+/]{43}=$/.test(candidate)) continue;
    if (await crypto.subtle.verify("HMAC", key, base64Bytes(candidate.slice(3)), signed)) return true;
  }
  return false;
}

export async function receiveResend(request, env) {
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { ...headerValues, Allow: "POST" } });
  }
  const secret = env.RESEND_WEBHOOK_SECRET;
  const testRecipient = env.RESEND_TEST_RECIPIENT?.trim().toLowerCase();
  if (!secret?.startsWith("whsec_") || !testRecipient || !env.ORDERS) return reply(503);

  const body = await readWebhookBody(request, maxBodyBytes);
  if (!body) return reply(413);
  try {
    if (!await verifySignature(request.headers, body, secret)) return reply(401);
  } catch {
    return reply(503);
  }

  let event;
  try {
    event = JSON.parse(decoder.decode(body));
  } catch {
    return reply(400);
  }
  if (event?.type !== "email.received") return reply(200);

  const { email_id: emailId, to } = event.data ?? {};
  if (typeof emailId !== "string" || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(emailId) ||
      !Array.isArray(to)) return reply(400);
  try {
    if (to.some(address => typeof address === "string" && address.trim().toLowerCase() === testRecipient)) {
      await env.ORDERS.prepare(`
        INSERT INTO custom_order_resend_receipts (email_id, recorded_at)
        VALUES (?, ?) ON CONFLICT(email_id) DO NOTHING
      `).bind(emailId, new Date().toISOString()).run();
    } else if (!await fileRightsReply(env, event.data)) {
      await fileAgreementReply(env, event.data);
    }
  } catch {
    return reply(503);
  }
  return reply(200);
}
