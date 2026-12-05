import { reservePurchaseOrder } from "./purchase-orders.mjs";
import { notifyOwnerPurchaseOrderFailureSafely } from "./purchase-order-alerts.mjs";
import { startConnectionAudit, recordConnectionAuditSafely } from "./request-connection-audit.mjs";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const insertLead = "INSERT INTO custom_order_leads (source, source_id, title, submitted_at) VALUES (?, ?, ?, ?) ON CONFLICT(source, source_id) DO NOTHING";
const answerTypes = new Set([
  "INPUT_TEXT", "TEXTAREA", "INPUT_EMAIL", "INPUT_PHONE_NUMBER", "INPUT_NUMBER",
  "INPUT_DATE", "INPUT_TIME", "INPUT_LINK", "MULTIPLE_CHOICE", "DROPDOWN", "CHECKBOXES",
  "LINEAR_SCALE", "RATING"
]);

function inquiryAnswers(fields) {
  return fields.flatMap(field => {
    if (field?.type === "HIDDEN_FIELDS" && field.label === "package") {
      const packageName = typeof field.value === "string" ? field.value.trim().slice(0, 150) : "";
      return packageName ? [["Package selected on the website", packageName]] : [];
    }
    if (!answerTypes.has(field?.type) || typeof field.label !== "string" || !field.label.trim()) return [];
    const options = new Map(Array.isArray(field.options) ? field.options.map(option => [option?.id, option?.text]) : []);
    const values = Array.isArray(field.value) ? field.value : [field.value];
    const answer = values.slice(0, 30).map(value => {
      const label = options.get(value) ?? value;
      return typeof label === "string" || typeof label === "number" ? String(label).trim().slice(0, 4000) : "";
    }).filter(Boolean).join(", ");
    return answer ? [[field.label.trim().slice(0, 300), answer]] : [];
  });
}

export async function readWebhookBody(request, maxPayloadBytes) {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxPayloadBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

export async function receiveTally(request, env) {
  const headers = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };
  const reply = status => new Response(null, { status, headers });
  const { pathname } = new URL(request.url);
  const isLive = pathname === "/tally/live";
  if (!isLive && pathname !== "/tally") return reply(404);
  const secret = isLive ? env.TALLY_LIVE_SECRET : env.TALLY_TEST_SECRET;
  const formId = isLive ? env.TALLY_LIVE_FORM_ID : env.TALLY_TEST_FORM_ID;
  const maxPayloadBytes = (isLive ? 256 : 24) * 1024;
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { ...headers, Allow: "POST" } });

  const signature = request.headers.get("Tally-Signature");
  if (!secret || !formId) return reply(503);
  if (!signature || !/^[A-Za-z0-9+/]{43}=$/.test(signature)) return reply(401);
  if (!request.headers.get("Content-Type")?.toLowerCase().startsWith("application/json")) return reply(415);
  if (Number(request.headers.get("Content-Length")) > maxPayloadBytes) return reply(413);

  let poAssignmentUnderway=null;
  let audit=null;
  try {
    const payload = await readWebhookBody(request, maxPayloadBytes);
    if (!payload) return reply(413);
    const signed = Uint8Array.from(atob(signature), byte => byte.charCodeAt(0));
    const key = await crypto.subtle.importKey("raw", encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    if (!await crypto.subtle.verify("HMAC", key, signed, payload)) return reply(401);
    if(isLive)audit=startConnectionAudit(request,{source:"tally-live"});

    let event;
    try {
      event = JSON.parse(decoder.decode(payload));
    } catch {
      return reply(400);
    }
    const data = event?.data;
    if (event?.eventType !== "FORM_RESPONSE" || data?.formId !== formId) return reply(403);
    const submissionId = data.submissionId;
    const submittedAt = Date.parse(data.createdAt);
    if (typeof submissionId !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(submissionId) ||
        !Array.isArray(data.fields) || !Number.isFinite(submittedAt)) return reply(400);

    const submittedAtIso = new Date(submittedAt).toISOString();
    const db = env.ORDERS;
    if (isLive) {
      poAssignmentUnderway=submissionId;
      const answers = inquiryAnswers(data.fields);
      const customer = answers.find(([label]) => label.toLowerCase() === "your name")?.[1];
      const title = customer ? `Design inquiry · ${customer.slice(0, 140)}` : "Design Project Inquiry";
      await db.batch([
        db.prepare(insertLead).bind("tally-live", submissionId, title, submittedAtIso),
        db.prepare(
          "INSERT INTO custom_order_lead_details (source, source_id, answers) VALUES (?, ?, ?) ON CONFLICT(source, source_id) DO NOTHING"
        ).bind("tally-live", submissionId, JSON.stringify(answers)),
        reservePurchaseOrder(db, submissionId, submittedAtIso)
      ]);
      poAssignmentUnderway=null;
      // Separate private audit row; this write never serializes other orders.
      await recordConnectionAuditSafely(db,audit,{
        sourceId:submissionId,resultCode:"ACCEPTED"
      });
    } else {
      const title = data.fields.find(field => field?.type === "INPUT_TEXT" && field.label === "Sample project name")?.value;
      if (typeof title !== "string" || !title.trim() || title.length > 140) return reply(400);
      await db.prepare(insertLead).bind("tally-test", submissionId, `Tally test · ${title.trim()}`, submittedAtIso).run();
    }
    return reply(204);
  } catch {
    if(poAssignmentUnderway){
      // The intake batch is atomic: no partial customer order is filed.
      // If an insert collision or database failure occurs, tell the owner
      // that the PO assignment is unconfirmed instead of retrying silently.
      await recordConnectionAuditSafely(env.ORDERS,audit,{
        sourceId:poAssignmentUnderway,resultCode:"PO_ASSIGNMENT_UNCONFIRMED"
      });
      await notifyOwnerPurchaseOrderFailureSafely(env,{
        sourceId:poAssignmentUnderway,code:"PO_ASSIGNMENT_UNCONFIRMED"
      });
    }
    return reply(503);
  }
}
