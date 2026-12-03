import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const { receiveTally } = await import(new URL("custom-orders/tally-intake.mjs", root));
const { projectCloseout } = await import(new URL("custom-orders/project-closeout.mjs", root));
const { settleRegisteredInvoice } = await import(new URL("custom-orders/payment-webhook.mjs", root));
const { sendAgreementEmail, resend } = await import(new URL("custom-orders/agreement-email.mjs", root));
const { fileRightsReply } = await import(new URL("custom-orders/project-email.mjs", root));
const { reviewLead } = await import(new URL("custom-orders/lead-decisions.mjs", root));
const { default: workspace } = await import(new URL("custom-orders/workspace.mjs", root));
const sql = new DatabaseSync(":memory:");
sql.exec(readFileSync(new URL("custom-orders/schema.sql", root), "utf8"));
let afterRun;
const ORDERS = {
  prepare(source) {
    const stmt = sql.prepare(source);
    return {
      bind(...params) {
        return {
          first: async () => stmt.get(...params),
          all: async () => ({ results: stmt.all(...params) }),
          run: async () => {
            const result = stmt.run(...params);
            if (afterRun) afterRun(source);
            return { meta: result };
          }
        };
      }
    };
  },
  batch: async stmts => {
    const result = [];
    sql.exec("BEGIN");
    try {
      for (const stmt of stmts) result.push(await stmt.run());
      sql.exec("COMMIT");
      return result;
    } catch (error) {
      sql.exec("ROLLBACK");
      throw error;
    }
  }
};
const origin = "https://orders.example";
const id = "sample-1";
const owner = "owner@example.test";
const created = "2026-11-30T16:00:00Z";
const headers = { Origin: origin, "Content-Type": "application/x-www-form-urlencoded" };
const env = {
  ORDERS, OWNER_EMAIL: owner, WORKSPACE_HOST: "orders.example",
  TALLY_LIVE_SECRET: "local-fixture-secret", TALLY_LIVE_FORM_ID: "local-form",
  RESEND_API_KEY: "local-resend", RESEND_PROJECT_FROM: "sender@example.test",
  RESEND_TEST_RECIPIENT: "test@local.resend.app"
};
function run(source, ...params) { return sql.prepare(source).run(...params); }
function post(path, fields) {
  return new Request(origin + path, { method: "POST", headers, body: new URLSearchParams(fields) });
}
const approvalRevision = "2";
function project(fields) {
  return projectCloseout(post("/leads/" + id + "/project", { revision: approvalRevision, ...fields }), env, id, undefined, {}, value => String(value));
}

assert.equal((await workspace.fetch(new Request(origin), env)).status, 403);
const tallyBody = JSON.stringify({
  eventType: "FORM_RESPONSE",
  data: { formId: env.TALLY_LIVE_FORM_ID, submissionId: id, createdAt: created, fields: [
    { type: "INPUT_TEXT", label: "Your name", value: "Sample client" },
    { type: "INPUT_EMAIL", label: "Your email address", value: owner },
    { type: "TEXTAREA", label: "Project scope", value: "Sample cover" }
  ] }
});
const signature = createHmac("sha256", env.TALLY_LIVE_SECRET).update(tallyBody).digest("base64");
const intake = sig => receiveTally(new Request("https://intake.example/tally/live", {
  method: "POST", headers: { "Tally-Signature": sig, "Content-Type": "application/json" }, body: tallyBody
}), env);
assert.equal((await intake("A".repeat(43) + "=")).status, 401);
assert.equal((await intake(signature)).status, 204);
const po = sql.prepare("SELECT purchase_order FROM custom_order_purchase_orders").get().purchase_order;
assert.equal((await intake(signature)).status, 204);
assert.deepEqual(sql.prepare("SELECT purchase_order FROM custom_order_purchase_orders").all().map(row => row.purchase_order), [po]);

function revision(revision, decision) {
  run("INSERT INTO custom_order_lead_decisions VALUES ('tally-live', ?, ?, ?, '{}', ?)", id, revision, decision, created);
}
const reviewPath = "/leads/" + id;
const decide = fields => reviewLead(post(reviewPath, fields), env, id, {}, String);
assert.equal((await decide({ revision: "0", action: "negotiate", "term-0": "Sample revised offer" })).status, 303);
assert.equal((await decide({ revision: "1", action: "approve" })).status, 428);
assert.equal((await decide({ revision: "1", action: "approve", "accepted-revision": "0", "acceptance-reference": "record-1" })).status, 428);
assert.equal((await decide({ revision: "1", action: "approve", "accepted-revision": "1", "acceptance-reference": "record-1" })).status, 303);
const approval = JSON.parse(sql.prepare("SELECT details FROM custom_order_lead_decisions WHERE revision = 2").get().details);
assert.equal(approval.acceptedNegotiationRevision, 1);
assert.equal(approval.acceptedOffer.terms[0][2], "Sample revised offer");
const pdf = readFileSync(new URL("preview-assets/customer-agreement-sample.pdf", root));
run("INSERT INTO custom_order_agreements VALUES ('tally-live', ?, 2, 'owner', ?, ?)", id, pdf, created);

const fetchOriginal = globalThis.fetch;
try {
  let calls = 0;
  globalThis.fetch = async (url, options) => {
    calls += 1;
    assert.equal(new URL(url).host, "api.resend.com");
    assert.equal(options.headers["User-Agent"], "Scruffy-Custom-Orders/1.0");
    return Response.json({ id: "resend-example" });
  };
  await resend(env, "/emails");
  assert.equal(calls, 1);

  afterRun = source => {
    if (source.includes("INSERT INTO custom_order_agreement_email")) {
      run("INSERT INTO custom_order_agreements VALUES ('tally-live', ?, 2, 'customer', ?, ?)", id, pdf, created);
    }
  };
  assert.equal((await sendAgreementEmail(post("/leads/" + id + "/agreement/email", { revision: approvalRevision }), env, id, {})).status, 409);
  assert.equal(calls, 1);
  afterRun = undefined;

  assert.equal((await project({ action: "verify-agreement" })).status, 303);
  run("UPDATE custom_order_project_closeout SET upfront_invoice_id = 'INV2-UPFRONT', upfront_cents = 20000, upfront_payment_refs = '[\"TEST\"]' WHERE source_id = ?", id);
  assert.equal((await project({ action: "start" })).status, 303);
  const path = origin + "/leads/" + id + "/project";
  async function section4(action, contents = pdf) {
    const fields = new FormData();
    fields.set("revision", approvalRevision);
    fields.set("action", action);
    fields.set("summary", "Example design complete");
    fields.set("pdf", new Blob([contents], { type: "application/pdf" }), "section-4.pdf");
    return projectCloseout(new Request(path, { method: "POST", headers: { Origin: origin }, body: fields }), env, id, undefined, {}, String);
  }
  assert.equal((await section4("send-rights")).status, 409);
  assert.equal((await section4("start-invoice", Buffer.from("not a PDF"))).status, 422);
  assert.equal(sql.prepare("SELECT work_summary FROM custom_order_project_closeout").get().work_summary, null);
  let section4Sends = 0;
  let allowSend = false;
  let replyTo;
  globalThis.fetch = async (url, options) => {
    const parsed = new URL(url);
    assert.match(parsed.hostname, /(^|\.)resend\.(app|com)$/);
    if (parsed.pathname === "/emails") {
      section4Sends += 1;
      const body = JSON.parse(options.body);
      assert.deepEqual(body.to, [owner]);
      assert.match(body.subject, /Section 4: Copyright transfer/);
      assert.equal(options.headers["Idempotency-Key"], `rights/${po}/${approvalRevision}`);
      replyTo = body.reply_to[0];
      if (!allowSend) return Response.json({ error: "fictional transient response" }, { status: 503 });
      return Response.json({ id: "sandbox-section4" });
    }
    if (parsed.pathname.endsWith("/attachments")) return Response.json({ data: [{
      content_type: "application/pdf", size: pdf.length, download_url: "https://files.resend.com/fake"
    }] });
    if (parsed.pathname === "/fake") return new Response(pdf);
    return Response.json({ from: owner, subject: `[PO ${po}]`, authentication: { dmarc: "pass" } });
  };
  assert.equal((await section4("start-invoice")).status, 303);
  assert.equal(section4Sends, 1);
  assert.equal(sql.prepare("SELECT work_summary FROM custom_order_project_closeout").get().work_summary, "Example design complete");
  assert.equal(sql.prepare("SELECT resend_id FROM custom_order_rights_email").get().resend_id, null);
  assert.equal((await section4("start-invoice")).status, 409);
  assert.equal(section4Sends, 1);
  allowSend = true;
  assert.equal((await project({ action: "send-rights" })).status, 303);
  assert.equal(section4Sends, 2);
  assert.equal((await project({ action: "send-rights" })).status, 303);
  assert.equal(section4Sends, 2);
  const invoicing = await projectCloseout(new Request(path), env, id, undefined, {}, String);
  assert.match(await invoicing.text(), /Final invoice[\s\S]*Section 4/);
  assert.equal(await fileRightsReply(env, { to: [replyTo], from: "other@example.test", email_id: "wrong-sender" }), true);
  assert.equal(sql.prepare("SELECT outcome FROM custom_order_rights_replies WHERE email_id = 'wrong-sender'").get().outcome, "needs-review");
  assert.equal(await fileRightsReply(env, { to: [replyTo], from: owner, email_id: "section4-return" }), true);
  assert.equal(await fileRightsReply(env, { to: [replyTo], from: owner, email_id: "section4-return" }), true);
  assert.equal(sql.prepare("SELECT COUNT(*) AS count FROM custom_order_rights_replies WHERE email_id = 'section4-return'").get().count, 1);
  assert.equal((await project({ action: "deliver", summary: "Must not release before settlement" })).status, 409);
  assert.equal((await project({ action: "verify-rights" })).status, 303);
  assert.equal((await project({ action: "deliver", summary: "Must not release before settlement" })).status, 409);

  const pending = {
    source_id: id, revision: Number(approvalRevision), phase: "final", invoice_id: "INV2-FINAL",
    amount_cents: 3000, total_cents: 23000, purchase_order: po
  };
  env.SERVICE_INVOICES = { verifyInvoice: async () => null };
  assert.equal((await project({ action: "verify-final", amount: "200.00" })).status, 409);
  assert.equal(await settleRegisteredInvoice(env, pending, { transactionIds: ["FINAL"] }), false);
  assert.equal(sql.prepare("SELECT settled_at FROM custom_order_project_closeout").get().settled_at, null);
  env.SERVICE_INVOICES = { verifyInvoice: async ({ purchaseOrder, amount }) => {
    assert.equal(purchaseOrder, po);
    assert.equal(amount, 20000);
    return { transactionIds: ["TEST"] };
  } };
  assert.equal(await settleRegisteredInvoice(env, pending, { transactionIds: ["FINAL"] }), true);
  assert.equal((await project({ action: "deliver", summary: "Fictional archive release" })).status, 303);
  run("UPDATE custom_order_project_closeout SET completed_at = ?, completion_record = 'Sample completion' WHERE source_id = ?", created, id);

  revision(3, "decline");
  const archived = await projectCloseout(new Request(origin + "/leads/" + id + "/project/completion.txt"), env, id, "completion.txt", {}, value => String(value));
  assert.equal(archived.status, 200);
  assert.equal(await archived.text(), "Sample completion");
  assert.match(archived.headers.get("Content-Disposition"), new RegExp(po + "-completion-record"));
  const lead = await reviewLead(new Request(origin + "/leads/" + id), env, id, {}, value => String(value));
  assert.match(await lead.text(), /Open completed project/);
} finally {
  globalThis.fetch = fetchOriginal;
  sql.close();
}

console.log("Signed intake, stable PO, Section 4 on Start Invoice, delivery gates, invoice recheck, and completion archive passed");
