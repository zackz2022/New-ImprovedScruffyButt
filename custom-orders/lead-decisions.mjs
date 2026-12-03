import { agreementFiles, agreementStatus, renderAgreement } from "./agreements.mjs";
import { agreementEmailInfo } from "./agreement-email.mjs";

const actions = {
  approve: { label: "Approve", status: "Ready for owner signature" },
  decline: { label: "Decline", status: "Declined · Email draft ready" },
  negotiate: { label: "Negotiate", status: "Negotiation · Email draft ready" }
};

const reasons = [
  "The requested timeline is unavailable.",
  "The project is outside our current services.",
  "The requested scope and budget do not align.",
  "We do not have availability for this project."
];

export function decisionStatus(decision) {
  return actions[decision]?.status ?? "New lead";
}

export function inquiryAnswers(lead) {
  return lead.answers ? JSON.parse(lead.answers) : [];
}

export function renderAnswers(lead, escape) {
  const entries = inquiryAnswers(lead).map(([label, value]) =>
    `<dt><strong>${escape(label)}</strong></dt><dd>${escape(value)}</dd>`
  ).join("");
  return entries ? `<dl>${entries}</dl>` : "<p>No answers available.</p>";
}

function negotiableAnswers(lead) {
  return inquiryAnswers(lead).filter(([label]) =>
    !["your email address", "your name", "package selected on the website"].includes(label.toLowerCase())
  );
}

async function loadLead(db, id) {
  return db.prepare(`
    SELECT leads.title, details.answers, latest.decision, latest.details, orders.purchase_order, COALESCE(latest.revision, 0) AS revision,
      EXISTS (SELECT 1 FROM custom_order_project_closeout AS project WHERE project.source = leads.source
        AND project.source_id = leads.source_id AND project.completed_at IS NOT NULL) AS has_completed_project
    FROM custom_order_leads AS leads
    LEFT JOIN custom_order_lead_details AS details USING (source, source_id)
    LEFT JOIN custom_order_purchase_orders AS orders USING (source, source_id)
    LEFT JOIN custom_order_lead_decisions AS latest
      ON latest.source = leads.source AND latest.source_id = leads.source_id
      AND latest.revision = (
        SELECT MAX(revision) FROM custom_order_lead_decisions
        WHERE source = leads.source AND source_id = leads.source_id
      )
    WHERE leads.source = 'tally-live' AND leads.source_id = ?
  `).bind(id).first();
}

function draftEmail(lead, decision, escape) {
  const { declines = [], note = "", terms = [] } = decision;
  const recipient = inquiryAnswers(lead).find(([label]) => label.toLowerCase() === "your email address")?.[1];
  const subject = (lead.purchase_order ? `[PO ${lead.purchase_order}] ` : "") +
    (lead.decision === "decline" ? "Update on your design inquiry" : "Proposed terms for your design project");
  const intro = lead.decision === "decline"
    ? "Thank you for considering Scruffy Butt Digital Designs. We’re unable to accept your request for the following reason:"
    : "Thank you for sharing your project with us. Here are the revised terms we can agree to:";
  const body = [
    intro,
    [...declines, ...terms.map(([, label, term]) => `${label}\nWill agree to: ${term}`), note].filter(Boolean).join("\n\n"),
    lead.decision === "negotiate" ? "Please reply to let us know whether these terms work for you." : "",
    "Scruffy Butt Digital Designs"
  ].filter(Boolean).join("\n\n");
  const canAddress = /^[\w.!#$%&'*+=^_`{|}~-]+@[a-z0-9.-]+\.[a-z0-9]+$/i.test(recipient ?? "");
  const mailto = canAddress
    ? `mailto:${recipient}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
    : "";
  return `<h3>Client email draft</h3><p><strong>To</strong> ${escape(recipient ?? "Email address unavailable")}<br>
    <strong>Subject</strong> ${escape(subject)}</p>
    <label>Message<textarea rows="10" readonly>${escape(body)}</textarea></label>
    ${mailto && mailto.length <= 1800 ? `<p><a href="${escape(mailto)}">Open draft in your email app</a></p>` : ""}
    <p>Send the draft from your email account. Saving a decision does not send an email.</p>`;
}

function renderForm(path, lead, action, escape) {
  const prior = lead.decision === action ? JSON.parse(lead.details) : {};
  const notes = `<label>${action === "decline" ? "Additional reason for the client" : "Additional terms for the client"}
      <textarea rows="3" name="note" maxlength="2000">${escape(prior.note ?? "")}</textarea></label>`;
  let inputs = "<p>Record your decision and mark this inquiry ready for your signature.</p>";
  if (action === "approve" && lead.decision === "negotiate") {
    inputs += `<p>The client must accept counteroffer revision ${lead.revision} before approval. Save their acceptance with the purchase order.</p>
      <p><label><input type="checkbox" name="accepted-revision" value="${lead.revision}" required>
      I checked the client’s acceptance of this exact revision.</label></p>
      <label>Acceptance reference (for example, recorded message ID)
        <input name="acceptance-reference" maxlength="250" required></label>`;
  }
  if (action === "decline") {
    inputs = `<fieldset><legend>Suggested reasons</legend>${reasons.map((reason, i) =>
      `<label class="reason"><input type="checkbox" name="reason" value="${i}"${prior.declines?.includes(reason) ? " checked" : ""}> ${escape(reason)}</label>`
    ).join("")}</fieldset>${notes}`;
  }
  if (action === "negotiate") {
    inputs = negotiableAnswers(lead).map(([label, value], i) =>
      `<fieldset><legend>${escape(label)}</legend><p class="answer">${escape(value)}</p>
      <label>Will agree to<textarea rows="2" maxlength="1000" name="term-${i}">${escape(prior.terms?.find(([index]) => index === i)?.[2] ?? "")}</textarea></label></fieldset>`
    ).join("") + notes;
  }
  return `<h3>${actions[action].label} inquiry</h3>
    <form method="post" action="${path}">
    <input type="hidden" name="action" value="${action}"><input type="hidden" name="revision" value="${lead.revision}">
    ${inputs}
    <p><button type="submit">${action === "approve" ? "Save approval" : "Save decision and email draft"}</button></p></form>`;
}

function page(path, lead, action, formId, escape, notice, files, email) {
  const nav = Object.entries(actions).map(([key, { label }]) => `<a href="${path}?action=${key}">${label}</a>`).join(" · ");
  const saved = lead.decision && lead.decision !== "approve" ? draftEmail(lead, JSON.parse(lead.details), escape) : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>Review inquiry | Custom Orders</title>
    <style>
      * { box-sizing:border-box; } body { background:#100c13;color:#fff6ef;font:1rem/1.55 system-ui,sans-serif;margin:0; }
      main { width:min(92%,48rem);margin:2rem auto; } h1,h2,h3,a,strong { color:#f5d57a; }
      textarea { width:100%;font:inherit;background:#241520;color:inherit;padding:.5rem;border:1px solid #9f7443; }
      fieldset { margin:.75rem 0;padding:.75rem;min-width:0;border:1px solid #9f7443; }
      dd,.answer { margin:0 0 .75rem;overflow-wrap:anywhere;white-space:pre-wrap; }
      .reason { display:block; } button { background:#f5d57a;color:#100c13;padding:.65rem 1rem;font:inherit;border:0;border-radius:.4rem; }
    </style></head><body><main><p><a href="/">Back to Custom Orders</a></p>
    <h1>${escape(lead.title)}</h1><p><strong>${escape(files ? agreementStatus(files) : decisionStatus(lead.decision))}</strong></p>
    ${lead.purchase_order ? `<p>Purchase order ${escape(lead.purchase_order)}</p>` : ""}
    ${lead.decision === "approve" && JSON.parse(lead.details).acceptedNegotiationRevision ?
      "<p>Negotiated acceptance recorded. File the signed counteroffer and send it before the Customer Agreement Sections 1–3. Do not include Section 4.</p>" : ""}
    ${notice ? `<p role="status">${escape(notice)}</p>` : ""}
    <p>${nav}</p>
    ${action ? renderForm(path, lead, action, escape) : ""}
    ${saved}
    ${files ? renderAgreement(path, lead, files, escape, email) : ""}
    ${files || lead.has_completed_project ? `<p><a href="${path}/project">${lead.has_completed_project ? "Open completed project" : "Open project closeout"}</a></p>` : ""}
    <h2>Customer inquiry</h2>${renderAnswers(lead, escape)}
    <p><a href="https://tally.so/forms/${escape(formId)}/submissions">Open Tally submissions for attachments</a></p>
    </main></body></html>`;
}

async function saveDecision(request, db, id, lead) {
  if (request.headers.get("Origin") !== new URL(request.url).origin) return 403;
  if (request.headers.get("Content-Type")?.split(";")[0] !== "application/x-www-form-urlencoded") return 415;
  const limit = 512 * 1024;
  if (Number(request.headers.get("Content-Length")) > limit) return 413;
  const body = await request.text();
  if (body.length > limit) return 413;

  const form = new URLSearchParams(body);
  const action = form.get("action");
  if (!Object.hasOwn(actions, action)) return 400;
  if (form.get("revision") !== String(lead.revision)) return 409;
  const note = form.get("note")?.trim() ?? "";
  let details = {};
  if (action === "approve" && lead.decision === "negotiate") {
    const reference = form.get("acceptance-reference")?.trim() ?? "";
    if (form.get("accepted-revision") !== String(lead.revision) || !reference || reference.length > 250) return 428;
    const offer = JSON.parse(lead.details);
    details = { acceptedNegotiationRevision: lead.revision, acceptanceReference: reference, acceptedOffer: offer };
  }
  if (action === "decline") {
    const selected = form.getAll("reason");
    const declines = reasons.filter((_, i) => selected.includes(String(i)));
    if ((!declines.length && !note) || note.length > 2000) return 422;
    details = { declines, note };
  }
  if (action === "negotiate") {
    const terms = negotiableAnswers(lead).flatMap(([label], i) => {
      const term = form.get(`term-${i}`)?.trim();
      return term ? [[i, label, term]] : [];
    });
    if ((!terms.length && !note) || note.length > 2000 || terms.some(([, , term]) => term.length > 1000)) return 422;
    details = { terms, note };
  }

  const result = await db.prepare(`
    INSERT INTO custom_order_lead_decisions (source, source_id, revision, decision, details, created_at)
    VALUES ('tally-live', ?, ?, ?, ?, ?)
    ON CONFLICT(source, source_id, revision) DO NOTHING
  `).bind(id, lead.revision + 1, action, JSON.stringify(details), new Date().toISOString()).run();
  return result.meta.changes === 1 ? 303 : 409;
}

export async function reviewLead(request, env, id, headers, escape) {
  const lead = await loadLead(env.ORDERS, id);
  if (!lead) return new Response("Inquiry not found", { status: 404, headers });
  const url = new URL(request.url);
  if (request.method === "POST") {
    const status = await saveDecision(request, env.ORDERS, id, lead);
    if (status === 303) return new Response(null, { status, headers: { ...headers, Location: `${url.pathname}?saved=1` } });
    const message = ({
      400: "Invalid decision.", 403: "Request origin was rejected.", 409: "A newer decision is already saved. Open the inquiry again.",
      428: "Confirm client acceptance of this exact negotiation revision and enter its record reference.",
      413: "This decision is too long.", 415: "Unsupported form format.", 422: "Enter a reason or proposed terms within the field limits."
    })[status];
    return new Response(`${message} Return to the inquiry using your browser's Back button.`, { status, headers });
  }
  const option = url.searchParams.get("action");
  const action = Object.hasOwn(actions, option) ? option : null;
  const notice = url.searchParams.get("agreement") === "filed" ? "Signed agreement filed."
    : url.searchParams.get("agreement") === "emailed" ? "Agreement sent through Resend."
    : url.searchParams.get("saved") === "1" ? "Decision saved." : "";
  const files = lead.decision === "approve" ? await agreementFiles(env.ORDERS, id, lead.revision) : null;
  const email = files ? {
    ...await agreementEmailInfo(env.ORDERS, id, lead.revision),
    enabled: Boolean(env.RESEND_API_KEY && env.RESEND_PROJECT_FROM && env.RESEND_TEST_RECIPIENT)
  } : null;
  return new Response(request.method === "HEAD" ? null : page(url.pathname, lead, action, env.TALLY_LIVE_FORM_ID, escape, notice, files, email), {
    headers: { ...headers, "Content-Type": "text/html; charset=UTF-8" }
  });
}
