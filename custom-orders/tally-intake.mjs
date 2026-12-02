const encoder = new TextEncoder();
const decoder = new TextDecoder();
const maxPayloadBytes = 24 * 1024;

async function readWebhookBody(request) {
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

export async function receiveTallyTest(request, env) {
  const headers = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };
  const reply = status => new Response(null, { status, headers });
  if (new URL(request.url).pathname !== "/tally") return reply(404);
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { ...headers, Allow: "POST" } });

  const signature = request.headers.get("Tally-Signature");
  if (!env.TALLY_TEST_SECRET || !env.TALLY_TEST_FORM_ID) return reply(503);
  if (!signature || !/^[A-Za-z0-9+/]{43}=$/.test(signature)) return reply(401);
  if (!request.headers.get("Content-Type")?.toLowerCase().startsWith("application/json")) return reply(415);
  if (Number(request.headers.get("Content-Length")) > maxPayloadBytes) return reply(413);

  try {
    const payload = await readWebhookBody(request);
    if (!payload) return reply(413);
    const signed = Uint8Array.from(atob(signature), byte => byte.charCodeAt(0));
    const key = await crypto.subtle.importKey("raw", encoder.encode(env.TALLY_TEST_SECRET),
      { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    if (!await crypto.subtle.verify("HMAC", key, signed, payload)) return reply(401);

    let event;
    try {
      event = JSON.parse(decoder.decode(payload));
    } catch {
      return reply(400);
    }
    const data = event?.data;
    if (event?.eventType !== "FORM_RESPONSE" || data?.formId !== env.TALLY_TEST_FORM_ID) return reply(403);
    const submissionId = data.submissionId;
    const title = Array.isArray(data.fields)
      ? data.fields.find(field => field?.type === "INPUT_TEXT" && field.label === "Sample project name")?.value
      : undefined;
    const submittedAt = Date.parse(data.createdAt);
    if (typeof submissionId !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(submissionId) ||
        typeof title !== "string" || !title.trim() || title.length > 140 || !Number.isFinite(submittedAt)) return reply(400);

    await env.ORDERS.prepare(
      "INSERT INTO custom_order_leads (source, source_id, title, submitted_at) VALUES (?, ?, ?, ?) ON CONFLICT(source, source_id) DO NOTHING"
    ).bind("tally-test", submissionId, `Tally test · ${title.trim()}`, new Date(submittedAt).toISOString()).run();
    return reply(204);
  } catch {
    return reply(503);
  }
}
