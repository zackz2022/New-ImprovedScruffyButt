const template = "https://scruffybuttdigitaldesigns.com/Customer%20Agreement%20section1-3.pdf";
const maxPdfBytes = 1_500_000;

export async function agreementFiles(db, id, revision) {
  const { results } = await db.prepare(`
    SELECT party, recorded_at FROM custom_order_agreements
    WHERE source = 'tally-live' AND source_id = ? AND revision = ?
  `).bind(id, revision).all();
  return Object.fromEntries(results.map(row => [row.party, row.recorded_at]));
}

export function agreementStatus(files) {
  if (files?.customer) return "Customer-signed agreement filed";
  if (files?.owner) return "Owner-signed agreement filed";
  return "Ready for owner signature";
}

export function renderAgreement(path, lead, files, escape, email) {
  const partyForm = (party, label) => `<form method="post" action="${path}/agreement/${party}" enctype="multipart/form-data">
    <input type="hidden" name="revision" value="${lead.revision}">
    <label>${label} <input type="file" name="agreement" accept="application/pdf,.pdf" required></label>
    <p><button type="submit">File signed PDF</button></p></form>`;
  const download = (party, label) => `<p><a href="${path}/agreement/${party}">${label}</a></p>`;
  const customer = lead.answers ? JSON.parse(lead.answers).find(([label]) => label.toLowerCase() === "your email address")?.[1] : "";
  const recipient = /^[\w.!#$%&'*+=^_`{|}~-]+@[a-z0-9.-]+\.[a-z0-9]+$/i.test(customer ?? "") ? customer : "";
  const subject = (lead.purchase_order ? `[PO ${lead.purchase_order}] ` : "") + "Your Scruffy Butt Digital Designs agreement";
  const message = "Attached is your project agreement. Please review the terms, complete the applicable fields and initials, and sign where indicated. Reply to this email with the signed PDF attached. Thank you!";
  const mailto = recipient ? `mailto:${encodeURIComponent(recipient).replace("%40","@")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(message)}` : "";
  return `<section><h2>Customer agreement</h2>
    <p><a href="${template}">Download the approved Sections 1–3 PDF</a>. Finalize Section 4 privately for this project and include it in the agreement packet before sending.</p>
    ${files.owner ? download("owner", "Download owner-signed PDF") : partyForm("owner", "Upload the owner-signed agreement packet (PDF)")}
    ${files.owner && !files.customer ? `<h3>Send the agreement</h3>
      ${email?.mail?.resend_id ? "<p>Agreement sent through Resend. Replies to that email go to this purchase order.</p>" :
        email?.enabled && recipient ? `<form method="post" action="${path}/agreement/email">
        <input type="hidden" name="revision" value="${lead.revision}">
        <p><button type="submit">Send owner-signed agreement via Resend</button></p></form>` : ""}
      <p>Send the owner-signed PDF from your business email account and ask the client to reply with their signed copy.</p>
      ${mailto ? `<p><a href="${escape(mailto)}">Open agreement email draft</a> and attach the owner-signed PDF.</p>` : ""}
      ${partyForm("customer", "Upload the PDF returned by the customer")}` : ""}
    ${email?.outcome === "needs-review" ? "<p>A Resend reply needs manual review. Check the reply in Resend and verify the sender, revision, and PDF.</p>" : ""}
    ${files.customer ? `${download("customer", "Download customer-signed PDF")}<p>Verify all required signatures before advancing the project.</p>` : ""}
    <p>Maximum PDF size is 1.5 MB per upload.</p></section>`;
}

async function latestApproval(db, id) {
  return db.prepare(`
    SELECT revision, decision FROM custom_order_lead_decisions
    WHERE source = 'tally-live' AND source_id = ? ORDER BY revision DESC LIMIT 1
  `).bind(id).first();
}

export async function handleAgreement(request, db, id, party, headers) {
  const url = new URL(request.url);
  const path = `/leads/${id}`;
  const respond = (message, status) => new Response(message, { status, headers });
  const approval = await latestApproval(db, id);
  if (approval?.decision !== "approve") return respond("No current agreement for this inquiry.", 404);

  if (request.method === "GET" || request.method === "HEAD") {
    const row = await db.prepare(`
      SELECT pdf, purchase_order FROM custom_order_agreements LEFT JOIN custom_order_purchase_orders USING (source, source_id)
      WHERE source = 'tally-live' AND source_id = ? AND revision = ? AND party = ?
    `).bind(id, approval.revision, party).first();
    if (!row) return respond("Signed PDF not found.", 404);
    const filename = row.purchase_order ? `${row.purchase_order}-${party}-signed-agreement.pdf` : `${party}-signed-agreement.pdf`;
    return new Response(request.method === "HEAD" ? null : new Uint8Array(row.pdf), {
      headers: { ...headers, "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${filename}"` }
    });
  }

  if (request.headers.get("Origin") !== url.origin) return respond("Request origin was rejected.", 403);
  if (!request.headers.get("Content-Type")?.startsWith("multipart/form-data;")) return respond("Select a PDF file to upload.", 415);
  if (Number(request.headers.get("Content-Length")) > maxPdfBytes + 16_384) return respond("The agreement exceeds 1.5 MB.", 413);

  const data = await request.formData().catch(() => null);
  const file = data?.get("agreement");
  if (data?.get("revision") !== String(approval.revision)) return respond("The approval changed. Open the inquiry again.", 409);
  if (!(file instanceof Blob) || file.size > maxPdfBytes || file.size < 5 ||
      await file.slice(0, 5).text() !== "%PDF-") return respond("Upload a PDF file up to 1.5 MB.", 422);

  const result = await db.prepare(`
    INSERT INTO custom_order_agreements (source, source_id, revision, party, pdf, recorded_at)
    SELECT source, source_id, revision, ?, ?, ? FROM custom_order_lead_decisions AS approval
    WHERE source = 'tally-live' AND source_id = ? AND revision = ? AND decision = 'approve'
      AND revision = (SELECT MAX(revision) FROM custom_order_lead_decisions WHERE source = approval.source AND source_id = approval.source_id)
      AND (? = 'owner' OR EXISTS (
        SELECT 1 FROM custom_order_agreements AS document
        WHERE document.source = approval.source AND document.source_id = approval.source_id
          AND document.revision = approval.revision AND document.party = 'owner'
      ))
    ON CONFLICT(source, source_id, revision, party) DO NOTHING
  `).bind(party, await file.arrayBuffer(), new Date().toISOString(), id, approval.revision, party).run();
  if (result.meta.changes !== 1) return respond("The agreement is already filed or the previous step is incomplete. Open the inquiry again.", 409);

  return new Response(null, { status: 303, headers: { ...headers, Location: `${path}?agreement=filed` } });
}
