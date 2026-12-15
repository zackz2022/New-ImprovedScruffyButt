import assert from "node:assert/strict";
import { createHash, createHmac, generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import zip from "./vendor/zip-core.worker.mjs";
import pdf from "./vendor/pdf-lib.worker.mjs";
import { openSandboxDeliveryArchive } from "./sandbox-delivery-archive.mjs";
import worker from "./sandbox-tracking-preview.mjs";

const origin = "https://journey-sandbox.scruffybuttdigitaldesigns.com",
  issuer = "https://access.example.test";
const po = "SBDD-2026-0000021",
  iid = "INV2-FICTIONAL-CBEM",
  email = "test@example.test";
const recipient = "project-journey-test@example.invalid",
  resendId = "ac97bb8e-b038-411a-86be-ccaedf781f21";
const now = Date.now(),
  dt = (age) => new Date(now - age * 1000).toISOString();
const db = new DatabaseSync(":memory:");
db.exec(`
CREATE TABLE journey_orders(id INTEGER PRIMARY KEY,purchase_order TEXT UNIQUE,submission_key TEXT UNIQUE,client_name TEXT,client_email TEXT,client_email_normalized TEXT,service TEXT,description TEXT,requested_date TEXT,requested_work TEXT,created_at TEXT,updated_at TEXT,stage TEXT DEFAULT 'request',asana_task_gid TEXT,owner_email_id TEXT);
CREATE TABLE journey_request_form_inputs(order_id INTEGER PRIMARY KEY,phone TEXT,nda_requested INTEGER);
CREATE TABLE journey_agreement_drafts(order_id INTEGER,revision INTEGER,template_id TEXT,design_id TEXT,values_json TEXT,prepared_at TEXT,PRIMARY KEY(order_id,revision,template_id));
CREATE TABLE journey_sandbox_invoice_reviews(order_id INTEGER PRIMARY KEY,purchase_order TEXT,snapshot_json TEXT,created_at TEXT);
CREATE TABLE journey_invoice_delivery_evidence(invoice_id TEXT PRIMARY KEY,order_id INTEGER,resend_email_id TEXT,sent_at TEXT,delivered_at TEXT,resend_event_id TEXT,sandbox_payer_url TEXT);
CREATE TABLE journey_events(event_id TEXT PRIMARY KEY,order_id INTEGER,event_type TEXT,provider_id TEXT,happened_at TEXT);
`);
for (const filename of [
  "0003_native_provider_events",
  "0005_agreement_evidence",
  "0008_verified_payment_ledger",
  "0009_payment_adjustments",
  "0010_verified_invoice_gratuity",
  "0011_sandbox_asana_payment_handoffs",
  "0012_sandbox_copyright_approvals",
  "0013_sandbox_copyright_approval_versions",
  "0014_sandbox_copyright_signing",
  "0015_sandbox_project_closeout",
  "0016_sandbox_delivery_download_evidence",
  "0017_sandbox_paid_financial_records",
  "0018_sandbox_signed_intake_agreements",
  "0019_sandbox_intake_signatures",
]) {
  db.exec(
    readFileSync(
      new URL("migrations/" + filename + ".sql", import.meta.url),
      "utf8",
    ),
  );
}
const fixture = (key) => createHash("sha256").update(key).digest("hex");
db.prepare(
  "INSERT INTO journey_orders (id,purchase_order,submission_key,client_name,client_email,created_at,stage) VALUES (1,?,?,?,?,?,'invoice')",
).run(
  po,
  fixture("sbdd-project-journey-invoice-delivery-smoke-v1"),
  "Fictional Project Journey delivery test",
  recipient,
  "2026-11-27T10:00:00.000Z",
);
db.prepare(
  "INSERT INTO journey_payment_invoices(invoice_id,order_id,purchase_order,revision,phase,expected_cents,created_at) VALUES (?,1,?,1,'final',91500,?)",
).run(iid, po, dt(100));
db.prepare("INSERT INTO journey_sandbox_invoice_reviews VALUES (1,?,?,?)").run(
  po,
  JSON.stringify({
    totalCents: 91500,
    lines: [
      { name: "Agreed site design", kind: "Agreed scope", quantity: 1 },
      { name: "Approved <revision>", kind: "Approved extra work", quantity: 2 },
      { name: "Unapproved extras", kind: "Pending", quantity: 1 },
    ],
  }),
  dt(100),
);
db.prepare(
  "INSERT INTO journey_invoice_delivery_evidence (invoice_id,order_id,resend_email_id,sent_at,sandbox_payer_url) VALUES (?,1,?,?,?)",
).run(iid, resendId, dt(90), "https://sandbox.paypal.com/invoice/p/fixture");
const d1 = {
  prepare(sql) {
    return {
      bind(...args) {
        const statement = db.prepare(sql);
        return {
          first: async () => statement.get(...args),
          all: async () => ({ results: statement.all(...args) }),
          run: () => ({ meta: { changes: statement.run(...args).changes } }),
        };
      },
    };
  },
  async batch(statements) {
    db.exec("BEGIN");
    try {
      const results = statements.map((s) => s.run());
      db.exec("COMMIT");
      return results;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  },
};
const secret = "fixture-resend-signing-secret",
  encode = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const unsigned =
  encode({ alg: "RS256", kid: "test-key" }) +
  "." +
  encode({
    iss: issuer,
    aud: "sandbox-owner",
    email,
    exp: Math.floor(now / 1000) + 240,
  });
const jwt =
  unsigned +
  "." +
  sign("RSA-SHA256", Buffer.from(unsigned), privateKey).toString("base64url");
const env = {
  JOURNEY_DB: d1,
  JOURNEY_ENABLE_PRIVATE_TEST: "true",
  JOURNEY_ENABLE_ASANA_SMOKE: "true",
  JOURNEY_ENABLE_INTAKE: "false",
  JOURNEY_ENABLE_ASANA: "false",
  JOURNEY_ENABLE_OUTBOUND: "false",
  JOURNEY_ENABLE_WEBHOOKS: "false",
  JOURNEY_ENABLE_WEBHOOK_VERIFY_ONLY: "true",
  JOURNEY_ENABLE_RESEND_SMOKE: "true",
  JOURNEY_ENABLE_INVOICE_DRAFTS: "false",
  JOURNEY_PAYPAL_ENVIRONMENT: "sandbox",
  JOURNEY_PAYPAL_CLIENT_ID: "fixture",
  JOURNEY_PAYPAL_CLIENT_SECRET: "fixture",
  JOURNEY_PAYPAL_WEBHOOK_ID: "fixture",
  JOURNEY_ACCESS_AUD: "sandbox-owner",
  JOURNEY_ACCESS_ISS: issuer,
  JOURNEY_ALLOWED_OWNER_EMAIL: email,
  JOURNEY_RATE_LIMIT_SALT: "fixture-isolated-rate-limit-salt-32-bytes",
  JOURNEY_RESEND_WEBHOOK_SECRET:
    "whsec_" + Buffer.from(secret).toString("base64"),
};

let providerInvoice;
const outbound = [];
const asaParent = "12345", asaProject = "456", asaReview = "789";
const asaOrderTitle = "[SANDBOX TEST] New Project | " + po;
let asaTask, reviewTask;
let parentPosts = 0, reviewPosts = 0;
let paidNoticePosts = 0;
const paidNoticeId = "15cf4c16-8094-4fd7-ad55-db07364c9191";
const clientEmail = "fictional-client@example.test";
const inviteId = "71111111-0111-4111-8111-111111111111";
const ownerNoticeId = "72222222-0222-4222-8222-222222222222";
const deliveryNoticeId = "73333333-0333-4333-8333-333333333333";
const downloadNoticeId = "74444444-0444-4444-8444-444444444444";
const signingNotices = [];
let countersignTask, deliveryTask;
const completedTasks=[];
globalThis.fetch = async (url, options) => {
  const path = new URL(url);
  if (path.origin === issuer)
    return Response.json({
      keys: [{ ...publicKey.export({ format: "jwk" }), kid: "test-key" }],
    });
  outbound.push([path.host, path.pathname, options?.method ?? "GET"]);
  if (path.host === "api.resend.com") {
    const notice = JSON.parse(options.body);
    if (notice.subject==="[SANDBOX TEST] Project delivery ready — "+po){
      signingNotices.push(notice);
      return Response.json({id:deliveryNoticeId});
    }
    if (notice.subject==="[SANDBOX TEST] Project download verified — "+po){
      signingNotices.push(notice);
      return Response.json({id:downloadNoticeId});
    }
    if (notice.subject.includes("copyright agreement")) {
      signingNotices.push(notice);
      return Response.json({id:notice.to[0]===clientEmail?inviteId:ownerNoticeId});
    }
    paidNoticePosts++;
    assert.equal(path.pathname, "/emails");
    assert.equal(options.method, "POST");
    assert.equal(options.headers["Idempotency-Key"], "sandbox-paid-notice-" + iid);
    assert.deepEqual(notice.to, ["delivered@resend.dev"]);
    assert.equal(notice.subject, "[SANDBOX TEST] Payment verified — " + po);
    return Response.json({ id: paidNoticeId });
  }
  if (path.host === "app.asana.com") {
    const method = options?.method ?? "GET";
    if(method==="PUT"&&["1010","2020",asaReview,asaParent].some(gid=>path.pathname==="/api/1.0/tasks/"+gid)){
      assert.deepEqual(JSON.parse(options.body),{data:{completed:true}});
      const gid=path.pathname.split("/").at(-1);
      completedTasks.push(gid);
      return Response.json({data:{gid,completed:true}});
    }
    if (path.pathname === "/api/1.0/tasks" && method === "POST") {
      parentPosts++;
      const data = JSON.parse(options.body).data;
      assert.equal(data.name, asaOrderTitle);
      assert.equal(data.memberships[0].project, asaProject);
      asaTask = { gid: asaParent, name: data.name, memberships: [{ project: { gid: asaProject } }] };
      return Response.json({ data: { gid: asaParent } }, { status: 201 });
    }
    if (path.pathname === "/api/1.0/tasks/" + asaParent) return Response.json({ data: asaTask });
    assert.equal(path.pathname, "/api/1.0/tasks/" + asaParent + "/subtasks");
    if (method === "POST") {
      const data = JSON.parse(options.body).data;
      if(data.name==="[SANDBOX TEST] Countersign copyright transfer | "+po){
        assert.equal(data.assignee,"987");
        countersignTask={gid:"1010",...data,assignee:{gid:"987"}};
        return Response.json({data:countersignTask});
      }
      if(data.name==="[SANDBOX TEST] Confirm project delivery | "+po){
        assert.equal(data.assignee,"987");
        deliveryTask={gid:"2020",...data,assignee:{gid:"987"}};
        return Response.json({data:deliveryTask});
      }
      reviewPosts++;
      assert.equal(data.name, "[SANDBOX TEST] Review copyright transfer | " + po);
      assert.ok(data.notes.includes(iid) && data.notes.includes(copyright));
      assert.equal(data.assignee, "987");
      reviewTask = { gid: asaReview, ...data, assignee: { gid: data.assignee } };
      throw Error("Asana accepted the task but the response was lost");
    }
    return Response.json({ data: [reviewTask,countersignTask,deliveryTask].filter(Boolean) });
  }
  assert.equal(path.host, "api-m.sandbox.paypal.com");
  if (path.pathname === "/v1/oauth2/token")
    return Response.json({ access_token: "fixture" });
  if (path.pathname.endsWith("/verify-webhook-signature"))
    return Response.json({ verification_status: "SUCCESS" });
  assert.equal(path.pathname, "/v2/invoicing/invoices/" + iid);
  return Response.json(providerInvoice);
};
const request = (path, init = {}) =>
  worker.fetch(new Request(origin + path, init), env);
const ownerHeaders = {
  "Cf-Access-Jwt-Assertion": jwt,
  Origin: origin,
  "Content-Type": "application/json",
};
const payPath = "/__private/project-tracking/paypal-test?run=delivery",
  gate = "/__private/project-tracking/section-4-status?run=delivery";
const gateStatus = async () =>
  (await request(gate, { headers: ownerHeaders })).json();
const copyright = `/__private/agreement-form?kind=section_4&po=${po}`;
const copyrightReview = () => request(copyright, { headers: ownerHeaders });
assert.equal((await request(copyright)).status, 403);
assert.equal((await copyrightReview()).status, 404);
for (const path of [
  "/__private/project-tracking/",
  "/__private/project-tracking/delivery/",
  "/__private/project-tracking/sandbox-config.js",
  "/__private/project-tracking/project-tracking.js",
]) {
  const page = await request(path, { headers: ownerHeaders });
  assert.equal(page.status, 200);
  assert.doesNotMatch(await page.text(), /section[ _-]*(?:4|four)|sectionFour/i, path);
}
assert.equal((await gateStatus()).reason, "awaiting-payment");
const { csrf } = await (
  await request(payPath, { headers: ownerHeaders })
).json();
const verify = async () =>
  (
    await request(payPath, {
      method: "POST",
      headers: ownerHeaders,
      body: JSON.stringify({ action: "verify", csrf }),
    })
  ).json();
assert.equal((await verify()).status, "delivery-pending");
const notice = JSON.stringify({
  type: "email.delivered",
  created_at: dt(60),
  data: {
    to: ["delivered@resend.dev"],
    subject: "[SANDBOX TEST] Final invoice — " + po,
    email_id: resendId,
  },
});
const resendStamp = String(Math.floor(now / 1000)),
  msg = "msg_fictionalDelivery";
const sig = createHmac("sha256", secret)
  .update(msg + "." + resendStamp + "." + notice)
  .digest("base64");
const deliver = (signature) =>
  request("/webhooks/project-journey/resend", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "svix-id": msg,
      "svix-timestamp": resendStamp,
      "svix-signature": "v1," + signature,
    },
    body: notice,
  });
assert.equal((await deliver(Buffer.alloc(32).toString("base64"))).status, 401);
assert.equal((await deliver(sig)).status, 200);
assert.equal((await deliver(sig)).status, 200);
assert.equal(
  db
    .prepare(
      "SELECT count(*) AS n FROM journey_provider_events WHERE provider='resend' AND outcome='verified'",
    )
    .get().n,
  1,
);
assert.equal(
  (
    await request("/webhooks/project-journey/paypal", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "paypal-auth-algo": "fixture",
        "paypal-cert-url": "https://api-m.sandbox.paypal.com/fixture",
        "paypal-transmission-id": "fixture",
        "paypal-transmission-sig": "fixture",
        "paypal-transmission-time": dt(0),
      },
      body: JSON.stringify({
        id: "WH-FICTIONAL-FINAL-001",
        event_type: "INVOICING.INVOICE.PAID",
        resource: { id: iid },
      }),
    })
  ).status,
  200,
);
assert.equal(
  db
    .prepare(
      "SELECT count(*) AS n FROM journey_provider_events WHERE provider='paypal'",
    )
    .get().n,
  0,
);
const usd = (value) => ({ currency_code: "USD", value });
const paypalBase = {
  id: iid,
  detail: { reference: po },
  primary_recipients: [{ billing_info: { email_address: recipient } }],
  status: "PAID",
};
providerInvoice = {
  ...paypalBase,
  amount: usd("823.50"),
  due_amount: usd("91.50"),
  payments: {
    paid_amount: usd("823.50"),
    transactions: [
      {
        type: "EXTERNAL",
        payment_id: "MANUAL1234",
        amount: usd("823.50"),
        date: dt(40),
      },
    ],
  },
};
assert.equal((await verify()).status, "provider-check-failed");
assert.equal((await gateStatus()).reason, "awaiting-payment");
providerInvoice = {
  ...paypalBase,
  amount: usd("960.75"),
  gratuity: usd("45.75"),
  due_amount: usd("0.00"),
  payments: {
    paid_amount: usd("960.75"),
    transactions: [
      {
        type: "PAYPAL",
        payment_id: "CHECKOUT1234",
        amount: usd("960.75"),
        date: dt(8 * 60 * 60),
      },
    ],
  },
};
assert.equal((await verify()).status, "payment-verified");
assert.equal((await verify()).status, "payment-verified");
const paymentLedger = db
  .prepare(
    "SELECT count(*) AS count,SUM(amount_cents) AS gross FROM journey_verified_payment_ledger",
  )
  .get();
const settled = db
  .prepare(
    "SELECT expected_cents,verified_tip_cents FROM journey_payment_invoices",
  )
  .get();
assert.equal(paymentLedger.count, 1);
assert.equal(paymentLedger.gross, 96075);
assert.equal(settled.verified_tip_cents, 4575);
assert.equal(
  paymentLedger.gross - settled.verified_tip_cents,
  settled.expected_cents,
);
assert.deepEqual(await gateStatus(), {
  available: true,
  reason: "available",
  purchaseOrder: po,
});
const sealed=db.prepare("SELECT provider_id FROM journey_events WHERE event_type='sandbox-section-4-evidence-sealed'").get();
assert.match(sealed.provider_id,/^[0-9a-f]{64}$/);
const originalDelivery=db.prepare("SELECT resend_email_id FROM journey_invoice_delivery_evidence WHERE invoice_id=?").get(iid);
db.prepare("UPDATE journey_invoice_delivery_evidence SET resend_email_id=? WHERE invoice_id=?")
  .run("613a7cf3-5dd0-4af6-8266-e9234779a20c",iid);
assert.equal((await gateStatus()).reason,"evidence-review");
assert.equal((await verify()).status,"payment-verified");
assert.equal((await gateStatus()).reason,"evidence-review");
db.prepare("UPDATE journey_invoice_delivery_evidence SET resend_email_id=? WHERE invoice_id=?")
  .run(originalDelivery.resend_email_id,iid);
assert.equal(
  db.prepare("SELECT asana_task_gid FROM journey_orders").get().asana_task_gid,
  null,
);
assert.match(await (await copyrightReview()).text(), /Waiting for the Asana handoff/);
db.prepare("UPDATE journey_orders SET asana_task_gid=? WHERE id=1").run("12345");
db.prepare("INSERT INTO sandbox_paypal_asana_links(purchase_order,asana_task_gid,asana_project_gid,project_total_cents,deposit_expected_cents,final_balance_expected_cents,paypal_final_invoice_id,final_status,created_at,updated_at) VALUES (?,?,?,?,0,?,?,'verified_paid',?,?)")
  .run(po, asaParent, asaProject, 91500, 91500, "INV2-WRONG-INVOICE", dt(30), dt(30));
assert.match(await (await copyrightReview()).text(), /Waiting for the Asana handoff/);
assert.ok(outbound.every(([host]) => host === "api-m.sandbox.paypal.com"));
db.prepare("DELETE FROM sandbox_paypal_asana_links WHERE purchase_order=?").run(po);
db.prepare("UPDATE journey_orders SET asana_task_gid=NULL WHERE id=1").run();
Object.assign(env, {
  JOURNEY_ENABLE_SANDBOX_COPYRIGHT_ASANA_HANDOFF: "true",
  ASANA_PAT: "fictional-sandbox-token",
  ASANA_INTAKE_PROJECT_GID: asaProject,
  JOURNEY_ASANA_SMOKE_WORKSPACE_GID: "321",
  JOURNEY_ASANA_SMOKE_SECTION_GID: "654",
  JOURNEY_SANDBOX_ASANA_REVIEW_OWNER_GID: "987",
});
assert.equal((await verify()).status, "payment-verified");
assert.match(await (await copyrightReview()).text(), /Waiting for the Asana handoff/);
assert.equal((await verify()).asanaHandoff, "confirmed");
assert.equal((await verify()).asanaHandoff, "confirmed");
assert.equal(parentPosts, 1);
assert.equal(reviewPosts, 1);
assert.equal(db.prepare("SELECT final_status FROM sandbox_paypal_asana_links WHERE purchase_order=?").get(po).final_status,"verified_paid");
const draft = await (await copyrightReview()).text();
assert.match(draft, /Draft for owner review/);
assert.match(draft, /2026-11-27/);
assert.match(draft, /Fictional Project Journey delivery test/);
assert.match(draft, /Agreed site design/);
assert.match(draft, /Approved &lt;revision&gt; × 2/);
assert.match(draft, /id="owner-signature-date" type="date" readonly/);
assert.match(draft, /id="client-signature-date" type="date" readonly/);
assert.match(draft, /data-pdf-view[^>]*hidden>View PDF preview/);
assert.match(draft, /data-pdf-download hidden>Download preview PDF/);
assert.match(draft, /format=preview-engine/);
assert.equal((await request(copyright + "&format=preview-template")).status, 403);
assert.equal((await request(copyright + "&format=unrecognized", { headers: ownerHeaders })).status, 404);
assert.match(draft, /Approve sandbox draft for client signing/);
assert.match(draft, /Prepare unsigned draft PDF/);
assert.doesNotMatch(draft, /Unapproved extras|signer-ack/);
const draftCsrf = draft.match(/data-csrf="([0-9.a-f]+)"/)?.[1];
assert.ok(draftCsrf);
const approveCopyright = (token, originHeader = origin, owner = jwt) => request(copyright, {
  method:"POST",headers:{Origin:originHeader,"Content-Type":"application/json",
    "Cf-Access-Jwt-Assertion":owner},body:JSON.stringify({decision:"approve",csrf:token})
});
assert.equal((await approveCopyright(draftCsrf,origin,"missing-session")).status,403);
assert.equal((await approveCopyright(draftCsrf,"https://example.invalid")).status,403);
assert.equal((await approveCopyright(draftCsrf,"null")).status,403);
assert.equal((await approveCopyright("bogus")).status,403);
assert.deepEqual(await (await approveCopyright(draftCsrf)).json(),{approved:true,revision:1});
assert.deepEqual(await (await approveCopyright(draftCsrf)).json(),{approved:true,revision:1});
const approved = db.prepare("SELECT draft_sha256,draft_json,approved_by FROM journey_sandbox_copyright_approval_versions WHERE order_id=1").get();
assert.equal(approved.approved_by,email);
assert.equal(approved.draft_sha256,fixture(approved.draft_json));
assert.equal(JSON.parse(approved.draft_json).paymentEvidenceSha256,sealed.provider_id);
assert.equal(JSON.parse(approved.draft_json).asanaTaskGid,asaParent);
assert.equal(db.prepare("SELECT COUNT(*) AS count FROM journey_sandbox_copyright_approval_versions").get().count,1);
assert.match(await (await copyrightReview()).text(),/Owner approval recorded for revision 1/);
const priorDraft=JSON.stringify({...JSON.parse(approved.draft_json),
  templateSha256:"ef7e30720688559d37132971ebb68928e9fccd57ae0631c55091deb7eba975e0"});
db.prepare("INSERT INTO journey_sandbox_copyright_approvals VALUES (1,1,?,?,?,?,?)")
  .run(iid,fixture(priorDraft),priorDraft,email,dt(1));
db.prepare("DELETE FROM journey_sandbox_copyright_approval_versions WHERE order_id=1").run();
assert.match(await (await copyrightReview()).text(),/Review and approve the corrected PDF/);
assert.deepEqual(await (await approveCopyright(draftCsrf)).json(),{approved:true,revision:1});
assert.equal(db.prepare("SELECT draft_sha256 FROM journey_sandbox_copyright_approvals WHERE order_id=1").get().draft_sha256,fixture(priorDraft));
const originalQuote=db.prepare("SELECT snapshot_json FROM journey_sandbox_invoice_reviews WHERE order_id=1").get().snapshot_json;
const staleQuote=JSON.parse(originalQuote);
staleQuote.lines[0].name="Changed scope";
db.prepare("UPDATE journey_sandbox_invoice_reviews SET snapshot_json=? WHERE order_id=1").run(JSON.stringify(staleQuote));
assert.match(await (await copyrightReview()).text(),/A new revision is required/);
assert.equal((await approveCopyright(draftCsrf)).status,403);
assert.equal(db.prepare("SELECT draft_sha256 FROM journey_sandbox_copyright_approval_versions WHERE order_id=1").get().draft_sha256,approved.draft_sha256);
db.prepare("UPDATE journey_sandbox_invoice_reviews SET snapshot_json=? WHERE order_id=1").run(originalQuote);
assert.ok(outbound.every(([host]) => ["api-m.sandbox.paypal.com", "app.asana.com"].includes(host)));

Object.assign(env, {
  JOURNEY_ENABLE_SANDBOX_PAYMENT_VERIFIED_NOTICE: "true",
  RESEND_API_KEY: "fictional-resend-key",
  RESEND_FROM: "sandbox@example.invalid",
});
assert.equal((await verify()).paymentNotice, "accepted");
assert.equal((await verify()).paymentNotice, "accepted");
assert.equal(paidNoticePosts, 1);
const paidNotice = JSON.stringify({type:"email.delivered",created_at:dt(1),data:{
  to:["delivered@resend.dev"],subject:"[SANDBOX TEST] Payment verified — "+po,email_id:paidNoticeId,
}});
const paidEventId = "msg_fictionalPaidNotice";
const paidNoticeSignature = createHmac("sha256", secret)
  .update(paidEventId+"."+resendStamp+"."+paidNotice).digest("base64");
const deliverPaidNotice = () => request("/webhooks/project-journey/resend",{
  method:"POST", headers:{"Content-Type":"application/json","svix-id":paidEventId,
    "svix-timestamp":resendStamp,"svix-signature":"v1,"+paidNoticeSignature},body:paidNotice,
});
assert.equal((await deliverPaidNotice()).status, 200);
assert.equal((await deliverPaidNotice()).status, 200);
assert.equal(db.prepare("SELECT COUNT(*) AS count FROM journey_provider_events WHERE event_type='sandbox.payment-verified.email.delivered' AND outcome='verified'").get().count,1);

const clientPath="/__private/copyright-sign?po="+po;
const ownerSigningPath="/__private/copyright-countersign?po="+po;
const clientClaim=[encode({alg:"RS256",kid:"test-key"}),encode({
  iss:issuer,aud:"sandbox-client-signing",email:clientEmail,exp:Math.floor(now/1000)+240,
})].join(".");
const clientHeaders={...ownerHeaders,"Cf-Access-Jwt-Assertion":
  clientClaim+"."+sign("RSA-SHA256",Buffer.from(clientClaim),privateKey).toString("base64url")};
assert.equal((await request(clientPath,{headers:clientHeaders})).status,404);
Object.assign(env,{
  JOURNEY_ENABLE_SANDBOX_COPYRIGHT_SIGNING:"true",
  JOURNEY_SANDBOX_COPYRIGHT_PO:po,
  JOURNEY_SANDBOX_COPYRIGHT_CLIENT_AUD:"sandbox-client-signing",
  JOURNEY_SANDBOX_COPYRIGHT_OWNER_AUD:"sandbox-owner-signing",
  JOURNEY_SANDBOX_COPYRIGHT_CLIENT_EMAIL:clientEmail,
  JOURNEY_SECOND_OWNER_EMAIL:clientEmail,
});
const ownerSigningClaim=[encode({alg:"RS256",kid:"test-key"}),encode({
  iss:issuer,aud:"sandbox-owner-signing",email,exp:Math.floor(now/1000)+240,
})].join(".");
const ownerSigningHeaders={...ownerHeaders,"Cf-Access-Jwt-Assertion":
  ownerSigningClaim+"."+sign("RSA-SHA256",Buffer.from(ownerSigningClaim),privateKey).toString("base64url")};
const getSigning=(path,headers=ownerSigningHeaders)=>request(path,{headers});
const signingCsrf=async (path,action,headers)=>{
  const page=await getSigning(path,headers);
  assert.equal(page.status,200);
  const token=(await page.text()).match(new RegExp('"'+action+'","([0-9.abcdef]+)"'))?.[1];
  assert.ok(token);
  return token;
};
const signingPost=(path,headers,body)=>request(path,{method:"POST",headers,body:JSON.stringify(body)});
assert.equal((await getSigning(clientPath,ownerHeaders)).status,403);
assert.equal((await getSigning(ownerSigningPath,ownerHeaders)).status,403);
assert.equal((await getSigning(ownerSigningPath,clientHeaders)).status,403);
const backupOwnerClaim=[encode({alg:"RS256",kid:"test-key"}),encode({
  iss:issuer,aud:"sandbox-owner",email:clientEmail,exp:Math.floor(now/1000)+240,
})].join(".");
const backupOwnerHeaders={...ownerHeaders,"Cf-Access-Jwt-Assertion":
  backupOwnerClaim+"."+sign("RSA-SHA256",Buffer.from(backupOwnerClaim),privateKey).toString("base64url")};
assert.equal((await getSigning(ownerSigningPath,backupOwnerHeaders)).status,403);
assert.equal((await getSigning(copyright,backupOwnerHeaders)).status,200);
assert.equal((await getSigning(clientPath,clientHeaders)).status,403);
assert.equal((await getSigning(clientPath.replace(po,"SBDD-2026-0000099"),clientHeaders)).status,404);
const inviteCsrf=await signingCsrf(ownerSigningPath,"invite");
const inviteAction={action:"invite",csrf:inviteCsrf};
assert.equal((await signingPost(ownerSigningPath,{...ownerSigningHeaders,Origin:"https://example.test"},inviteAction)).status,403);
assert.equal((await signingPost(ownerSigningPath,ownerSigningHeaders,inviteAction)).status,200);
assert.equal((await signingPost(ownerSigningPath,ownerSigningHeaders,inviteAction)).status,200);
assert.equal(signingNotices.length,1);
assert.deepEqual(signingNotices[0].to,[clientEmail]);
assert.ok(signingNotices[0].html.includes(clientPath));
assert.equal((await signingPost(ownerSigningPath,ownerSigningHeaders,{action:"sign",csrf:inviteCsrf})).status,409);
const deliveredSigningNotice=async (messageId,to,subject,eventId)=>{
  const payload=JSON.stringify({type:"email.delivered",data:{email_id:messageId,to:[to],subject}});
  const signature=createHmac("sha256",secret).update(eventId+"."+resendStamp+"."+payload).digest("base64");
  return request("/webhooks/project-journey/resend",{method:"POST",headers:{"Content-Type":"application/json",
    "svix-id":eventId,"svix-timestamp":resendStamp,"svix-signature":"v1,"+signature},body:payload});
};
assert.equal((await deliveredSigningNotice(inviteId,clientEmail,signingNotices[0].subject,"msg_fictionalSigningInvite")).status,200);
assert.ok(db.prepare("SELECT invite_delivered_at FROM journey_sandbox_copyright_signing").get().invite_delivered_at);
const clientCsrf=await signingCsrf(clientPath,"sign",clientHeaders);
const draw={action:"sign",csrf:clientCsrf,name:"Fictional Client",consent:true,strokes:[[[10,10],[40,50],[80,30]]]};
assert.equal((await signingPost(clientPath,clientHeaders,{...draw,consent:false})).status,400);
assert.equal((await signingPost(clientPath,clientHeaders,{...draw,strokes:[[[10,10],[10,10]]]})).status,400);
assert.equal((await signingPost(clientPath,ownerHeaders,draw)).status,403);

// The real pinned artwork is kept in private R2. Supply a local copy to rehearse the full PDF cycle.
if(process.env.SANDBOX_COPYRIGHT_TEST_TEMPLATE){
  const template=readFileSync(process.env.SANDBOX_COPYRIGHT_TEST_TEMPLATE);
  const zipEngine=readFileSync(new URL("./vendor/zip-core.worker.mjs",import.meta.url));
  const files=new Map([["sandbox/templates/copyright-transfer-c23a2a52.pdf",template],
    ["sandbox/templates/zip-core-2.8.15-a4ead19d.mjs",zipEngine]]);
  env.JOURNEY_PRIVATE_AGREEMENTS={
    get:async key=>{
      const bytes=files.get(key);
      return bytes?{size:bytes.length,arrayBuffer:async()=>Uint8Array.from(bytes).buffer}:null;
    },
    put:async (key,bytes)=>files.set(key,bytes)
  };
  const readPdf=async (path,headers)=>{
    const pdf=await getSigning(path+"&format=copy",headers);
    assert.equal(pdf.status,200);
    return Buffer.from(await pdf.arrayBuffer());
  };
  const clientCopy=await readPdf(clientPath,clientHeaders);
  assert.equal((await signingPost(clientPath,clientHeaders,draw)).status,200);
  assert.equal((await signingPost(clientPath,clientHeaders,draw)).status,200);
  const savedClient=JSON.parse(db.prepare("SELECT client_signature FROM journey_sandbox_copyright_signing").get().client_signature);
  assert.equal(savedClient.copySha256,fixture(clientCopy));
  assert.equal(savedClient.actor,clientEmail);
  assert.deepEqual(signingNotices[1].to,[email]);
  assert.ok(signingNotices[1].html.includes(ownerSigningPath));
  assert.equal(signingNotices.length,2);
  assert.equal((await deliveredSigningNotice(ownerNoticeId,email,signingNotices[1].subject,"msg_fictionalCountersignNotice")).status,200);
  const ownerCopy=await readPdf(ownerSigningPath,ownerSigningHeaders);
  assert.notDeepEqual(ownerCopy,clientCopy);
  const ownerSign={...draw,name:"Fictional Owner",csrf:await signingCsrf(ownerSigningPath,"sign")};
  assert.equal((await signingPost(ownerSigningPath,ownerSigningHeaders,ownerSign)).status,200);
  const final=db.prepare("SELECT * FROM journey_sandbox_copyright_signing").get();
  assert.equal(JSON.parse(final.owner_signature).copySha256,fixture(ownerCopy));
  assert.ok(final.countersign_delivered_at);
  assert.equal(final.asana_completed,1);
  const filed=db.prepare("SELECT * FROM journey_agreement_evidence WHERE agreement_kind='section_4'").get();
  const finalCopy=await readPdf(ownerSigningPath,ownerSigningHeaders);
  assert.equal(finalCopy.subarray(0,5).toString(),"%PDF-");
  assert.equal(filed.document_sha256,fixture(finalCopy));
  assert.equal(filed.private_document_ref,final.final_ref);
  assert.match(await (await getSigning(ownerSigningPath)).text(),/Both signatures are saved/);
  if(process.env.SANDBOX_COPYRIGHT_TEST_LEGACY_RELEASE){
    db.prepare("UPDATE journey_orders SET stage='delivery' WHERE id=1").run();
    db.prepare("INSERT INTO journey_sandbox_project_closeout "+
      "(order_id,revision,agreement_sha256,archive_sha256,archive_ref,prepared_at,notice_id,notice_delivered_at) "+
      "VALUES (1,1,?,?,?,?,?,?)").run(final.final_sha256,fixture("old unencrypted ZIP"),"sandbox/legacy.zip",
        dt(60),"75555555-0555-4555-8555-555555555555",dt(45));
  }
  const intakePage=await (await getSigning(ownerSigningPath)).text();
  assert.match(intakePage,/File signed agreements/);
  assert.doesNotMatch(intakePage,/Release sandbox delivery package/);
  const intakeCsrf=intakePage.match(/format=file-intake-agreements","([0-9.abcdef]+)"/)?.[1];
  assert.ok(intakeCsrf);
  assert.equal((await signingPost(ownerSigningPath,ownerSigningHeaders,{action:"release",csrf:intakeCsrf})).status,409);
  const intakeForm=new FormData();
  intakeForm.set("csrf",intakeCsrf);
  intakeForm.set("attestation","reviewed");
  const makeFixturePdf=async title=>{
    const doc=await pdf.PDFDocument.create();
    doc.addPage().drawText(title);
    return new Blob([await doc.save()],{type:"application/pdf"});
  };
  const customerPdf=await makeFixturePdf("Fictional Customer Agreement");
  const liabilityPdf=await makeFixturePdf("Fictional Liability Acknowledgment");
  intakeForm.set("customer-agreement",customerPdf,"signed-customer-test.pdf");
  intakeForm.set("liability-acknowledgment",liabilityPdf,"signed-liability-test.pdf");
  const intakeUpload=(headers,body=intakeForm)=>request(ownerSigningPath+"&format=file-intake-agreements",{
    method:"POST",headers:{Origin:origin,"Cf-Access-Jwt-Assertion":headers["Cf-Access-Jwt-Assertion"]},body});
  assert.equal((await intakeUpload(clientHeaders)).status,403);
  assert.equal((await intakeUpload(ownerSigningHeaders)).status,200);
  assert.equal((await intakeUpload(ownerSigningHeaders)).status,200);
  const initial=db.prepare("SELECT * FROM journey_sandbox_signed_intake_agreements").get();
  assert.equal(initial.customer_agreement_sha256,fixture(Buffer.from(await customerPdf.arrayBuffer())));
  assert.equal(initial.liability_acknowledgment_sha256,fixture(Buffer.from(await liabilityPdf.arrayBuffer())));
  assert.equal((await getSigning(clientPath+"&format=customer-agreement",clientHeaders)).status,404);
  for(const document of ["customer-agreement","liability-acknowledgment"]){
    const download=await getSigning(ownerSigningPath+"&format="+document,ownerSigningHeaders);
    assert.equal(download.status,200);
    assert.match(download.headers.get("Content-Disposition"),/^attachment/);
    const preview=await getSigning(ownerSigningPath+"&format="+document+"&preview=1",ownerSigningHeaders);
    assert.equal(preview.status,200);
    assert.match(preview.headers.get("Content-Disposition"),/^inline/);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()),Buffer.from(await preview.arrayBuffer()));
  }
  assert.equal((await getSigning(clientPath+"&format=delivery",clientHeaders)).status,404);
  const releaseCsrf=await signingCsrf(ownerSigningPath,"release");
  const releaseAction={action:"release",csrf:releaseCsrf};
  assert.equal((await signingPost(ownerSigningPath,ownerSigningHeaders,releaseAction)).status,200);
  assert.equal((await signingPost(ownerSigningPath,ownerSigningHeaders,releaseAction)).status,200);
  assert.equal(signingNotices.length,3);
  assert.deepEqual(signingNotices[2].to,[clientEmail]);
  assert.equal(db.prepare("SELECT stage FROM journey_orders WHERE id=1").get().stage,"delivery");
  assert.equal((await signingPost(ownerSigningPath,ownerSigningHeaders,{action:"confirm-delivery",csrf:releaseCsrf})).status,409);
  assert.equal((await deliveredSigningNotice(deliveryNoticeId,clientEmail,signingNotices[2].subject,"msg_fictionalDeliveryNotice")).status,200);
  const delivered=await getSigning(clientPath+"&format=delivery",clientHeaders);
  assert.equal(delivered.status,200);
  assert.equal(delivered.headers.get("Content-Type"),"application/zip");
  const archive=Buffer.from(await delivered.arrayBuffer());
  const unlockPage=await (await getSigning(clientPath,clientHeaders)).text();
  assert.match(unlockPage,/Unlock files in browser/);
  assert.match(unlockPage,/format=delivery-engine/);
  const engine=await getSigning(clientPath+"&format=delivery-engine",clientHeaders);
  assert.equal(engine.status,200);
  assert.deepEqual(Buffer.from(await engine.arrayBuffer()),zipEngine);
  assert.equal((await getSigning(ownerSigningPath+"&format=delivery-engine",ownerSigningHeaders)).status,200);
  const opened=await openSandboxDeliveryArchive(zip,archive,po,po);
  await assert.rejects(openSandboxDeliveryArchive(zip,archive,"wrong-password",po),/password/i);
  await assert.rejects(openSandboxDeliveryArchive(zip,archive,po,"SBDD-2026-0000099"),/manifest/i);
  const reader=new zip.ZipReader(new zip.Uint8ArrayReader(archive),{useWebWorkers:false});
  const zipFiles=await reader.getEntries();
  assert.ok(zipFiles.every(file=>file.encrypted));
  await assert.rejects(zipFiles[0].getData(new zip.Uint8ArrayWriter(),{password:"wrong-password"}),/password/i);
  const entries=new Map();
  for(const file of zipFiles)entries.set(file.filename,Buffer.from(await file.getData(new zip.Uint8ArrayWriter(),{password:po})));
  await reader.close();
  assert.deepEqual(entries.get("signed-copyright-agreement.pdf"),finalCopy);
  const manifest=JSON.parse(entries.get("manifest.json"));
  assert.equal(manifest.purchaseOrder,po);
  for(const file of manifest.files)assert.equal(file.sha256,fixture(entries.get(file.name)));
  assert.equal(deliveryTask,undefined);
  const downloadCsrf=await signingCsrf(clientPath,"verify-download",clientHeaders);
  const receipt=entries.get("download-receipt.txt").toString().trim();
  assert.equal(opened.receipt,receipt);
  assert.deepEqual(Buffer.from(opened.files[0].file),finalCopy);
  assert.equal((await signingPost(clientPath,clientHeaders,{action:"verify-download",csrf:downloadCsrf,receipt:"bad"})).status,400);
  assert.equal((await signingPost(clientPath,clientHeaders,{action:"verify-download",csrf:downloadCsrf,receipt})).status,200);
  assert.equal(db.prepare("SELECT receipt_sha256 FROM journey_sandbox_delivery_download_evidence").get().receipt_sha256,fixture(receipt));
  if(process.env.SANDBOX_COPYRIGHT_TEST_LEGACY_RELEASE)
    assert.equal(db.prepare("SELECT prior_archive_sha256 FROM journey_sandbox_delivery_download_evidence").get().prior_archive_sha256,
      fixture("old unencrypted ZIP"));
  assert.equal(deliveryTask.gid,"2020");
  assert.deepEqual(signingNotices[3].to,[email]);
  assert.equal((await deliveredSigningNotice(downloadNoticeId,email,signingNotices[3].subject,"msg_fictionalDownloadNotice")).status,200);
  assert.equal((await signingPost(ownerSigningPath,clientHeaders,{action:"confirm-delivery",csrf:clientCsrf})).status,403);
  const confirmCsrf=await signingCsrf(ownerSigningPath,"confirm-delivery");
  const confirmAction={action:"confirm-delivery",csrf:confirmCsrf};
  assert.equal((await signingPost(ownerSigningPath,ownerSigningHeaders,confirmAction)).status,200);
  assert.equal((await signingPost(ownerSigningPath,ownerSigningHeaders,confirmAction)).status,200);
  assert.equal(db.prepare("SELECT stage FROM journey_orders WHERE id=1").get().stage,"completed");
  assert.deepEqual(completedTasks,["1010",asaReview,"2020",asaParent]);
  const finance=db.prepare("SELECT * FROM journey_sandbox_paid_financial_records").get();
  assert.equal(finance.invoice_id,iid);
  assert.equal(finance.evidence_sha256,sealed.provider_id);
  const paymentArtifacts=JSON.parse(finance.artifacts_json);
  for(const document of ["paid-invoice","receipt"]){
    const response=await getSigning(ownerSigningPath+"&format="+document);
    assert.equal(response.status,200);
    assert.match(response.headers.get("Content-Disposition"),/^attachment/);
    const bytes=Buffer.from(await response.arrayBuffer());
    assert.equal(bytes.subarray(0,5).toString(),"%PDF-");
    assert.equal(paymentArtifacts[document].sha256,fixture(bytes));
    const preview=await getSigning(ownerSigningPath+"&format="+document+"&preview=1");
    assert.match(preview.headers.get("Content-Disposition"),/^inline/);
    assert.deepEqual(Buffer.from(await preview.arrayBuffer()),bytes);
    assert.equal((await getSigning(clientPath+"&format="+document,clientHeaders)).status,404);
  }
  const ownerHistory=await (await getSigning(ownerSigningPath)).text();
  assert.match(ownerHistory,/id="file-history"/);
  assert.match(ownerHistory,/aria-label="Preview Payment receipt"/);
  assert.match(ownerHistory,/Download ZIP/);
  const copyrightDownload=await getSigning(ownerSigningPath+"&format=copy&download=1");
  assert.match(copyrightDownload.headers.get("Content-Disposition"),/^attachment/);
  assert.deepEqual(Buffer.from(await copyrightDownload.arrayBuffer()),finalCopy);
  assert.doesNotMatch(await (await getSigning(clientPath,clientHeaders)).text(),/id="file-history"/);
  assert.equal(paymentArtifacts["paypal-source"].sha256,fixture(files.get(paymentArtifacts["paypal-source"].ref)));
  assert.equal(db.prepare("SELECT archive_sha256 FROM journey_sandbox_project_closeout").get().archive_sha256,fixture(archive));
  assert.match(await (await getSigning(ownerSigningPath)).text(),/project and Asana closeout are complete/);
  const tracker=await request("/__private/project-tracking/lookup",{
    method:"POST",headers:ownerHeaders,body:JSON.stringify({purchaseOrder:po})});
  assert.equal((await tracker.json()).stage,"completed");
  assert.equal((await request(payPath,{
    method:"POST",headers:ownerHeaders,body:JSON.stringify({action:"publish",csrf})
  })).status,409);
  // The following PayPal test isolates scheduled invoice behavior from closeout.
  db.prepare("UPDATE journey_orders SET stage='invoice' WHERE id=1").run();
  delete env.JOURNEY_PRIVATE_AGREEMENTS;
}
delete env.JOURNEY_ENABLE_SANDBOX_COPYRIGHT_SIGNING;
delete env.JOURNEY_SECOND_OWNER_EMAIL;

const paidInvoice = providerInvoice;
providerInvoice = { ...paypalBase, status: "SCHEDULED", amount: usd("915.00"), detail: { ...paidInvoice.detail, invoice_date: "2026-12-06" } };
const publication = await request(payPath, {
  method: "POST", headers: ownerHeaders, body: JSON.stringify({ action: "publish", csrf }),
});
assert.equal(publication.status, 202);
assert.deepEqual(await publication.json(), {
  invoiceId: iid, status: "awaiting-paypal", providerStatus: "SCHEDULED", invoiceDate: "2026-12-06",
});
assert.ok(!outbound.some(([, path]) => path.endsWith("/send")));
providerInvoice = paidInvoice;

const fixturePath = "/__private/project-tracking/delivery-fixture";
const legacy = await (await request(fixturePath, { headers: ownerHeaders })).json();
assert.equal(legacy.purchaseOrder, po);
db.prepare("INSERT INTO journey_orders (id,purchase_order,submission_key,client_name,client_email) VALUES (22,?,?,?,?)")
  .run("SBDD-2026-0000022", fixture("sbdd-project-journey-asana-smoke-v1"), "Fictional Project Journey test", recipient);
db.prepare("INSERT INTO journey_sandbox_invoice_reviews SELECT 22, 'SBDD-2026-0000022', snapshot_json, created_at FROM journey_sandbox_invoice_reviews WHERE order_id=1")
  .run();
env.JOURNEY_SANDBOX_INVOICE_DELIVERY_RUN = "countersign-rehearsal";
const fresh = await (await request(fixturePath, { headers: ownerHeaders })).json();
assert.equal(fresh.purchaseOrder, null);
const prepare = (csrf) => request(fixturePath, {
  method: "POST", headers: ownerHeaders, body: JSON.stringify({ csrf }),
});
assert.equal((await prepare(legacy.csrf)).status, 403);
const newRun = await (await prepare(fresh.csrf)).json();
assert.match(newRun.purchaseOrder, /^SBDD-\d{4}-\d{7}$/);
assert.notEqual(newRun.purchaseOrder, po);
assert.deepEqual(await (await prepare(fresh.csrf)).json(), newRun);
const currentPayment = await (await request(payPath, { headers: ownerHeaders })).json();
assert.equal(currentPayment.invoiceId, null);
const staleVerify = await request(payPath, {
  method: "POST", headers: ownerHeaders, body: JSON.stringify({ action: "verify", csrf }),
});
assert.equal(staleVerify.status, 403);
assert.equal(db.prepare("SELECT COUNT(*) AS count FROM journey_verified_payment_ledger").get().count, 1);
delete env.JOURNEY_SANDBOX_INVOICE_DELIVERY_RUN;
assert.equal((await (await request(fixturePath, { headers: ownerHeaders })).json()).purchaseOrder, po);

env.JOURNEY_SANDBOX_INVOICE_DELIVERY_RUN = "full-chart-rehearsal";
env.JOURNEY_ENABLE_AGREEMENT_DRAFTS = "true";
const newFixture = await (await request(fixturePath, { headers: ownerHeaders })).json();
const fullRun = await (await prepare(newFixture.csrf)).json();
assert.equal(fullRun.full, true);
assert.equal(fullRun.ready, false);
assert.notEqual(fullRun.purchaseOrder, newRun.purchaseOrder);
const approvalPath = "/__private/project-tracking/approval?run=delivery";
const invoiceReviewPath = "/__private/project-tracking/invoice-review?run=delivery";
const read = async path => (await request(path, { headers: ownerHeaders })).json();
const write = async (path, data) => request(path, {
  method: "POST", headers: ownerHeaders, body: JSON.stringify(data),
});
const lookup = async () => (await write("/__private/project-tracking/lookup", { purchaseOrder: fullRun.purchaseOrder })).json();
assert.equal((await lookup()).stage, "request");
assert.equal((await request(payPath, { headers: ownerHeaders })).status, 409);
assert.equal((await read(invoiceReviewPath)).ready, false);
const start = await read(approvalPath);
assert.equal(start.stage, "request");
assert.equal(start.next.step, "start-agreement");
assert.equal((await write(approvalPath, { csrf: start.csrf, step: start.next.step })).status, 200);
assert.equal((await lookup()).stage, "agreement");
for (const expected of ["sandbox-owner-agreement-signed","sandbox-client-agreement-signed","sandbox-agreement-approved"]) {
  const step = await read(approvalPath);
  assert.equal(step.next.step, expected);
  assert.equal((await write(approvalPath, { csrf: step.csrf, step: expected })).status, 200);
}
assert.equal((await lookup()).stage, "design");
const review = await read(invoiceReviewPath);
assert.equal(review.ready, true);
assert.equal((await write(invoiceReviewPath, { csrf: review.csrf })).status, 200);
assert.equal((await lookup()).stage, "invoice");
assert.equal((await read(payPath)).invoiceId, null);
assert.equal((await prepare(newFixture.csrf).then(r=>r.json())).ready, true);
assert.equal(db.prepare("SELECT COUNT(*) AS count FROM journey_verified_payment_ledger").get().count, 1);
console.log(
  "Signed delivery, verified checkout with gratuity, one gross ledger entry, and the Section 4 gate passed.",
);

delete env.JOURNEY_SANDBOX_INVOICE_DELIVERY_RUN;
env.JOURNEY_ENABLE_SANDBOX_COPYRIGHT_SIGNING="true";
env.JOURNEY_ENABLE_SANDBOX_INTAKE_PDFS="true";
const rehearsalR2=new Map();
env.JOURNEY_PRIVATE_AGREEMENTS={
  get:async key=>{
    const bytes=rehearsalR2.get(key);
    return bytes?{size:bytes.length,arrayBuffer:async()=>Uint8Array.from(bytes).buffer}:null;
  },
  put:async (key,bytes)=>rehearsalR2.set(key,Uint8Array.from(bytes))
};

for(const kind of ["customer-agreement","liability-acknowledgment"]){
  db.prepare("INSERT INTO journey_agreement_drafts VALUES (1,1,?,?,?,?)")
    .run(kind,"sandbox",JSON.stringify({purchaseOrder:po,revision:1,services:[{name:"Fictional web design",quantity:1}]}),dt(50));
}
const intakeOwner=ownerSigningPath+"&flow=intake", intakeClient=clientPath+"&flow=intake";
const intakeStatus=async(path,headers)=>await (await getSigning(path,headers)).text();
const tokenOn=text=>text.match(/const p=\{csrf:"([0-9a-f.]+)"/)?.[1];
const ownerIntakeHtml=await intakeStatus(intakeOwner,ownerSigningHeaders);
const ownerIntakeCsrf=tokenOn(ownerIntakeHtml);
assert.ok(ownerIntakeCsrf,ownerIntakeHtml.slice(0,500));
assert.match(ownerIntakeHtml,/Preview draft PDF/);
assert.match(await intakeStatus(intakeClient,clientHeaders),/The owner must sign first/);
assert.equal((await getSigning(intakeClient+"&format=customer-agreement&copy=draft",clientHeaders)).status,403);
assert.equal((await getSigning(intakeOwner,clientHeaders)).status,403);
assert.equal((await getSigning(intakeOwner.replace(po,"SBDD-2026-0000099"),ownerSigningHeaders)).status,404);
const beforeSign=await getSigning(intakeOwner+"&format=customer-agreement&copy=draft",ownerSigningHeaders);
assert.equal(beforeSign.status,200);
assert.match(beforeSign.headers.get("Content-Disposition"),/^inline;/);
assert.ok((await pdf.PDFDocument.load(await beforeSign.arrayBuffer())).getPageCount()>=1);
assert.equal((await getSigning(intakeOwner+"&format=customer-agreement",ownerSigningHeaders)).status,409);
const intakeOwnerForm={action:"sign",name:"Fictional Studio",consent:true,csrf:ownerIntakeCsrf};
assert.equal((await signingPost(intakeOwner,ownerSigningHeaders,{...intakeOwnerForm,consent:false})).status,400);
assert.equal((await signingPost(intakeOwner,{...ownerSigningHeaders,Origin:"https://example.test"},intakeOwnerForm)).status,403);
assert.equal((await signingPost(intakeOwner,ownerSigningHeaders,intakeOwnerForm)).status,200);
assert.equal((await signingPost(intakeOwner,ownerSigningHeaders,intakeOwnerForm)).status,200);
assert.equal((await signingPost(intakeOwner,ownerSigningHeaders,{...intakeOwnerForm,name:"Another Owner"})).status,409);
const clientIntakeCsrf=tokenOn(await intakeStatus(intakeClient,clientHeaders));
assert.ok(clientIntakeCsrf);
const clientIntakeForm={action:"sign",name:"Fictional Client",consent:true,csrf:clientIntakeCsrf};
assert.equal((await signingPost(intakeClient,clientHeaders,clientIntakeForm)).status,200);
assert.equal((await signingPost(intakeClient,clientHeaders,clientIntakeForm)).status,200);
const recordedIntake=db.prepare("SELECT * FROM journey_sandbox_intake_pdfs ORDER BY template_id").all();
assert.equal(recordedIntake.length,2);
assert.notEqual(recordedIntake[0].document_sha256,recordedIntake[1].document_sha256);
for(const row of recordedIntake){
  assert.ok(row.document_ref.includes(po+"/intake-revision-1/"));
  const dl=await getSigning(intakeOwner+"&format="+row.template_id,ownerSigningHeaders);
  const preview=await getSigning(intakeClient+"&format="+row.template_id+"&preview=1",clientHeaders);
  assert.equal(dl.status,200);
  assert.equal(preview.status,200);
  assert.match(dl.headers.get("Content-Disposition"),/^attachment;/);
  assert.match(preview.headers.get("Content-Disposition"),/^inline;/);
  assert.equal(fixture(Buffer.from(await dl.arrayBuffer())),row.document_sha256);
  assert.equal(fixture(Buffer.from(await preview.arrayBuffer())),row.document_sha256);
}
assert.equal(db.prepare("SELECT COUNT(*) AS count FROM journey_verified_payment_ledger").get().count,1);
assert.equal(db.prepare("SELECT COUNT(*) AS count FROM journey_sandbox_intake_signatures").get().count,2);
console.log("Sandbox intake: owner-first signing, replay, and same-PO signed PDF downloads passed.");

const rehearsal="/__private/agreement-forms?flow=request-rehearsal";
const oldFetch=globalThis.fetch;
const requestTasks=[];
const newRequestGid="99925";
const challengeResponse=(token)=>({success:true,hostname:new URL(origin).hostname,
  action:token==="wrong-action"?"wrong":"request_sandbox"});
globalThis.fetch=async(url,opts)=>{
  const path=new URL(url);
  if(path.host==="challenges.cloudflare.com"){
    assert.equal(opts.body.get("secret"),"isolated-turnstile-secret");
    return Response.json(challengeResponse(opts.body.get("response")));
  }
  if(path.host==="app.asana.com"&&opts?.method==="POST"&&path.pathname==="/api/1.0/tasks"){
    const work=JSON.parse(opts.body).data;
    assert.match(work.name,/^\[SANDBOX TEST\] New Project \| SBDD-20\d\d-[1-9]\d{6}$/);
    assert.equal(work.memberships[0].project,asaProject);
    assert.doesNotMatch(work.notes,/example\.invalid|Fictional website Request rehearsal/);
    requestTasks.push(work);
    return Response.json({data:{gid:newRequestGid}},{status:201});
  }
  if(["api.resend.com","api-m.sandbox.paypal.com"].includes(path.host))assert.fail("No notification or payment from rehearsal");
  return oldFetch(url,opts);
};
db.exec("CREATE TABLE IF NOT EXISTS journey_access_attempts(key_hash TEXT PRIMARY KEY,next_allowed_at TEXT,last_requested_at TEXT)");
Object.assign(env,{JOURNEY_ENABLE_SANDBOX_WEBSITE_REQUEST:"true",JOURNEY_WEBSITE_REQUEST_SITEKEY:"isolated-widget-guard",
  JOURNEY_WEBSITE_REQUEST_TURNSTILE_SECRET:"isolated-turnstile-secret",JOURNEY_WEBSITE_REQUEST_REHEARSAL_KEY:"b429e145-bd6c-4c19-9436-e49fa92eb0f2"});
const newTest=await request(rehearsal,{headers:ownerHeaders});
assert.equal(newTest.status,200);
const newCsrf=(await newTest.text()).match(/JSON\.stringify\(\{csrf:"([0-9a-f.]+)"/)?.[1];
assert.ok(newCsrf);
const sendRehearsal=(turnstileToken,headers=ownerHeaders)=>request(rehearsal,{method:"POST",headers,
  body:JSON.stringify({csrf:newCsrf,turnstileToken})});
assert.equal((await sendRehearsal("valid",clientHeaders)).status,403);
assert.equal((await sendRehearsal("wrong-action")).status,403);
db.exec("DELETE FROM journey_access_attempts");
const accept=await sendRehearsal("first");
assert.equal(accept.status,202);
const fixtureRequest=await accept.json();
assert.match(fixtureRequest.purchaseOrder,/^SBDD-20\d\d-[1-9]\d{6}$/);
assert.equal(fixtureRequest.asanaTask,newRequestGid);
db.exec("DELETE FROM journey_access_attempts");
assert.deepEqual(await (await sendRehearsal("fresh-replay")).json(),fixtureRequest);
assert.equal(requestTasks.length,1);
const savedRequest=db.prepare("SELECT id,stage,asana_task_gid FROM journey_orders WHERE purchase_order=?").get(fixtureRequest.purchaseOrder);
assert.equal(savedRequest.stage,"agreement");
assert.equal(savedRequest.asana_task_gid,newRequestGid);
assert.equal(db.prepare("SELECT count(*) n FROM journey_agreement_drafts WHERE order_id=?").get(savedRequest.id).n,2);
assert.equal((await request("/api/project-journey/intake",{method:"POST",headers:ownerHeaders,body:"{}"})).status,503);
assert.equal(db.prepare("SELECT COUNT(*) AS count FROM journey_verified_payment_ledger").get().count, 1);
console.log("Private website request: security challenge, randomized PO, Asana handoff and exact replay passed.");

const check="/__private/agreement-forms?flow=pricing-check";
assert.equal((await request(check,{headers:ownerHeaders})).status,404);
env.JOURNEY_ENABLE_PRIVATE_PRICING_CHECK="true";
const page=await request(check,{headers:ownerHeaders});
assert.equal(page.status,200);
assert.match(await page.text(),/data-api=""/);
assert.equal((await request(check,{headers:clientHeaders})).status,403);
assert.equal((await request(check+"&asset=pricing",{headers:clientHeaders})).status,403);
const script=await request(check+"&asset=checkout",{headers:ownerHeaders});
assert.equal(script.status,200);
assert.match(await script.text(),/Verify browser and server totals|Browser and server match/);
const dryPost=(items,headers=ownerHeaders)=>request(check,{method:"POST",headers,body:JSON.stringify({items})});
const corporate=[{item_id:"svc-corporate",quantity:1}];
assert.equal((await dryPost(corporate,{...ownerHeaders,Origin:"https://example.test"})).status,403);
const dry=await (await dryPost(corporate)).json();
assert.equal(dry.summary.laborAdjustment,624000);
assert.equal(dry.summary.dueNow,886500);
assert.equal(dry.reviewRequired,false);
const held=await (await dryPost([{item_id:"svc-single",quantity:1},{item_id:"svc-design",quantity:1}])).json();
assert.equal(held.reviewRequired,true);
assert.equal(held.approvalUrl,undefined);
assert.equal(requestTasks.length,1);
assert.equal(db.prepare("SELECT COUNT(*) AS count FROM journey_verified_payment_ledger").get().count,1);
console.log("Owner-only release checkout checks prices without creating invoices, emails or payment.");
