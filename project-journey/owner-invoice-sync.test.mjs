import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "./project-journey-worker.mjs";

test("owner invoice review reflects current PayPal edits without approving or recording them", async t => {
  const po = "SBDD-2026-0000021";
  const invoiceId = "INV2-FICTIONAL1";
  const owner = "owner@example.test";
  const issuer = "https://access.example.test";
  const url = "https://journey-sandbox.scruffybuttdigitaldesigns.com/__private/invoice-review?po=" + po;
  const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256", modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]) };
  const keys = await crypto.subtle.generateKey(algorithm, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", keys.publicKey);
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  async function ownerHeaders(email) {
    const claims = encode({ iss: issuer, aud: ["invoice-review"], email, exp: Math.floor(Date.now()/1000)+120 });
    const unsigned = encode({ alg: "RS256", kid: "test-key" }) + "." + claims;
    const signature = await crypto.subtle.sign(algorithm, keys.privateKey, new TextEncoder().encode(unsigned));
    return { "Cf-Access-Jwt-Assertion": unsigned + "." + Buffer.from(signature).toString("base64url") };
  }

  const registered = { phase: "final", revision: 1, invoice_id: invoiceId, expected_cents: 91500, settled_at: null };
  const env = {
    JOURNEY_ACCESS_ISS: issuer,
    JOURNEY_ACCESS_AUD: "invoice-review",
    JOURNEY_ALLOWED_OWNER_EMAIL: owner,
    JOURNEY_ENABLE_PRIVATE_TEST: "true",
    JOURNEY_PAYPAL_ENVIRONMENT: "sandbox",
    JOURNEY_PAYPAL_CLIENT_ID: "fixture",
    JOURNEY_PAYPAL_CLIENT_SECRET: "fixture",
    JOURNEY_DB: {
      prepare(sql) {
        assert.match(sql, /^SELECT /);
        return { bind: () => ({
          first: async () => ({ id: 21, purchase_order: po, stage: "invoice" }),
          all: async () => ({ results: sql.includes("FROM journey_payment_invoices") ? [registered] : [] })
        }) };
      }
    }
  };
  const usd = value => ({ currency_code: "USD", value });
  let invoice = { id: invoiceId, detail: { reference: po }, status: "SCHEDULED",
    amount: usd("915.00"), due_amount: usd("915.00") };
  let invoiceLookups = 0;
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async (target, options) => {
    const endpoint = new URL(target);
    if (endpoint.origin === issuer) return Response.json({ keys: [{ ...jwk, kid: "test-key" }] });
    assert.equal(endpoint.origin, "https://api-m.sandbox.paypal.com");
    if (endpoint.pathname === "/v1/oauth2/token") return Response.json({ access_token: "sandbox-fixture" });
    assert.equal(endpoint.pathname, "/v2/invoicing/invoices/" + invoiceId);
    assert.equal(options.method ?? "GET", "GET");
    invoiceLookups++;
    return Response.json(invoice);
  };
  const request = headers => worker.fetch(new Request(url, { headers }), env);
  assert.equal((await request({})).status, 403);
  assert.equal((await request(await ownerHeaders("other@example.test"))).status, 403);
  assert.equal(invoiceLookups, 0);
  const headers = await ownerHeaders(owner);
  const first = await request(headers);
  assert.equal(first.status, 200);
  assert.match(first.headers.get("Cache-Control"), /no-store/);
  assert.match(await first.text(), /PayPal status<\/dt><dd>SCHEDULED.*PayPal invoice total<\/dt><dd>USD 915\.00/);

  invoice = { ...invoice, status: "MARKED_AS_PAID", amount: usd("823.50"), due_amount: usd("91.50"),
    payments: { paid_amount: usd("823.50"), transactions: [{ type: "EXTERNAL" }] } };
  const updated = await (await request(headers)).text();
  assert.match(updated, /Approved amount<\/dt><dd>USD 915\.00.*PayPal invoice total<\/dt><dd>USD 823\.50/);
  assert.match(updated, /PayPal amount due<\/dt><dd>USD 91\.50/);
  assert.match(updated, /PayPal total differs from the approved amount/);
  assert.match(updated, /owner-recorded payment/);
  assert.equal(registered.settled_at, null);

  invoice.detail.reference = "SBDD-2026-0000022";
  const unmatched = await (await request(headers)).text();
  assert.match(unmatched, /PayPal invoice reference needs owner review/);
  assert.doesNotMatch(unmatched, /USD 823\.50/);
  assert.equal(invoiceLookups, 3);
});
