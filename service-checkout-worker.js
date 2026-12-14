import catalog from "./catalog.json" with { type: "json" };
import { priceCheckout } from "./pricing.js";
import { reviewReasons, savePendingReview, notifyPricingOwner } from "./custom-orders/pricing-review.mjs";

const paypalBase = "https://api-m.sandbox.paypal.com";
const money = cents => (cents / 100).toFixed(2);
const retryDelay = 5 * 60_000;
const receiptWindow = 23 * 60 * 60_000;

class CheckoutError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

async function readBody(request) {
  let size = 0;
  const body = request.body?.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      size += chunk.byteLength;
      if (size > 16_384) throw new Error("Oversize");
      controller.enqueue(chunk);
    }
  }));
  try {
    return await new Response(body).json();
  } catch {
    throw new CheckoutError("Invalid checkout request.");
  }
}

async function paypalToken(env) {
  const response = await fetch(paypalBase + "/v1/oauth2/token", {
    method: "POST",
    headers: {
      Authorization: "Basic " + btoa(env.PAYPAL_CLIENT_ID + ":" + env.PAYPAL_CLIENT_SECRET),
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: "grant_type=client_credentials"
  });
  if (!response.ok) throw new CheckoutError("PayPal sandbox authentication failed.", 502);
  const { access_token: token } = await response.json();
  if (!token) throw new CheckoutError("PayPal sandbox authentication failed.", 502);
  return token;
}

function paypalRequest(token, path, options = {}) {
  return fetch(paypalBase + path, {
    ...options,
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", ...options.headers }
  });
}

function configured(env) {
  if (env.PAYPAL_ENVIRONMENT !== "sandbox" ||
      !env.CHECKOUT_DB || !env.PAYPAL_CLIENT_ID || !env.PAYPAL_CLIENT_SECRET ||
      !env.CHECKOUT_ORIGIN || !env.CHECKOUT_RETURN_URL) return false;
  try {
    const allowedOrigin = new URL(env.CHECKOUT_ORIGIN);
    const returnUrl = new URL(env.CHECKOUT_RETURN_URL);
    return allowedOrigin.protocol === "https:" &&
      allowedOrigin.origin === env.CHECKOUT_ORIGIN &&
      returnUrl.protocol === "https:" &&
      returnUrl.origin === allowedOrigin.origin;
  } catch { return false; }
}

function validateRequestId(id) {
  if (typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    throw new CheckoutError("Invalid checkout reference.");
  }
}

function getSession(env, id) {
  return env.CHECKOUT_DB.prepare("SELECT * FROM sandbox_service_checkouts WHERE request_id = ?").bind(id).first();
}

function redirectUrl(env, id, state) {
  const url = new URL(env.CHECKOUT_RETURN_URL);
  if (url.protocol !== "https:" || url.origin !== env.CHECKOUT_ORIGIN) throw new Error("Invalid checkout return URL");
  url.searchParams.set("checkout", state);
  url.searchParams.set("request_id", id);
  return url.href;
}

async function startCheckout(env, body, calculated) {
  const id = body.request_id;
  validateRequestId(id);
  const selection = JSON.stringify(calculated.selections);
  if (calculated.summary.dueNow <= 0) throw new CheckoutError("There is no payment due for this cart.");
  await env.CHECKOUT_DB.prepare(`
    INSERT INTO sandbox_service_checkouts (request_id, cart_json, summary_json)
    VALUES (?, ?, ?) ON CONFLICT(request_id) DO NOTHING
  `).bind(id, selection, JSON.stringify(calculated.summary)).run();

  const record = await getSession(env, id);
  if (record.cart_json !== selection) throw new CheckoutError("The cart changed. Start a new checkout.", 409);
  const summary = JSON.parse(record.summary_json);
  if (body.expected_due_now !== summary.dueNow || body.expected_total !== summary.total) {
    throw new CheckoutError("The price changed. Review the updated estimate before continuing.", 409);
  }
  if (record.capture_id) throw new CheckoutError("This sandbox payment was already captured.", 409);
  const token = await paypalToken(env);
  const response = record.paypal_order_id
    ? await paypalRequest(token, "/v2/checkout/orders/" + encodeURIComponent(record.paypal_order_id))
    : await paypalRequest(token, "/v2/checkout/orders", {
      method: "POST",
      headers: { "PayPal-Request-Id": id },
      body: JSON.stringify({
        intent: "CAPTURE",
        purchase_units: [{
          reference_id: id,
          description: summary.balance ? "Service checkout – amount due now" : "Service checkout – full payment",
          amount: { currency_code: "USD", value: money(summary.dueNow) }
        }],
        payment_source: {
          paypal: {
            experience_context: {
              shipping_preference: "NO_SHIPPING",
              user_action: "PAY_NOW",
              return_url: redirectUrl(env, id, "approved"),
              cancel_url: redirectUrl(env, id, "cancel")
            }
          }
        }
      })
    });
  if (!response.ok) throw new CheckoutError("PayPal sandbox could not start checkout.", 502);
  const order = await response.json();
  const approval = order.links?.find(link => ["approve", "payer-action"].includes(link.rel))?.href;
  if (!approval || !order.id || new URL(approval).origin !== "https://www.sandbox.paypal.com" ||
      (record.paypal_order_id && order.id !== record.paypal_order_id)) {
    throw new CheckoutError("PayPal sandbox did not return a valid approval link.", 502);
  }
  await env.CHECKOUT_DB.prepare(`
    UPDATE sandbox_service_checkouts SET paypal_order_id = ?
    WHERE request_id = ? AND paypal_order_id IS NULL
  `).bind(order.id, id).run();
  if ((await getSession(env, id)).paypal_order_id !== order.id) {
    throw new CheckoutError("Checkout is already being processed. Try again.", 409);
  }
  return { summary, approvalUrl: approval };
}

async function captureCheckout(env, body) {
  validateRequestId(body.request_id);
  const record = await getSession(env, body.request_id);
  if (!record?.paypal_order_id || record.paypal_order_id !== body.order_id) {
    throw new CheckoutError("That payment does not match this checkout.", 404);
  }
  const summary = JSON.parse(record.summary_json);
  if (!record.capture_id) {
    const token = await paypalToken(env);
    const path = "/v2/checkout/orders/" + encodeURIComponent(record.paypal_order_id);
    let response = await paypalRequest(token, path + "/capture", {
      method: "POST",
      headers: { "PayPal-Request-Id": body.request_id + "-capture" }
    });
    if (response.status === 422) response = await paypalRequest(token, path);
    if (!response.ok) throw new CheckoutError("PayPal sandbox could not verify the payment.", 502);
    const order = await response.json();
    const unit = order.purchase_units?.length === 1 ? order.purchase_units[0] : null;
    const payments = unit?.payments?.captures;
    const capture = payments?.length === 1 ? payments[0] : null;
    if (order.id !== record.paypal_order_id || order.status !== "COMPLETED" ||
        unit?.reference_id !== body.request_id || !capture?.id || capture.status !== "COMPLETED" ||
        capture.amount?.currency_code !== "USD" || capture.amount?.value !== money(summary.dueNow)) {
      throw new CheckoutError("PayPal sandbox has not confirmed the expected payment.", 409);
    }

    const now = Date.now();
    await env.CHECKOUT_DB.prepare(`
      UPDATE sandbox_service_checkouts
      SET capture_id = ?, receipt_state = 'pending', receipt_created_at = ?, receipt_next_attempt = ?
      WHERE request_id = ? AND capture_id IS NULL
    `).bind(capture.id, now, now, body.request_id).run();
    if ((await getSession(env, body.request_id)).capture_id !== capture.id) {
      throw new CheckoutError("The payment cannot be reconciled automatically.", 409);
    }
  }
  return { summary, status: "captured" };
}

async function sendReceipts(env, id = null) {
  if (!configured(env) || !env.RESEND_API_KEY || !env.RESEND_FROM || !env.RESEND_TEST_RECIPIENT) return;
  const now = Date.now();
  await env.CHECKOUT_DB.prepare(`
    UPDATE sandbox_service_checkouts SET receipt_state = 'expired'
    WHERE receipt_state = 'pending' AND receipt_created_at <= ?
  `).bind(now - receiptWindow).run();
  const { results } = await env.CHECKOUT_DB.prepare(`
    UPDATE sandbox_service_checkouts SET receipt_next_attempt = ?
    WHERE request_id IN (
      SELECT request_id FROM sandbox_service_checkouts
      WHERE receipt_state = 'pending' AND receipt_next_attempt <= ?
        AND (? IS NULL OR request_id = ?)
      ORDER BY receipt_next_attempt LIMIT 5
    )
    RETURNING request_id, summary_json
  `).bind(now + retryDelay, now, id, id).all();
  await Promise.all(results.map(async record => {
    const summary = JSON.parse(record.summary_json);
    const charges = summary.lines.map(line => `${line.quantity} × ${line.name}: $${money(line.total)}`);
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + env.RESEND_API_KEY,
        "Content-Type": "application/json",
        "User-Agent": "Scruffy-Service-Checkout-Sandbox/1.0",
        "Idempotency-Key": "sandbox-checkout-" + record.request_id
      },
      body: JSON.stringify({
        from: env.RESEND_FROM,
        to: [env.RESEND_TEST_RECIPIENT],
        subject: "Sandbox payment receipt – Scruffy Butt Digital Designs",
        text: [
          "Test payment receipt", ...charges,
          `Agreed labor allowance: ${money(summary.laborAdjustment)}`,
          `Nonrefundable branding-kit fee: ${money(summary.brandingFee || 0)}`,
          `Discount: $${money(summary.discount)}`,
          `Order total: $${money(summary.total)}`,
          `Amount captured: $${money(summary.dueNow)}`,
          `Remaining balance: $${money(summary.balance)}`
        ].join("\n")
      })
    });
    if (!response.ok) throw new Error("Resend did not accept a sandbox receipt");
    const { id: messageId } = await response.json();
    if (!messageId) throw new Error("Resend did not return a message ID");
    await env.CHECKOUT_DB.prepare(`
      UPDATE sandbox_service_checkouts SET receipt_state = 'sent', receipt_message_id = ?
      WHERE request_id = ? AND receipt_state = 'pending'
    `).bind(messageId, record.request_id).run();
  }));
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");
    const allowed = Boolean(env.CHECKOUT_ORIGIN && origin === env.CHECKOUT_ORIGIN);
    const headers = {
      "Cache-Control": "no-store",
      Vary: "Origin",
      ...(allowed ? {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type"
      } : {})
    };
    const reply = (data, status = 200) => Response.json(data, { headers, status });
    if (request.method === "GET" && url.pathname === "/health") {
      return reply({ sandboxReady: configured(env), emailConfigured: Boolean(env.RESEND_API_KEY && env.RESEND_FROM && env.RESEND_TEST_RECIPIENT) });
    }
    if (!allowed) return reply({ error: "This checkout origin is unavailable." }, 403);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method !== "POST") return reply({ error: "Unsupported checkout request." }, 405);
    if (!configured(env)) return reply({ error: "Sandbox Checkout is being configured." }, 503);
    try {
      const body = await readBody(request);
      if (url.pathname === "/api/checkout/capture") {
        const result = await captureCheckout(env, body || {});
        ctx.waitUntil(sendReceipts(env, body.request_id).catch(() => console.error("Sandbox receipt queued for retry")));
        return reply(result);
      }
      if (url.pathname !== "/api/checkout") return reply({ error: "Checkout endpoint not found." }, 404);
      let calculated;
      try {
        calculated = priceCheckout(catalog, body?.items);
      } catch (error) {
        throw new CheckoutError(error.message);
      }
      const reasons = reviewReasons(catalog, calculated.selections);
      if (reasons.length) {
        validateRequestId(body.request_id);
        const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254)
          return reply({ error: "A valid email is required for pricing review.", reviewRequired: true }, 409);
        if (!env.PRICING_REVIEW_DB)
          return reply({ error: "Pricing review is temporarily unavailable. No payment has been collected.", reviewRequired: true }, 503);
        const review = await savePendingReview(env.PRICING_REVIEW_DB, {
          submissionKey: "checkout:" + body.request_id, clientEmail: email, calculated, reasons
        });
        ctx.waitUntil(notifyPricingOwner(env, review.reviewId).catch(() => console.error("Pricing review notification pending")));
        // Fail closed until authenticated approval and customer confirmation are implemented.
        return reply({ reviewRequired: true, reviewId: review.reviewId, status: review.status,
          message: "Your cart is awaiting pricing review. No payment has been collected." }, 202);
      }
      return reply(await startCheckout(env, body, calculated));
    } catch (error) {
      if (error instanceof CheckoutError) return reply({ error: error.message }, error.status);
      console.error("Sandbox checkout request failed");
      return reply({ error: "Sandbox Checkout is temporarily unavailable." }, 503);
    }
  },
  scheduled(_controller, env, ctx) {
    ctx.waitUntil(sendReceipts(env).catch(() => console.error("Sandbox receipts queued for retry")));
  }
};
