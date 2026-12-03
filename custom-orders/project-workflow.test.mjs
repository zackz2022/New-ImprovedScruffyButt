import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const { receiveTally } = await import(new URL("custom-orders/tally-intake.mjs", root));
const { projectCloseout } = await import(new URL("custom-orders/project-closeout.mjs", root));
const { settleRegisteredInvoice } = await import(new URL("custom-orders/payment-webhook.mjs", root));
const { sendAgreementEmail, resend } = await import(new URL("custom-orders/agreement-email.mjs", root));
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
function project(fields) {
  return projectCloseout(post("/leads/" + id + "/project", { revision: "1", ...fields }), env, id, undefined, {}, value => String(value));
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
revision(1, "approve");
const pdf = readFileSync(new URL("preview-assets/customer-agreement-sample.pdf", root));
run("INSERT INTO custom_order_agreements VALUES ('tally-live', ?, 1, 'owner', ?, ?)", id, pdf, created);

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
      run("INSERT INTO custom_order_agreements VALUES ('tally-live', ?, 1, 'customer', ?, ?)", id, pdf, created);
    }
  };
  assert.equal((await sendAgreementEmail(post("/leads/" + id + "/agreement/email", { revision: "1" }), env, id, {})).status, 409);
  assert.equal(calls, 1);
  afterRun = undefined;

  assert.equal((await project({ action: "verify-agreement" })).status, 303);
  run("UPDATE custom_order_project_closeout SET upfront_invoice_id = 'INV2-UPFRONT', upfront_cents = 20000, upfront_payment_refs = '[\"TEST\"]', work_summary = 'Example design' WHERE source_id = ?", id);
  const pending = {
    source_id: id, revision: 1, phase: "final", invoice_id: "INV2-FINAL",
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
  run("UPDATE custom_order_project_closeout SET completed_at = ?, completion_record = 'Sample completion' WHERE source_id = ?", created, id);

  revision(2, "decline");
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

console.log("Signed intake, stable PO, agreement retry, invoice recheck, and completion archive passed");
