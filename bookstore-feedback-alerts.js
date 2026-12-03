export async function deliverFeedbackAlerts(env) {
  const db = env.BOOKSTORE_ANALYTICS_DB;
  if (!db || !env.RESEND_API_KEY || !env.BOOKSTORE_FEEDBACK_FROM || !env.BOOKSTORE_FEEDBACK_TO) return;
  const now = Date.now();
  const { results } = await db.prepare(`
    UPDATE bookstore_feedback_alerts
    SET available_at = ?, attempts = attempts + 1
    WHERE review_id IN (
      SELECT review_id FROM bookstore_feedback_alerts
      WHERE sent_at IS NULL AND available_at <= ? ORDER BY review_id LIMIT 5
    )
    RETURNING review_id, attempts
  `).bind(now + 120000, now).all();

  await Promise.all(results.map(async ({ review_id: id, attempts }) => {
    try {
      const feedback = await db.prepare(`
        SELECT stars, feedback, display_name FROM bookstore_checkout_reviews WHERE id = ?
      `).bind(id).first();
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
          "Content-Type": "application/json",
          "Idempotency-Key": `bookstore-feedback-${id}`
        },
        body: JSON.stringify({
          from: env.BOOKSTORE_FEEDBACK_FROM,
          to: [env.BOOKSTORE_FEEDBACK_TO],
          subject: `Bookstore feedback needs review · ${feedback.stars}/5 stars`,
          text: `Rating: ${feedback.stars}/5 stars\n\nCustomer feedback:\n${feedback.feedback || "(No written comment provided.)"}`
        })
      });
      if (!response.ok) throw new Error("Feedback notification was not accepted");
      await db.prepare("UPDATE bookstore_feedback_alerts SET sent_at = ? WHERE review_id = ?").bind(Date.now(), id).run();
    } catch {
      const retryMs = 60000 * Math.min(720, 2 ** Math.min(attempts, 10));
      await db.prepare("UPDATE bookstore_feedback_alerts SET available_at = ? WHERE review_id = ?").bind(Date.now() + retryMs, id).run();
    }
  }));
}
