const events = new Set(["visit", "page_view", "click", "book_preview", "book_add"]);
const publicPages = new Set([
  "/",
  "/about.html",
  "/book-ideas.html",
  "/bookstore.html",
  "/bundled-packages.html",
  "/contact.html",
  "/creative-services.html",
  "/design-catalog.html",
  "/digital-media.html",
  "/faq.html",
  "/forms.html",
  "/gallery.html",
  "/index.github.html",
  "/marketplace.html",
  "/partnerships.html",
  "/policies.html",
  "/reviews.html",
  "/services.html",
  "/site-features.html"
]);
const activitySql = `
  INSERT INTO bookstore_activity (day, country, event, page, book_id)
  VALUES (?, ?, ?, ?, ?)
  ON CONFLICT(day, country, event, page, book_id) DO UPDATE SET total = total + 1
`;

function dateAndCountry(request) {
  const country = request.cf?.country;
  return {
    day: new Date().toISOString().slice(0, 10),
    country: /^[A-Z]{2}$/.test(country || "") ? country : "XX"
  };
}

const encode = value => new TextEncoder().encode(value);
const hex = buffer => Array.from(new Uint8Array(buffer), value => value.toString(16).padStart(2, "0")).join("");

async function dailyIpKey(ip, day, secret) {
  const key = await crypto.subtle.importKey("raw", encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, encode(`${day}:${ip}`)));
}

export async function readSmallJson(request, maxBytes = 1024) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("Empty event body");
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(text + decoder.decode());
      size += value.byteLength;
      if (size > maxBytes) throw new Error("Oversize event body");
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export function isStorefrontOrigin(origin, storeOrigin) {
  return Boolean(origin) && [storeOrigin, "https://scruffybuttdigitaldesigns.com", "https://www.scruffybuttdigitaldesigns.com"].includes(origin);
}

export async function recordBookstoreActivity(request, env, storeOrigin, activeBookIds) {
  const origin = request.headers.get("Origin") || "";
  if (!isStorefrontOrigin(origin, storeOrigin)) {
    return new Response(null, { status: 403 });
  }
  const headers = {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    "Cache-Control": "no-store",
    Vary: "Origin"
  };
  const reply = status => new Response(null, { status, headers });
  if (request.method === "OPTIONS") return reply(204);
  if (request.method !== "POST") return reply(405);
  if (!env.BOOKSTORE_ANALYTICS_DB) return reply(503);
  if (request.headers.get("Sec-GPC") === "1" || request.headers.get("DNT") === "1") return reply(204);

  let body;
  try {
    body = await readSmallJson(request);
  } catch {
    return reply(400);
  }
  if (!events.has(body?.event) || typeof body?.page !== "string" ||
      !/^\/[a-z0-9/_-]*(?:\.html)?$/i.test(body.page) || body.page.length > 120) {
    return reply(400);
  }

  const relativePage = body.page.replace(/^\/New-ImprovedScruffyButt(?=\/|$)/, "") || "/";
  const page = relativePage.endsWith("/index.html") ? "/" : relativePage;
  const detailBook = Number(page.match(/^\/(?:books\/)?book-(\d{1,2})\.html$/)?.[1]);
  if (!publicPages.has(page) && !activeBookIds.has(detailBook)) return reply(400);
  const bookEvent = body.event === "book_preview" || body.event === "book_add";
  if (bookEvent && (!page.endsWith("/bookstore.html") || !activeBookIds.has(body.bookId))) return reply(400);
  const bookId = bookEvent ? body.bookId : (activeBookIds.has(detailBook) ? detailBook : 0);
  const { day, country } = dateAndCountry(request);
  const db = env.BOOKSTORE_ANALYTICS_DB;
  const activity = db.prepare(activitySql).bind(day, country, body.event, page, bookId);

  try {
    const ip = request.headers.get("CF-Connecting-IP");
    if (body.event === "visit" && ip && env.BOOKSTORE_ANALYTICS_IP_KEY) {
      const key = await dailyIpKey(ip, day, env.BOOKSTORE_ANALYTICS_IP_KEY);
      await db.batch([
        activity,
        db.prepare(`
          INSERT INTO bookstore_daily_ip_visits (day, ip_key)
          VALUES (?, ?)
          ON CONFLICT(day, ip_key) DO UPDATE SET visits = visits + 1
        `).bind(day, key),
        db.prepare("DELETE FROM bookstore_daily_ip_visits WHERE day < date(?, '-29 days')").bind(day)
      ]);
    } else {
      await activity.run();
    }
    return reply(204);
  } catch {
    return reply(503);
  }
}

export async function recordBookstorePurchase(db, request, order, orderId, environment, activeBookIds, maxQuantity) {
  const orderItems = order.purchase_units?.[0]?.items;
  if (!Array.isArray(orderItems) || orderItems.length === 0 || typeof orderId !== "string") return;
  const items = new Map();
  for (const item of orderItems) {
    const id = Number(item.sku?.match(/^BOOK-(\d+)$/)?.[1]);
    const quantity = Number(item.quantity);
    if (!activeBookIds.has(id) || !Number.isInteger(quantity) || quantity < 1 || quantity > maxQuantity || items.has(id)) return;
    items.set(id, quantity);
  }

  const orderKey = hex(await crypto.subtle.digest("SHA-256", encode(`${environment}:${orderId}`)));
  const { day, country } = dateAndCountry(request);
  await db.batch(Array.from(items, ([id, quantity]) => db.prepare(`
    INSERT INTO bookstore_purchases (order_key, book_id, day, country, payment_environment, quantity)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(order_key, book_id) DO NOTHING
  `).bind(orderKey, id, day, country, environment, quantity)));
}
