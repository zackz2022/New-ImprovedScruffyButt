// api.js — client for the Scruffy Butt checkout API
// Deployed on scruffybutt-services-paypal. No auth required; CORS allows
// https://zackz2022.github.io and the store origin.

export const API_BASE = "https://payments.scruffybuttdigitaldesigns.com";

async function call(path, options = {}) {
  const res = await fetch(API_BASE + path, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) }
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = { raw: text }; }
  if (!res.ok) {
    const message = (data && (data.error || data.message)) || "Request failed (" + res.status + ")";
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }
  return data;
}

// GET /api/catalog -> { services: [...], addons: [...] }
export function fetchCatalog() {
  return call("/api/catalog");
}

// POST /api/checkout
// body: { request_id, items: [cartLine], customer: { email, name } }
// -> { request_id, order_id, approve_url, breakdown, reused? }
export function createCheckout({ requestId, items, customer }) {
  return call("/api/checkout", {
    method: "POST",
    body: JSON.stringify({
      request_id: requestId,
      items,
      customer_email: customer && customer.email,
      customer_name: customer && customer.name
    })
  });
}

// POST /api/checkout/capture
// -> { status: "captured" | "already_captured", request_id, capture_id, amount_cents }
export function captureCheckout(orderId, requestId) {
  return call("/api/checkout/capture", {
    method: "POST",
    body: JSON.stringify({ order_id: orderId, request_id: requestId })
  });
}

// GET /api/checkout/status?request_id=...
// -> { request_id, payments: [{ stage, amount_cents, status, created_at }] }
export function checkoutStatus(requestId) {
  return call("/api/checkout/status?request_id=" + encodeURIComponent(requestId));
}

// ---- return-from-PayPal handling -------------------------------------------

// Read ?checkout=success|cancel&request_id=... after PayPal redirects back.
export function readCheckoutReturn(search = window.location.search) {
  const params = new URLSearchParams(search);
  const state = params.get("checkout");
  if (state !== "success" && state !== "cancel") return null;
  return { state, requestId: params.get("request_id") };
}

// Confirm the payment actually landed before showing a confirmation.
// The redirect alone is not proof — the webhook is what records the capture.
export async function confirmCheckout(requestId) {
  const status = await checkoutStatus(requestId);
  const captured = (status.payments || []).some((p) => p.status === "captured");
  return { captured, status };
}

// ---- cart helpers -----------------------------------------------------------

export function newRequestId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return "req-" + Date.now() + "-" + Math.random().toString(36).slice(2, 10);
}

export function money(cents) {
  return "$" + (cents / 100).toFixed(2);
}
