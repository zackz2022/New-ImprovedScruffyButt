import { isStorefrontOrigin, readSmallJson } from "./bookstore-analytics-worker.js";

import { deliverFeedbackAlerts } from "./bookstore-feedback-alerts.js";

const encoder = new TextEncoder();
const maxAge = 30 * 24 * 60 * 60;
const toHex = bytes => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");

function importKey(secret) {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function createReviewToken(env, orderId) {
  if (!env.BOOKSTORE_ANALYTICS_DB || !env.BOOKSTORE_REVIEW_SIGNING_KEY) return undefined;
  const environment = env.PAYPAL_ENVIRONMENT;
  const orderKey = toHex(await crypto.subtle.digest("SHA-256", encoder.encode(`${environment}:${orderId}`)));
  const expiresAt = Math.floor(Date.now() / 1000) + maxAge;
  const body = `${orderKey}.${environment}.${expiresAt}`;
  const key = await importKey(env.BOOKSTORE_REVIEW_SIGNING_KEY);
  const signature = toHex(await crypto.subtle.sign("HMAC", key, encoder.encode(body)));
  return `${body}.${signature}`;
}

async function verifyReviewToken(token, secret) {
  const match = typeof token === "string" && token.match(/^([a-f0-9]{64})\.(live|sandbox)\.(\d{10})\.([a-f0-9]{64})$/);
  if (!match) return null;
  const [, orderKey, environment, expiresAt, signature] = match;
  if (Number(expiresAt) < Math.floor(Date.now() / 1000)) return null;
  const key = await importKey(secret);
  const signatureBytes = Uint8Array.from(signature.match(/../g), byte => parseInt(byte, 16));
  const valid = await crypto.subtle.verify("HMAC", key, signatureBytes, encoder.encode(`${orderKey}.${environment}.${expiresAt}`));
  return valid ? { orderKey, environment } : null;
}

async function listReviews(db, url) {
  const before = Number(url.searchParams.get("before"));
  const list = url.searchParams.get("summary") !== "1";
  const publicSummary = db.prepare(`
    SELECT COUNT(*) AS rating_count, AVG(stars) AS average_stars,
      COALESCE(SUM(is_public), 0) AS public_count
    FROM bookstore_checkout_reviews
    WHERE payment_environment = 'live'
  `).first();
  const publicList = list ? db.prepare(`
    SELECT id, stars, feedback, display_name, created_at FROM bookstore_checkout_reviews
    WHERE payment_environment = 'live' AND is_public = 1 AND id < ?
    ORDER BY id DESC LIMIT 21
  `).bind(Number.isSafeInteger(before) && before > 0 ? before : Number.MAX_SAFE_INTEGER).all() : null;
  const [summary, output] = await Promise.all([publicSummary, publicList]);
  if (!summary.public_count) return { publicCount: 0, ratingCount: 0, averageStars: null, reviews: [], next: null };
  const rows = output?.results ?? [];
  const reviews = rows.slice(0, 20);
  return {
    publicCount: summary.public_count,
    ratingCount: summary.rating_count,
    averageStars: summary.average_stars,
    reviews,
    next: rows.length > 20 ? reviews.at(-1).id : null
  };
}

export async function bookstoreReviews(request, env, storeOrigin, ctx) {
  const origin = request.headers.get("Origin") || "";
  if (origin && !isStorefrontOrigin(origin, storeOrigin)) return new Response(null, { status: 403 });
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    ...(origin ? { "Access-Control-Allow-Origin": origin } : {}),
    Vary: "Origin"
  };
  const reply = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers });
  if (request.method === "OPTIONS") return reply(204);
  const db = env.BOOKSTORE_ANALYTICS_DB;
  if (!db) return reply(503, { error: "Reviews are unavailable right now." });

  try {
    if (request.method === "GET") return reply(200, await listReviews(db, new URL(request.url)));
    if (request.method !== "POST") return reply(405);
    if (!origin) return reply(403);
    if (!env.BOOKSTORE_REVIEW_SIGNING_KEY) return reply(503, { error: "Feedback is unavailable right now." });

    let body;
    try {
      body = await readSmallJson(request, 4096);
    } catch {
      return reply(400, { error: "Please check your feedback and try again." });
    }
    const token = await verifyReviewToken(body?.token, env.BOOKSTORE_REVIEW_SIGNING_KEY);
    if (!token) return reply(403, { error: "This feedback link is invalid or expired." });
    const stars = body?.stars;
    const feedback = typeof body?.feedback === "string" ? body.feedback.trim() : "";
    const displayName = typeof body?.displayName === "string" ? body.displayName.trim() : "";
    const normalized = feedback.toLowerCase().replaceAll("’", "'");
    const positive = /\b(happy|excited|love[ds]?|lovely|great|excellent|amazing|wonderful|fantastic|helpful|easy|smooth|enjoy(?:ed)?|satisfied|impressed|recommend|delighted|perfect|clear|pleased|simple|beautiful|awesome|quick|thanks|thank you)\b/i;
    const negative = /\b(bad|terrible|awful|poor|unhappy|difficult|confusing|frustrat\w*|disappoint\w*|dissatisf\w*|hate[ds]?|broken|problem[s]?|issue[s]?|error[s]?|charged|refund|scam|failed|fail|slow|useless|stuck|incorrect|missing|never|not|nothing|can't|couldn't|wouldn't|didn't|doesn't|wasn't|weren't|don't)\b/i;
    const contactDetails = /https?:\/\/|www\.|[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:\+?\d[(). -]*){9,}/i;
    const needsAlert = stars < 4 || negative.test(normalized) || contactDetails.test(feedback);
    const isPublic = body?.sharePublicly === true && !needsAlert && positive.test(normalized);
    if (!Number.isInteger(stars) || stars < 1 || stars > 5 || feedback.length > 500 || displayName.length > 40) {
      return reply(400, { error: "Choose one to five stars and check the comment and display-name limits." });
    }

    const result = await db.prepare(`
      INSERT INTO bookstore_checkout_reviews (order_key, payment_environment, stars, feedback, display_name, is_public, needs_alert, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(order_key) DO NOTHING
    `).bind(token.orderKey, token.environment, stars, feedback, isPublic ? displayName || "Bookstore customer" : "", Number(isPublic), Number(needsAlert), Date.now()).run();
    if (!result.meta.changes) return reply(409, { error: "Feedback for this purchase was already submitted." });
    if (needsAlert && token.environment === "live") {
      ctx.waitUntil(deliverFeedbackAlerts(env).catch(() => console.error("Unable to send bookstore feedback alert")));
    }
    return reply(201, { published: isPublic && token.environment === "live" });
  } catch {
    return reply(503, { error: "Feedback is unavailable right now. Please try again." });
  }
}
