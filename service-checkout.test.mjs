import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import catalog from "./catalog.json" with { type: "json" };
import { priceCheckout } from "./pricing.js";
import worker from "./service-checkout-worker.js";

const db = new DatabaseSync(":memory:");
db.exec(readFileSync(new URL("./service-checkout-migrations/0001_checkout.sql", import.meta.url), "utf8"));
const checkoutDb = {
  prepare(sql) {
    const stmt = db.prepare(sql);
    return {
      bind(...args) {
        return {
          first: async () => stmt.get(...args),
          run: async () => stmt.run(...args),
          all: async () => ({ results: stmt.all(...args) })
        };
      }
    };
  }
};
const origin = "https://checkout.example";
const env = {
  CHECKOUT_DB: checkoutDb,
  CHECKOUT_ORIGIN: origin,
  CHECKOUT_RETURN_URL: origin + "/service-checkout.html",
  PAYPAL_ENVIRONMENT: "sandbox",
  PAYPAL_CLIENT_ID: "test-client",
  PAYPAL_CLIENT_SECRET: "test-secret",
  RESEND_API_KEY: "test-resend",
  RESEND_FROM: "preview@example.com",
  RESEND_TEST_RECIPIENT: "tester@example.com"
};
const requestId = crypto.randomUUID();
const orderId = "TEST-ORDER";
const captureId = "TEST-CAPTURE";
const items = [{ item_id: "svc-single", quantity: 1 }];
const mixed = [{item_id:"svc-single",quantity:1},{item_id:"svc-design",quantity:2}];
const { summary } = priceCheckout(catalog, items);
assert.equal(summary.discount, 0); // Sparkle & Save must stay off in preview.
assert.equal(summary.lines.reduce((sum, line) => sum + line.total, 0) + summary.laborAdjustment - summary.discount, summary.total);
assert.equal(summary.dueNow + summary.balance, summary.total);
assert.equal(priceCheckout(catalog, [{ item_id: "svc-design", quantity: 1 }]).summary.discount, 0);
// Regression: quote and checkout share payment calculations and explicit fees.
const branding = priceCheckout(catalog, [{ item_id: "svc-branding", quantity: 1 }]).summary;
assert.equal(branding.brandingFee, 7500);
assert.equal(branding.laborAdjustment, 14 * 6500);
assert.equal(branding.total, 106000);
assert.equal(branding.dueNow + branding.balance, branding.total);
const simpleDesign = priceCheckout(catalog, [{ item_id: "svc-design", quantity: 1 }]).summary;
assert.equal(simpleDesign.total, 18000);
assert.equal(simpleDesign.dueNow, simpleDesign.total);
assert.equal(simpleDesign.balance, 0);
const corporateWebsite = priceCheckout(catalog, [{ item_id: "svc-corporate", quantity: 1 }]).summary;
assert.equal(corporateWebsite.laborAdjustment, 96 * 6500);
assert.equal(corporateWebsite.discount, 0);
assert.equal(corporateWebsite.dueNow, 886500);
assert.equal(corporateWebsite.dueNow + corporateWebsite.balance, corporateWebsite.total);
assert.equal(summary.subtotal + summary.laborAdjustment + summary.brandingFee - summary.discount, summary.total);

assert.throws(() => priceCheckout(catalog, [{ item_id: "svc-design", quantity: 1, addon_ids: ["addon-revision", "addon-revision"] }]));

const fetchOriginal = globalThis.fetch;
const jobs = [];
let creates = 0;
let receiptAttempts = 0;
let confirmedCapture;
let acceptReceipt = false;
globalThis.fetch = async (input, options = {}) => {
  const url = new URL(input);
  if (url.host === "api.resend.com") {
    receiptAttempts += 1;
    const request = JSON.parse(options.body);
    assert.deepEqual(request.to, [env.RESEND_TEST_RECIPIENT]);
    assert.match(request.text, /Order total/);
    assert.match(request.text, /Discount/);
    assert.equal(options.headers["Idempotency-Key"], "sandbox-checkout-" + requestId);
    return Response.json(acceptReceipt ? { id: "test-email" } : {}, { status: acceptReceipt ? 200 : 503 });
  }
  assert.equal(url.host, "api-m.sandbox.paypal.com");
  if (url.pathname === "/v1/oauth2/token") return Response.json({ access_token: "sandbox-mock" });
  if (url.pathname === "/v2/checkout/orders" && options.method === "POST") {
    creates += 1;
    const order = JSON.parse(options.body);
    assert.equal(options.headers["PayPal-Request-Id"], requestId);
    assert.equal(Number(order.purchase_units[0].amount.value) * 100, summary.dueNow);
    assert.equal(order.purchase_units[0].amount.currency_code, "USD");
    assert.match(order.payment_source.paypal.experience_context.return_url, /checkout=approved/);
  } else if (url.pathname.endsWith("/capture")) {
    return Response.json({
      id: orderId, status: "COMPLETED",
      purchase_units: [{ reference_id: requestId, payments: { captures: [confirmedCapture] } }]
    });
  }
  return Response.json({
    id: orderId,
    links: [{ rel: "payer-action", href: "https://www.sandbox.paypal.com/checkoutnow?token=" + orderId }]
  });
};

function call(path, body, settings = env, callingOrigin = origin) {
  return worker.fetch(new Request("https://worker.example" + path, {
    method: "POST",
    headers: { Origin: callingOrigin, "Content-Type": "application/json" },
    body: JSON.stringify(body)
  }), settings, { waitUntil: promise => jobs.push(promise) });
}

try {
  const order = { request_id: requestId, items, expected_total: summary.total, expected_due_now: summary.dueNow };
  // Sandbox must fail closed if the preview origin and return URL disagree.
  // Requests with a missing or different origin are forbidden first.
  for (const invalidOrigin of [
    { ...env, CHECKOUT_ORIGIN: "" },
    { ...env, CHECKOUT_ORIGIN: "http://checkout.example" }
  ]) {
    assert.equal((await call("/api/checkout", order, invalidOrigin)).status, 403);
  }
  // Matching origin, but invalid backend configuration, must stay unavailable.
  for (const misconfigured of [
    { ...env, CHECKOUT_RETURN_URL: "" },
    { ...env, CHECKOUT_RETURN_URL: "https://wrong-preview.example/service-checkout.html" },
    { ...env, PAYPAL_CLIENT_SECRET: "" }
  ]) {
    assert.equal((await call("/api/checkout", order, misconfigured)).status, 503);
  }
  assert.equal((await call("/api/checkout", order, { ...env, PAYPAL_ENVIRONMENT: "live" })).status, 503);
  assert.equal((await call("/api/checkout", order, env, "https://other.example")).status, 403);
  assert.equal((await call("/api/checkout", { ...order, expected_due_now: 1 })).status, 409);
  assert.equal(creates, 0);
  const review = {request_id:crypto.randomUUID(),items:mixed,email:"fixture@example.test"};
  assert.equal((await call("/api/checkout", review)).status,503); // Missing review storage fails closed.
  db.exec(readFileSync(new URL("./custom-orders/pricing-review-schema.sql",import.meta.url),"utf8"));
  const reviewEnv={...env,PRICING_REVIEW_DB:checkoutDb,PRICING_REVIEW_ENABLE_OUTBOUND:"false"};
  const held=await call("/api/checkout",review,reviewEnv);
  assert.equal(held.status,202);
  const pending=await held.json();
  assert.equal(pending.reviewRequired,true);
  assert.equal(pending.approvalUrl,undefined);
  assert.equal((await (await call("/api/checkout",review,reviewEnv)).json()).reviewId,pending.reviewId);
  assert.equal(db.prepare("SELECT count(*) n FROM pricing_reviews").get().n,1);
  assert.equal(creates,0);
  await Promise.all(jobs.splice(0));
  assert.deepEqual((await (await call("/api/checkout", order)).json()).summary, summary);
  assert.equal((await call("/api/checkout", order)).status, 200);
  assert.equal(creates, 1);

  const payment = { request_id: requestId, order_id: orderId };
  const amount = { value: (summary.dueNow / 100).toFixed(2), currency_code: "USD" };
  for (const bad of [
    { id: captureId, status: "COMPLETED" },
    { id: captureId, status: "PENDING", amount },
    { id: captureId, status: "COMPLETED", amount: { ...amount, currency_code: "EUR" } },
    { id: captureId, status: "COMPLETED", amount: { ...amount, value: "1.00" } }
  ]) {
    confirmedCapture = bad;
    assert.equal((await call("/api/checkout/capture", payment)).status, 409);
  }
  assert.equal(receiptAttempts, 0);
  assert.equal((await call("/api/checkout/capture", { ...payment, order_id: "UNRELATED" })).status, 404);

  confirmedCapture = { id: captureId, status: "COMPLETED", amount };
  assert.equal((await (await call("/api/checkout/capture", payment)).json()).status, "captured");
  await Promise.all(jobs.splice(0));
  assert.equal(receiptAttempts, 1);
  db.exec("UPDATE sandbox_service_checkouts SET receipt_next_attempt = 0");
  acceptReceipt = true;
  worker.scheduled({}, env, { waitUntil: promise => jobs.push(promise) });
  await Promise.all(jobs.splice(0));
  assert.equal(receiptAttempts, 2);
  assert.equal(db.prepare("SELECT receipt_state FROM sandbox_service_checkouts").get().receipt_state, "sent");
  assert.equal((await call("/api/checkout/capture", payment)).status, 200);
  await Promise.all(jobs.splice(0));
  assert.equal(receiptAttempts, 2);
} finally {
  globalThis.fetch = fetchOriginal;
  db.close();
}
console.log("Sandbox checkout, price reconciliation, and receipt retry checks passed");
