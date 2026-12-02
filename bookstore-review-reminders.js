import { reviewOrderKey, signReviewToken } from "./bookstore-reviews-worker.js";

const threeDays = 3 * 24 * 60 * 60 * 1000;
const reviewPage = "https://scruffybuttdigitaldesigns.com/reviews.html";

export async function queueReviewReminder(env, order, capture, orderId) {
  const db = env.BOOKSTORE_ANALYTICS_DB;
  if (!db || env.PAYPAL_ENVIRONMENT !== "live") return;
  const email = order.payer?.email_address || order.payment_source?.paypal?.email_address ||
    capture.payer?.email_address || capture.payment_source?.paypal?.email_address;
  if (typeof email !== "string" || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return;

  const payment = capture.purchase_units[0].payments.captures[0];
  const date = Date.parse(payment.create_time);
  const due = (Number.isFinite(date) ? date : Date.now()) + threeDays;
  const key = await reviewOrderKey("live", orderId);
  await db.prepare(`
    INSERT INTO bookstore_review_reminders (order_key, buyer_email, due_at, next_attempt)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(order_key) DO NOTHING
  `).bind(key, email, due, due).run();
}

export async function deliverReviewReminders(env) {
  const db = env.BOOKSTORE_ANALYTICS_DB;
  if (!db || !env.RESEND_API_KEY || !env.BOOKSTORE_FEEDBACK_FROM || !env.BOOKSTORE_REVIEW_SIGNING_KEY ||
      env.PAYPAL_ENVIRONMENT !== "live") return;
  const now = Date.now();

  await db.prepare(`
    UPDATE bookstore_review_reminders SET send_state = 'reviewed', buyer_email = NULL
    WHERE send_state = 'pending' AND EXISTS (
      SELECT 1 FROM bookstore_checkout_reviews
      WHERE bookstore_checkout_reviews.order_key = bookstore_review_reminders.order_key
    )
  `).run();
  const { results } = await db.prepare(`
    UPDATE bookstore_review_reminders
    SET next_attempt = ?, attempts = attempts + 1
    WHERE order_key IN (
      SELECT order_key FROM bookstore_review_reminders
      WHERE send_state = 'pending' AND next_attempt <= ? AND due_at <= ?
      ORDER BY next_attempt LIMIT 5
    )
    RETURNING order_key, buyer_email, attempts, due_at
  `).bind(now + 120000, now, now).all();
  await Promise.all(results.map(async ({ order_key, buyer_email, attempts, due_at }) => {
    try {
      const expiresAt = Math.floor(due_at / 1000) + 30 * 24 * 60 * 60;
      const token = await signReviewToken(env, order_key, "live", expiresAt);
      const url = `${reviewPage}#review=${encodeURIComponent(token)}`;
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
          "Content-Type": "application/json",
          "Idempotency-Key": `bookstore-review-reminder-${order_key}`
        },
        body: JSON.stringify({
          from: env.BOOKSTORE_FEEDBACK_FROM,
          to: [buyer_email],
          subject: "How was your Scruffy Butt Digital Designs purchase?",
          text: `Thank you for shopping with us! We’d love to hear how it went. You can leave a star rating, tell us about your experience, and add a picture if you’d like.\n\nLeave a review: ${url}\n\nSharing feedback is optional.\n\nScruffy Butt Digital Designs`
        })
      });
      if (!response.ok) throw new Error("Review reminder was not accepted");
      await db.prepare(`
        UPDATE bookstore_review_reminders SET send_state = 'sent', buyer_email = NULL WHERE order_key = ?
      `).bind(order_key).run();
    } catch {
      const retryMs = 60000 * Math.min(720, 2 ** Math.min(attempts, 10));
      await db.prepare("UPDATE bookstore_review_reminders SET next_attempt = ? WHERE order_key = ?")
        .bind(Date.now() + retryMs, order_key).run();
    }
  }));
}
