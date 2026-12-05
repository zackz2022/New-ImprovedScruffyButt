import { getOrReservePurchaseOrder, purchaseOrderConflictResponse } from "./purchase-orders.mjs";
import { readWebhookBody } from "./tally-intake.mjs";
import { notifyOwnerPurchaseOrderFailureSafely } from "./purchase-order-alerts.mjs";

const api = "https://api.resend.com";
const replyLocalPart = /^agreement-([a-f0-9]{32})$/;
const pdfLimit = 1_500_000;

export function emailAddress(value) {
  const address = typeof value === "string" ? value.trim().toLowerCase() : "";
  return /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z0-9]+$/.test(address) ? address : "";
}

export function replyDomain(env) {
  return emailAddress(env.RESEND_TEST_RECIPIENT).split("@")[1];
}

export function encodePdf(pdf) {
  const chunks = [];
  for (let offset = 0; offset < pdf.length; offset += 8192) {
    chunks.push(String.fromCharCode(...pdf.subarray(offset, offset + 8192)));
  }
  return btoa(chunks.join(""));
}

export async function resend(env, path, options = {}) {
  const response = await fetch(api + path, {
    ...options,
    headers: {
      ...options.headers,
      "User-Agent": "Scruffy-Custom-Orders/1.0",
      Authorization: "Bearer " + env.RESEND_API_KEY
    },
    redirect: "error",
    signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) throw new Error("Resend API request failed");
  return response.json();
}

export async function agreementEmailInfo(db, leadId, revision) {
  const mail = await db.prepare(`
    SELECT reply_to, resend_id FROM custom_order_agreement_email WHERE source = 'tally-live' AND source_id = ? AND revision = ?
  `).bind(leadId, revision).first();
  const latest = await db.prepare(`
    SELECT outcome FROM custom_order_agreement_replies
    WHERE source = 'tally-live' AND source_id = ?
    ORDER BY recorded_at DESC LIMIT 1
  `).bind(leadId).first();
  return { mail, outcome: latest?.outcome };
}

export async function sendAgreementEmail(request, env, leadId, headers) {
  const url = new URL(request.url);
  const respond = (message, status) => new Response(message, { status, headers });
  if (request.headers.get("Origin") !== url.origin) return respond("Request origin was rejected.", 403);
  if (request.headers.get("Content-Type")?.split(";")[0] !== "application/x-www-form-urlencoded") {
    return respond("Unsupported form format.", 415);
  }

  const bytes = await readWebhookBody(request, 1024);
  if (!bytes) return respond("Request is too long.", 413);
  const revision = Number(new URLSearchParams(new TextDecoder().decode(bytes)).get("revision"));
  const domain = replyDomain(env);
  const sender = env.RESEND_PROJECT_FROM?.trim();
  if (!env.RESEND_API_KEY || !sender || !domain) return respond("Agreement email setup is incomplete.", 503);

  const db = env.ORDERS;
  const lead = await db.prepare(`
    SELECT details.answers, leads.title, approval.revision
    FROM custom_order_leads AS leads
    JOIN custom_order_lead_details AS details USING (source, source_id)
    JOIN custom_order_lead_decisions AS approval USING (source, source_id)
    WHERE leads.source = 'tally-live' AND leads.source_id = ? AND approval.decision = 'approve'
      AND approval.revision = (SELECT MAX(revision) FROM custom_order_lead_decisions
        WHERE source = leads.source AND source_id = leads.source_id)
  `).bind(leadId).first();
  if (!lead || lead.revision !== revision) return respond("The approval changed. Open the inquiry again.", 409);

  const recipient = emailAddress(JSON.parse(lead.answers).find(([label]) => label.toLowerCase() === "your email address")?.[1]);
  if (!recipient) return respond("No customer email address is on file.", 422);
  const owner = await db.prepare(`
    SELECT pdf FROM custom_order_agreements WHERE source = 'tally-live' AND source_id = ? AND revision = ? AND party = 'owner'
  `).bind(leadId, revision).first();
  if (!owner) return respond("File the owner-signed agreement first.", 409);

  let reservedOrder;
  try {
    reservedOrder = await getOrReservePurchaseOrder(db, leadId);
  } catch (error) {
    const code=error?.code === "PO_NUMBER_IN_USE"?
      "PO_NUMBER_IN_USE":"PO_ASSIGNMENT_FAILED";
    const alert=await notifyOwnerPurchaseOrderFailureSafely(env,{
      sourceId:leadId,code,
      purchaseOrder:code==="PO_NUMBER_IN_USE"?error.purchaseOrder:null
    });
    // No mail, documents, or payment changes are performed after failure.
    // Preserve a visible failure even when the owner's alert email fails.
    if(!alert.notificationAccepted)
      return respond("Purchase order processing stopped. Owner notification unavailable; manual review required.",503);
    if(code==="PO_NUMBER_IN_USE")return purchaseOrderConflictResponse(error);
    return respond("Purchase order processing stopped. Owner notified to resolve assignment error.",503);
  }
  const order = {purchase_order: reservedOrder.purchaseOrder};
  const token = crypto.randomUUID().replaceAll("-", "");
  await db.prepare(`
    INSERT INTO custom_order_agreement_email (source, source_id, revision, token, recipient, reply_to, sender, created_at)
    SELECT source, source_id, revision, ?, ?, ?, ?, ? FROM custom_order_lead_decisions AS approval
    WHERE source = 'tally-live' AND source_id = ? AND revision = ? AND decision = 'approve'
      AND revision = (SELECT MAX(revision) FROM custom_order_lead_decisions WHERE source = approval.source AND source_id = approval.source_id)
      AND NOT EXISTS (SELECT 1 FROM custom_order_agreements AS returned WHERE returned.source = approval.source
        AND returned.source_id = approval.source_id AND returned.revision = approval.revision AND returned.party = 'customer')
    ON CONFLICT(source, source_id, revision) DO NOTHING
  `).bind(token, recipient, `agreement-${token}@${domain}`, sender, new Date().toISOString(), leadId, revision).run();

  const mail = await db.prepare(`
    SELECT mail.token, mail.recipient, mail.reply_to, mail.sender, mail.resend_id, mail.created_at
    FROM custom_order_agreement_email AS mail
    JOIN custom_order_lead_decisions AS approval USING (source, source_id, revision)
    WHERE mail.source = 'tally-live' AND mail.source_id = ? AND mail.revision = ?
      AND approval.decision = 'approve' AND mail.revision = (
        SELECT MAX(revision) FROM custom_order_lead_decisions
        WHERE source = mail.source AND source_id = mail.source_id
      )
      AND NOT EXISTS (SELECT 1 FROM custom_order_agreements AS returned
        WHERE returned.source = mail.source AND returned.source_id = mail.source_id
          AND returned.revision = mail.revision AND returned.party = 'customer')
  `).bind(leadId, revision).first();
  if (!mail) return respond("The agreement was returned or the approval changed.", 409);

  if (!mail.resend_id) {
    if (Date.now() - Date.parse(mail.created_at) >= 23 * 60 * 60 * 1000) {
      return respond("The send result needs manual review in Resend before trying again.", 409);
    }
    const content = encodePdf(new Uint8Array(owner.pdf));
    const po = order.purchase_order;
    const result = await resend(env, "/emails", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": `agreement/${po}/${revision}` },
      body: JSON.stringify({
        from: mail.sender, to: [mail.recipient], reply_to: [mail.reply_to],
        subject: `[PO ${po}] Customer agreement ready to sign`,
        text: `Purchase order ${po}\nAgreement revision ${revision}\n\nPlease sign the attached agreement and reply to this email with the signed PDF.\n\nScruffy Butt Digital Designs`,
        attachments: [{ filename: `${po}-agreement-v${revision}.pdf`, content }]
      })
    });
    if (typeof result.id !== "string" || !result.id) throw new Error("Missing Resend message ID");
    await db.prepare(`
      UPDATE custom_order_agreement_email SET resend_id = ? WHERE source = 'tally-live' AND source_id = ? AND revision = ?
    `).bind(result.id, leadId, revision).run();
  }
  return new Response(null, { status: 303, headers: { ...headers, Location: `/leads/${leadId}?agreement=emailed` } });
}

export async function getReturnedPdf(env, emailId, mail) {
  const path = "/emails/receiving/" + emailId;
  const email = await resend(env, path);
  const subjectOrder = typeof email.subject === "string" ? /\[PO ([^\]]+)\]/i.exec(email.subject)?.[1] : null;
  if (emailAddress(email.from) !== mail.recipient || email.authentication?.dmarc !== "pass" ||
      (subjectOrder && subjectOrder.toUpperCase() !== mail.purchase_order)) return null;
  const attachments = await resend(env, path + "/attachments");
  const candidates = attachments.data?.filter(file =>
    file.content_type?.split(";")[0].toLowerCase() === "application/pdf" && file.content_disposition !== "inline"
  );
  if (attachments.has_more || candidates?.length !== 1) return null;
  const [file] = candidates;
  if (!Number.isSafeInteger(file.size) || file.size < 5 || file.size > pdfLimit) return null;
  const download = new URL(file.download_url);
  if (download.protocol !== "https:" || download.username || download.password || download.port ||
      !/(^|\.)resend\.(app|com)$/.test(download.hostname)) return null;
  const response = await fetch(download, { redirect: "error", signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error("Resend attachment download failed");
  const pdf = await readWebhookBody(response, pdfLimit);
  return pdf && new TextDecoder().decode(pdf.slice(0, 5)) === "%PDF-" ? pdf : null;
}

export async function fileAgreementReply(env, data) {
  const domain = replyDomain(env);
  const addresses = [...new Set(data.to.map(emailAddress))];
  const tokens = addresses.flatMap(address => {
    const [name, host] = address.split("@");
    const token = host === domain ? replyLocalPart.exec(name)?.[1] : undefined;
    return token ? [token] : [];
  });
  if (tokens.length !== 1) return;

  const db = env.ORDERS;
  const mail = await db.prepare(`
    SELECT source_id, revision, recipient, purchase_order
    FROM custom_order_agreement_email JOIN custom_order_purchase_orders USING (source, source_id)
    WHERE token = ?
  `).bind(tokens[0]).first();
  if (!mail) return;
  if (await db.prepare("SELECT 1 FROM custom_order_agreement_replies WHERE email_id = ?").bind(data.email_id).first()) return;

  const current = await db.prepare(`
    SELECT revision, decision FROM custom_order_lead_decisions WHERE source = 'tally-live' AND source_id = ?
    ORDER BY revision DESC LIMIT 1
  `).bind(mail.source_id).first();
  const recordedAt = new Date().toISOString();
  const recordReply = outcome => db.prepare(`
    INSERT INTO custom_order_agreement_replies (email_id, source, source_id, revision, outcome, recorded_at)
    VALUES (?, 'tally-live', ?, ?, ?, ?) ON CONFLICT(email_id) DO NOTHING
  `).bind(data.email_id, mail.source_id, mail.revision, outcome, recordedAt);

  if (emailAddress(data.from) !== mail.recipient || current?.decision !== "approve" || current.revision !== mail.revision) {
    await recordReply("needs-review").run();
    return;
  }
  if (!env.RESEND_API_KEY) throw new Error("Resend API key is required");
  const pdf = await getReturnedPdf(env, data.email_id, mail);
  if (!pdf) {
    await recordReply("needs-review").run();
    return;
  }

  await db.batch([
    db.prepare(`
      INSERT INTO custom_order_agreements (source, source_id, revision, party, pdf, recorded_at)
      SELECT source, source_id, revision, 'customer', ?, ? FROM custom_order_lead_decisions AS approval
      WHERE source = 'tally-live' AND source_id = ? AND revision = ? AND decision = 'approve'
        AND revision = (SELECT MAX(revision) FROM custom_order_lead_decisions WHERE source = approval.source AND source_id = approval.source_id)
        AND EXISTS (SELECT 1 FROM custom_order_agreements AS owner WHERE owner.source = approval.source
          AND owner.source_id = approval.source_id AND owner.revision = approval.revision AND owner.party = 'owner')
        AND NOT EXISTS (SELECT 1 FROM custom_order_agreement_replies WHERE email_id = ?)
      ON CONFLICT(source, source_id, revision, party) DO NOTHING
    `).bind(pdf.buffer, recordedAt, mail.source_id, mail.revision, data.email_id),
    db.prepare(`
      INSERT INTO custom_order_agreement_replies (email_id, source, source_id, revision, outcome, recorded_at)
      VALUES (?, 'tally-live', ?, ?, CASE WHEN changes() = 1 THEN 'filed' ELSE 'needs-review' END, ?)
      ON CONFLICT(email_id) DO NOTHING
    `).bind(data.email_id, mail.source_id, mail.revision, recordedAt)
  ]);
}
