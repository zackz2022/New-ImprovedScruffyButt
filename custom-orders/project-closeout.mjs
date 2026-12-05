import { invoiceIdPattern, usdCents } from "./paypal-invoice.mjs";
import { buildOwnerInvoicePdf } from "./invoice-pdf.mjs";
import { reservePurchaseOrder } from "./purchase-orders.mjs";
import { readWebhookBody } from "./request-body.mjs";
import { registerInvoice, reverifyUpfrontInvoice, settleRegisteredInvoice } from "./payment-webhook.mjs";
import { sendCompletionNotice, sendRightsRequest } from "./project-email.mjs";

const pdfLimit = 1_500_000;
const format = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const money = cents => format.format(cents / 100);
const timestamp = () => new Date().toISOString();

async function loadProject(db, id) {
  return db.prepare(`
    SELECT lead.title, details.answers, approval.revision, orders.purchase_order,
           project.agreement_verified_at, project.upfront_invoice_id, project.upfront_cents, project.upfront_payment_refs,
           project.started_at, project.work_summary, project.final_total_cents, project.final_invoice_id,
           project.final_balance_cents, project.final_payment_refs, project.settled_at, project.rights_status,
           project.delivery_summary, project.receipt_confirmed_at, project.completed_at, project.completion_record,
           upfront.invoice_id AS pending_upfront, final.invoice_id AS pending_final,
           rights.created_at AS rights_email_started_at, rights.resend_id AS rights_email_id, completion.resend_id AS completion_email_id,
           EXISTS (SELECT 1 FROM custom_order_rights_replies AS reply WHERE reply.source_id = lead.source_id
             AND reply.revision = approval.revision AND reply.outcome = 'needs-review') AS rights_reply_needs_review,
           project.rights_pdf IS NOT NULL AS has_rights_pdf, customer.recorded_at AS agreement_filed_at
    FROM custom_order_leads AS lead
    JOIN custom_order_lead_details AS details USING (source, source_id)
    JOIN custom_order_lead_decisions AS approval USING (source, source_id)
    LEFT JOIN custom_order_purchase_orders AS orders USING (source, source_id)
    LEFT JOIN custom_order_project_closeout AS project ON project.source = approval.source AND
      project.source_id = approval.source_id AND project.revision = approval.revision
    LEFT JOIN custom_order_agreements AS customer ON customer.source = approval.source AND
      customer.source_id = approval.source_id AND customer.revision = approval.revision AND customer.party = 'customer'
    LEFT JOIN custom_order_pending_invoices AS upfront ON upfront.source_id = lead.source_id AND
      upfront.revision = approval.revision AND upfront.phase = 'upfront'
    LEFT JOIN custom_order_pending_invoices AS final ON final.source_id = lead.source_id AND
      final.revision = approval.revision AND final.phase = 'final'
    LEFT JOIN custom_order_rights_email AS rights ON rights.source_id = lead.source_id AND rights.revision = approval.revision
    LEFT JOIN custom_order_completion_mail AS completion ON completion.source_id = lead.source_id AND completion.revision = approval.revision
    WHERE lead.source = 'tally-live' AND lead.source_id = ? AND approval.decision = 'approve'
      AND (project.completed_at IS NOT NULL OR approval.revision = (
        SELECT MAX(revision) FROM custom_order_lead_decisions WHERE source = lead.source AND source_id = lead.source_id
      ))
    ORDER BY (project.completed_at IS NOT NULL) DESC, approval.revision DESC LIMIT 1
  `).bind(id).first();
}

function sandboxOrder(project, env) {
  const customer = JSON.parse(project.answers).find(([label]) => label.toLowerCase() === "your email address")?.[1];
  return Boolean(env.OWNER_EMAIL && customer?.trim().toLowerCase() === env.OWNER_EMAIL.trim().toLowerCase());
}

function renderProject(id, project, env, escape) {
  const path = `/leads/${id}/project`;
  const field = (name, label, pattern = "") =>
    `<p><label>${label} <input name="${name}" required${pattern ? ` pattern="${pattern}"` : ""}></label></p>`;
  const note = (name, label) => `<p><label>${label}<br><textarea name="${name}" required maxlength="3000"></textarea></label></p>`;
  const form = (action, label, inputs = "", files = false) => `<form method="post" action="${path}"${files ? ' enctype="multipart/form-data"' : ""}>
    <input type="hidden" name="revision" value="${project.revision}"><input type="hidden" name="action" value="${action}">
    ${inputs}<p><button type="submit">${label}</button></p></form>`;
  let next = "";
  if (!sandboxOrder(project, env)) {
    next = "<p>PayPal verification is in sandbox. Use a fictional inquiry with the owner’s email address for workflow testing.</p>";
  } else if (project.completed_at) {
    next = `<p><strong>Complete</strong></p><p>Customer Projects / ${escape(project.purchase_order)} / Completed</p>
      <p><a href="${path}/completion.txt">Download completion record</a></p>
      ${project.completion_email_id ? "<p>Completion email sent through Resend.</p>" :
        `<p>Completion email has not been confirmed by Resend.</p>${form("send-completion", "Retry completion email")}`}`;
  } else if (!project.agreement_filed_at) {
    next = "<p>File the customer’s signed agreement before continuing.</p>";
  } else if (!project.agreement_verified_at) {
    next = `<p>Open the filed agreement and check all required signatures.</p>${form("verify-agreement", "Confirm agreement signatures")}`;
  } else if (!project.upfront_payment_refs) {
    next = `<h2>Upfront payment</h2><p>Use an existing sandbox PayPal invoice. Set its Reference to this PO and enter the agreed amount including the deposit and prepaid labor.</p>
      ${project.pending_upfront ? `<p>Waiting for PayPal payment on ${escape(project.pending_upfront)}.</p>` : ""}
      ${form("verify-upfront", "Register or verify upfront invoice", field("invoice", "PayPal invoice ID") + field("amount", "Agreed upfront amount in USD"))}`;
  } else if (!project.started_at) {
    next = form("start", "Start design");
  } else if (!project.work_summary) {
    next = form("finish", "Finish project", note("summary", "Work completed"));
  } else if (!project.settled_at) {
    next = `<h2>Final invoice</h2><p>Upfront credit ${money(project.upfront_cents)}. Enter the approved job total, including labor and extras. Use a sandbox invoice for the remaining balance and set its Reference to this PO. Leave the invoice ID blank when the balance is zero.</p>
      ${project.pending_final ? `<p>Waiting for PayPal payment on ${escape(project.pending_final)}.</p>` : ""}
      ${form("verify-final", "Register or verify final invoice", field("amount", "Approved job total in USD") +
        '<p><label>Final PayPal invoice ID <input name="invoice"></label></p>')}`;
  } else if (!project.rights_status) {
    const upload = label => `<p><label>${label} <input type="file" name="pdf" accept="application/pdf,.pdf" required></label></p>`;
    next = `<h2>Copyright assignment</h2>
      ${project.has_rights_pdf ? `<p><a href="${path}/rights.pdf">Download filed assignment</a></p>${form("verify-rights", "Confirm copyright signatures")}` :
        (project.rights_email_id ? "<p>Copyright request sent. A matching reply with a PDF will be filed here.</p>" :
          project.rights_email_started_at ? form("send-rights", "Retry copyright email") :
            form("send-rights", "Send copyright form to the test inbox", upload("Approved assignment PDF"), true)) +
        form("file-rights", "File copyright PDF", upload("Signed assignment PDF"), true)}
      ${project.rights_reply_needs_review ? "<p>A copyright reply needs review in Resend.</p>" : ""}
      ${form("skip-rights", "No copyright transfer required")}`;
  } else if (!project.delivery_summary) {
    next = form("deliver", "Record delivery", note("summary", "Files delivered, method, and usage instructions"));
  } else if (!project.receipt_confirmed_at) {
    next = `<p>Record confirmation after the customer has acknowledged receiving the files.</p>${form("confirm-receipt", "Confirm customer receipt")}`;
  } else {
    next = form("complete", "Complete", '<p><label>Follow-up notes (optional)<br><textarea name="summary" maxlength="3000"></textarea></label></p>');
  }
  // Read-only account summary from the same private PO/revision that owns
  // the verified signed agreement and registered sandbox PayPal invoices.
  // Never treat user-entered invoice IDs as payments.
  const upfrontCleared = Boolean(project.upfront_payment_refs && project.upfront_invoice_id);
  const finalCleared = Boolean(project.settled_at);
  const approvedTotal = Number.isSafeInteger(project.final_total_cents) ? project.final_total_cents : null;
  const upfrontCredit = upfrontCleared ? Number(project.upfront_cents || 0) : 0;
  const remaining = approvedTotal === null ? null : Math.max(0, approvedTotal - upfrontCredit -
    (finalCleared ? Number(project.final_balance_cents || 0) : 0));
  const paymentStatus = finalCleared ? "Paid" : !upfrontCleared ? "Unpaid" :
    project.work_summary ? "Final Payment Pending" : "Balance Due";
  const summaryRows = [
    `<p>Purchase order: <strong>${escape(project.purchase_order || "Pending")}</strong></p>`,
    `<p>Signed agreement: ${project.agreement_verified_at ? "Verified" : project.agreement_filed_at ? "Filed, awaiting signature review" : "Pending"}</p>`,
    env.SIGNATURE_RECORDS_READY === "true" ? `<p><a href="${path}/signed-agreement.pdf">Download electronically signed PDF (if filed)</a></p>` : "",
    `<p>Payment status: <strong>${paymentStatus}</strong></p>`,
    `<p>Cleared upfront credit: ${money(upfrontCredit)}</p>`,
    `<p>Approved final total: ${approvedTotal === null ? "Pending final approval" : money(approvedTotal)}</p>`,
    `<p>Remaining balance: ${remaining === null ? "To be determined" : money(remaining)}</p>`,
    upfrontCleared ? `<p>Upfront PayPal invoice: ${escape(project.upfront_invoice_id)}</p>` : "",
    finalCleared && project.final_invoice_id ? `<p>Final PayPal invoice: ${escape(project.final_invoice_id)}</p>` : "",
    finalCleared ? `<p>Final settlement recorded: ${escape(project.settled_at)}</p>` : "",
    finalCleared ? `<p><a href="${path}/invoice-summary.pdf">Download verified sandbox invoice summary (PDF)</a></p>` : "",
  ];
  const accountSummary = `<section aria-labelledby="po-payment-summary"><h2 id="po-payment-summary">Agreement and PayPal invoice summary</h2>
    ${summaryRows.join("")}
    <p>PayPal sandbox records only. Customer payment dates and transaction confirmation IDs must be
    taken from the verified PayPal record; a settlement timestamp is not a payment timestamp.</p>
  </section>`;
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Project closeout | Custom Orders</title><main><p><a href="/leads/${id}">Back to inquiry</a></p>
    <h1>${escape(project.title)}</h1><p>${project.purchase_order ? `PO ${escape(project.purchase_order)}` : "A PO is reserved when the agreement is verified."}</p>
    <p>PayPal sandbox workflow</p>${accountSummary}${next}</main></html>`;
}

export async function projectCloseout(request, env, id, file, headers, escape) {
  const db = env.ORDERS;
  const url = new URL(request.url);
  const path = `/leads/${id}/project`;
  const respond = (body, status, extra = {}) => new Response(request.method === "HEAD" ? null : body, { status, headers: { ...headers, ...extra } });
  const project = await loadProject(db, id);
  if (!project) return respond("Approved inquiry not found.", 404);

  if (request.method === "GET" || request.method === "HEAD") {
    if (file === "completion.txt") {
      if (!project.completed_at) return respond("Completion record not found.", 404);
      return respond(project.completion_record, 200, { "Content-Type": "text/plain; charset=utf-8",
        "Content-Disposition": `attachment; filename="${project.purchase_order}-completion-record.txt"` });
    }
    if (file === "invoice-summary.pdf") {
      if (!project.settled_at || !Number.isSafeInteger(project.final_total_cents) ||
          !project.upfront_payment_refs || !project.upfront_invoice_id) {
        return respond("Final approved invoice is not settled.", 409);
      }
      if (!env.SERVICE_INVOICES) return respond("PayPal sandbox verifier unavailable.", 503);
      const invoices = [[project.upfront_invoice_id, project.upfront_cents]];
      if (project.final_invoice_id) invoices.push([project.final_invoice_id, project.final_balance_cents]);
      const verified = await Promise.all(invoices.map(([invoiceId, amount]) =>
        env.SERVICE_INVOICES.verifyInvoice({
          id: invoiceId, amount, purchaseOrder: project.purchase_order
        })));
      if (verified.some(value => !value)) return respond("PayPal payment requires reconciliation.", 409);
      const pdf = buildOwnerInvoicePdf({
        purchaseOrder: project.purchase_order,
        revision: project.revision,
        generatedAt: timestamp(),
        agreementVerifiedAt: project.agreement_verified_at,
        totalCents: project.final_total_cents,
        verifiedUpfrontCents: project.upfront_cents,
        verifiedFinalCents: project.final_invoice_id ? project.final_balance_cents : 0,
        upfrontInvoiceId: project.upfront_invoice_id,
        finalInvoiceId: project.final_invoice_id,
        status: "Paid",
        finalPaymentPending: false
      });
      return respond(pdf, 200, {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${project.purchase_order}-invoice-summary.pdf"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store"
      });
    }
    if (file === "signed-agreement.pdf") {
      // Access is protected by the owner-only workspace before routing here.
      // The staged signature migration must be applied before this route works.
      const record = await db.prepare(`
        SELECT s.signed_pdf, s.pdf_sha256, s.agreement_sha256
        FROM custom_order_signature_records AS s
        JOIN custom_order_purchase_orders AS p
          ON p.source=s.source AND p.source_id=s.source_id
        WHERE s.source='tally-live' AND s.source_id=? AND s.revision=?
          AND p.purchase_order=? AND s.signed_pdf IS NOT NULL
      `).bind(id, project.revision, project.purchase_order).first();
      if (!record?.signed_pdf) return respond("Signed agreement PDF not available.", 404);
      const bytes = new Uint8Array(record.signed_pdf);
      const actual = await crypto.subtle.digest("SHA-256", bytes);
      const hex = Array.from(new Uint8Array(actual), value => value.toString(16).padStart(2, "0")).join("");
      if (hex !== record.pdf_sha256) return respond("Signed agreement integrity check failed.", 409);
      return respond(bytes, 200, {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${project.purchase_order}-signed-agreement-v${project.revision}.pdf"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store"
      });
    }
    if (file === "rights.pdf") {
      if (!project.has_rights_pdf) return respond("Copyright assignment not found.", 404);
      const row = await db.prepare(`
        SELECT rights_pdf FROM custom_order_project_closeout WHERE source = 'tally-live' AND source_id = ? AND revision = ?
      `).bind(id, project.revision).first();
      if (!row?.rights_pdf) return respond("Copyright assignment not found.", 404);
      return respond(new Uint8Array(row.rights_pdf), 200, { "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${project.purchase_order}-copyright-assignment.pdf"` });
    }
    return respond(renderProject(id, project, env, escape), 200, { "Content-Type": "text/html; charset=utf-8" });
  }
  if (request.method !== "POST" || file) return respond("Method not allowed.", 405);
  if (request.headers.get("Origin") !== url.origin) return respond("Request origin was rejected.", 403);
  if (!sandboxOrder(project, env)) return respond("Sandbox testing requires a fictional inquiry using the owner email.", 409);

  const contentType = request.headers.get("Content-Type") ?? "";
  if (!/^(?:application\/x-www-form-urlencoded(?:;|$)|multipart\/form-data;)/i.test(contentType)) return respond("Invalid form format.", 415);
  const raw = await readWebhookBody(request, pdfLimit + 32_768);
  if (!raw) return respond("The upload is too large.", 413);
  const fields = await new Response(raw, { headers: { "Content-Type": contentType } }).formData().catch(() => null);
  if (fields?.get("revision") !== String(project.revision)) return respond("The approval changed. Open the project again.", 409);
  const action = fields.get("action");
  const input = name => typeof fields.get(name) === "string" ? fields.get(name).trim() : "";
  const revision = project.revision;
  const redirect = () => respond(null, 303, { Location: path });
  const validPdf = async pdf => pdf instanceof Blob && pdf.size >= 5 && pdf.size <= pdfLimit &&
    await pdf.slice(0, 5).text() === "%PDF-";

  if (action === "verify-agreement") {
    if (!project.agreement_filed_at) return respond("File the signed agreement before verification.", 409);
    await db.batch([
      reservePurchaseOrder(db, id),
      db.prepare(`
        INSERT INTO custom_order_project_closeout (source, source_id, revision, agreement_verified_at)
        SELECT source, source_id, revision, ? FROM custom_order_lead_decisions AS approval
        WHERE source = 'tally-live' AND source_id = ? AND revision = ? AND decision = 'approve'
          AND revision = (SELECT MAX(revision) FROM custom_order_lead_decisions WHERE source = approval.source AND source_id = approval.source_id)
        ON CONFLICT(source, source_id, revision) DO NOTHING
      `).bind(timestamp(), id, revision)
    ]);
    return redirect();
  }

  if (!project.agreement_verified_at) return respond("Confirm the agreement first.", 409);
  if (action === "send-completion" && project.completed_at) {
    await sendCompletionNotice(env, id, revision);
    return redirect();
  }
  if (action === "complete" && project.completed_at) return redirect();
  if (project.completed_at) return respond("The purchase order is already Complete.", 409);

  const update = async (set, condition, ...params) => {
    const result = await db.prepare(`
      UPDATE custom_order_project_closeout AS project SET ${set}
      WHERE (${condition}) AND source = 'tally-live' AND source_id = ? AND revision = ? AND completed_at IS NULL
        AND revision = (SELECT MAX(revision) FROM custom_order_lead_decisions WHERE source = project.source AND source_id = project.source_id)
    `).bind(...params, id, revision).run();
    return result.meta.changes === 1 ? redirect() : respond("This step is unavailable or already recorded. Open the project again.", 409);
  };
  if (action === "verify-upfront" || action === "verify-final") {
    const final = action === "verify-final";
    if (final ? !project.work_summary || project.settled_at : project.upfront_payment_refs) return respond("This invoice step is unavailable.", 409);
    const total = usdCents(input("amount"));
    const credit = final ? project.upfront_cents : 0;
    if (total === null || total <= 0 || total < credit) return respond("Check the total and resolve any overpayment first.", 422);
    const due = total - credit;
    const invoiceId = input("invoice").toUpperCase();
    if (due) {
      if (!invoiceIdPattern.test(invoiceId) || invoiceId === project.upfront_invoice_id) return respond("Enter the correct PayPal invoice ID.", 422);
      if (!env.SERVICE_INVOICES) return respond("The PayPal sandbox verifier is unavailable.", 503);
      const invoice = await env.SERVICE_INVOICES.inspectInvoice({ id: invoiceId, amount: due, purchaseOrder: project.purchase_order });
      if (!invoice) return respond("PayPal did not find an invoice with this PO reference and USD amount.", 409);
      const pending = await registerInvoice(db, id, revision, final ? "final" : "upfront", invoiceId, due, total);
      if (!pending) return respond("A different invoice or amount is registered for this step. Review the project record.", 409);
      await settleRegisteredInvoice(env, pending, invoice.payment);
      return redirect();
    }
    if (invoiceId) {
      return respond("A zero balance does not need a final invoice ID.", 422);
    }
    if (!env.SERVICE_INVOICES) return respond("The PayPal sandbox verifier is unavailable.", 503);
    if (!await reverifyUpfrontInvoice(env, project)) {
      return respond("The upfront invoice is no longer fully paid. Review PayPal before settling the project.", 409);
    }
    return update("final_total_cents = ?, final_balance_cents = 0, final_payment_refs = '[]', settled_at = ?",
      "work_summary IS NOT NULL AND settled_at IS NULL AND NOT EXISTS (SELECT 1 FROM custom_order_pending_invoices AS pending " +
      "WHERE pending.source_id = project.source_id AND pending.revision = project.revision AND pending.phase = 'final')", total, timestamp());
  }

  const note = input("summary");
  if (note.length > 3000 || (["finish", "deliver"].includes(action) && !note)) return respond("Enter the required details within 3,000 characters.", 422);

  switch (action) {
    case "start":
      return update("started_at = ?", "upfront_payment_refs IS NOT NULL AND started_at IS NULL", timestamp());
    case "finish":
      return update("work_summary = ?", "started_at IS NOT NULL AND work_summary IS NULL", note);
    case "send-rights": {
      if (!project.settled_at || project.rights_status || project.has_rights_pdf) {
        return respond("Copyright email is unavailable for this step.", 409);
      }
      const pdf = fields.get("pdf");
      if ((!project.rights_email_started_at || pdf) && !await validPdf(pdf)) return respond("Upload an approved PDF up to 1.5 MB.", 422);
      await sendRightsRequest(env, id, project, pdf);
      return redirect();
    }
    case "file-rights": {
      const pdf = fields.get("pdf");
      if (!await validPdf(pdf)) {
        return respond("Upload a PDF up to 1.5 MB.", 422);
      }
      return update("rights_pdf = ?", "settled_at IS NOT NULL AND rights_status IS NULL AND rights_pdf IS NULL", await pdf.arrayBuffer());
    }
    case "verify-rights":
      return update("rights_status = 'verified'", "settled_at IS NOT NULL AND rights_status IS NULL AND rights_pdf IS NOT NULL");
    case "skip-rights":
      return update("rights_status = 'not-required'", "settled_at IS NOT NULL AND rights_status IS NULL AND rights_pdf IS NULL");
    case "deliver":
      return update("delivery_summary = ?", "settled_at IS NOT NULL AND rights_status IS NOT NULL AND delivery_summary IS NULL", note);
    case "confirm-receipt":
      return update("receipt_confirmed_at = ?", "delivery_summary IS NOT NULL AND receipt_confirmed_at IS NULL", timestamp());
    case "complete": {
      if (!project.settled_at || !project.rights_status || !project.delivery_summary || !project.receipt_confirmed_at) {
        return respond("Settle the invoice and verify rights and delivery before completing the file.", 409);
      }
      if (!env.SERVICE_INVOICES) return respond("The PayPal sandbox verifier is unavailable.", 503);
      const invoices = [[project.upfront_invoice_id, project.upfront_cents]];
      if (project.final_invoice_id) invoices.push([project.final_invoice_id, project.final_balance_cents]);
      const confirmed = await Promise.all(invoices.map(([id, amount]) =>
        env.SERVICE_INVOICES.verifyInvoice({ id, amount, purchaseOrder: project.purchase_order })));
      if (confirmed.some(result => !result)) return respond("An invoice is no longer fully paid. Review PayPal before completing the order.", 409);
      const completed = timestamp();
      const record = [
        `Purchase order: ${project.purchase_order}`, "Payment environment: PayPal sandbox",
        `Completed: ${completed}`, `Agreement revision: ${revision}`, `Agreement verified: ${project.agreement_verified_at}`,
        `Invoice total: ${money(project.final_total_cents)}`, `Cleared upfront credit: ${money(project.upfront_cents)}`,
        `Upfront invoice: ${project.upfront_invoice_id}`, `Upfront transaction IDs: ${JSON.parse(project.upfront_payment_refs).join(", ")}`,
        `Final invoice: ${project.final_invoice_id ?? "Covered by cleared upfront credit"}`,
        `Final transaction IDs: ${JSON.parse(project.final_payment_refs).join(", ") || "None"}`,
        `Final payment: ${money(project.final_balance_cents)}`, "Remaining balance: $0.00",
        `Copyright: ${project.rights_status === "verified" ? project.purchase_order + "-copyright-assignment.pdf" : "Not required"}`,
        `Receipt confirmed: ${project.receipt_confirmed_at}`, "", "Work completed", project.work_summary,
        "", "Files and delivery", project.delivery_summary, "", "Follow-up notes", note
      ].join("\n");
      const done = await update("completed_at = ?, completion_record = ?",
        "settled_at IS NOT NULL AND rights_status IS NOT NULL AND delivery_summary IS NOT NULL AND receipt_confirmed_at IS NOT NULL", completed, record);
      if (done.status === 303) await sendCompletionNotice(env, id, revision).catch(() => {});
      return done;
    }
    default:
      return respond("Invalid project action.", 400);
  }
}
