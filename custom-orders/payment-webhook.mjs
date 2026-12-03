import { invoiceIdPattern } from "./paypal-invoice.mjs";
import { readWebhookBody } from "./tally-intake.mjs";

export async function registerInvoice(db, sourceId, revision, phase, invoiceId, amount, total) {
  await db.prepare(`
    INSERT INTO custom_order_pending_invoices (source_id, revision, phase, invoice_id, amount_cents, total_cents)
    SELECT source_id, revision, ?, ?, ?, ? FROM custom_order_project_closeout AS project
    WHERE source = 'tally-live' AND source_id = ? AND revision = ? AND agreement_verified_at IS NOT NULL
      AND completed_at IS NULL AND revision = (SELECT MAX(revision) FROM custom_order_lead_decisions
        WHERE source = project.source AND source_id = project.source_id)
      AND ((? = 'upfront' AND upfront_payment_refs IS NULL) OR (? = 'final' AND work_summary IS NOT NULL AND settled_at IS NULL))
      AND NOT EXISTS (SELECT 1 FROM custom_order_project_closeout WHERE upfront_invoice_id = ? OR final_invoice_id = ?)
    ON CONFLICT DO NOTHING
  `).bind(phase, invoiceId, amount, total, sourceId, revision, phase, phase, invoiceId, invoiceId).run();
  const pending = await db.prepare(`
    SELECT pending.*, orders.purchase_order FROM custom_order_pending_invoices AS pending
    JOIN custom_order_purchase_orders AS orders ON orders.source = 'tally-live' AND orders.source_id = pending.source_id
    WHERE pending.source_id = ? AND pending.revision = ? AND pending.phase = ?
  `).bind(sourceId, revision, phase).first();
  return pending?.invoice_id === invoiceId && pending.amount_cents === amount && pending.total_cents === total ? pending : null;
}

export function reverifyUpfrontInvoice(env, project) {
  return env.SERVICE_INVOICES.verifyInvoice({
    id: project.upfront_invoice_id, amount: project.upfront_cents, purchaseOrder: project.purchase_order
  });
}

export async function settleRegisteredInvoice(env, pending, lookupResult) {
  const payment = lookupResult === undefined ? await env.SERVICE_INVOICES.verifyInvoice({
    id: pending.invoice_id, amount: pending.amount_cents, purchaseOrder: pending.purchase_order
  }) : lookupResult;
  if (!payment) return false;
  const upfront = pending.phase === "upfront";
  if (!upfront) {
    const saved = await env.ORDERS.prepare(`
      SELECT upfront_invoice_id, upfront_cents FROM custom_order_project_closeout
      WHERE source = 'tally-live' AND source_id = ? AND revision = ?
        AND upfront_payment_refs IS NOT NULL AND settled_at IS NULL
    `).bind(pending.source_id, pending.revision).first();
    if (!saved || !await reverifyUpfrontInvoice(env, { ...saved, purchase_order: pending.purchase_order })) return false;
  }
  const refs = JSON.stringify(payment.transactionIds);
  const set = upfront ? "upfront_invoice_id = ?, upfront_cents = ?, upfront_payment_refs = ?" :
    "final_invoice_id = ?, final_balance_cents = ?, final_payment_refs = ?, final_total_cents = ?, settled_at = ?";
  const guard = upfront ? "upfront_payment_refs IS NULL" : "settled_at IS NULL AND work_summary IS NOT NULL";
  const values = [pending.invoice_id, pending.amount_cents, refs];
  if (!upfront) values.push(pending.total_cents, new Date().toISOString());
  const result = await env.ORDERS.prepare(`
    UPDATE custom_order_project_closeout AS project SET ${set}
    WHERE source = 'tally-live' AND source_id = ? AND revision = ? AND completed_at IS NULL
      AND revision = (SELECT MAX(revision) FROM custom_order_lead_decisions
        WHERE source = project.source AND source_id = project.source_id)
      AND ${guard}
  `).bind(...values, pending.source_id, pending.revision).run();
  return result.meta.changes === 1;
}

export async function handlePayPalEvent(request, env) {
  const respond = status => new Response(null, { status, headers: {
    "Cache-Control": "no-store", ...(status === 405 ? { Allow: "POST" } : {})
  } });
  if (request.method !== "POST") return respond(405);
  if (!env.SERVICE_INVOICES || !env.ORDERS) return respond(503);
  if (!request.headers.get("Content-Type")?.toLowerCase().startsWith("application/json")) return respond(415);
  const signature = Object.fromEntries(["auth_algo", "cert_url", "transmission_id", "transmission_sig", "transmission_time"]
    .map(name => [name, request.headers.get("PayPal-" + name.replaceAll("_", "-"))]));
  if (Object.values(signature).some(value => !value || value.length > 2048)) return respond(401);
  let certificate;
  try { certificate = new URL(signature.cert_url); } catch { return respond(401); }
  if (certificate.protocol !== "https:" || !certificate.hostname.endsWith(".paypal.com") ||
      certificate.port || certificate.username || certificate.password) return respond(401);
  const bytes = await readWebhookBody(request, 128 * 1024);
  if (!bytes) return respond(413);
  let event;
  try { event = JSON.parse(new TextDecoder().decode(bytes)); } catch { return respond(400); }
  if (event?.event_type !== "INVOICING.INVOICE.PAID") return respond(200);
  const id = [event.resource?.id, event.resource?.invoice?.id].find(value => invoiceIdPattern.test(value ?? ""));
  if (!id) return respond(400);

  try {
    if (!await env.SERVICE_INVOICES.verifyWebhook(event, signature)) return respond(401);
    const pending = await env.ORDERS.prepare(`
      SELECT pending.*, orders.purchase_order FROM custom_order_pending_invoices AS pending
      JOIN custom_order_purchase_orders AS orders ON orders.source = 'tally-live' AND orders.source_id = pending.source_id
      JOIN custom_order_project_closeout AS project ON project.source = 'tally-live' AND project.source_id = pending.source_id
        AND project.revision = pending.revision
      WHERE invoice_id = ? AND project.completed_at IS NULL
        AND pending.revision = (SELECT MAX(revision) FROM custom_order_lead_decisions
          WHERE source = project.source AND source_id = project.source_id)
        AND ((pending.phase = 'upfront' AND project.upfront_payment_refs IS NULL) OR
          (pending.phase = 'final' AND project.settled_at IS NULL))
    `).bind(id).first();
    if (pending) await settleRegisteredInvoice(env, pending);
  } catch {
    return respond(503);
  }
  return respond(200);
}
