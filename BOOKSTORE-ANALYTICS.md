# Bookstore analytics

Cloudflare Web Analytics provides country, visit, and page-path reporting. The storefront activity endpoint adds aggregate counts for link and button clicks, book previews, cart additions, and PayPal-verified purchases. Cart recommendations use the current browser tab's recent titles and cart.

## Configure the Worker

1. Create a D1 database for bookstore analytics and apply `bookstore-analytics.sql`.
2. Bind the database as `BOOKSTORE_ANALYTICS_DB` on the Worker handling the storefront's PayPal orders. Set a randomly generated secret named `BOOKSTORE_ANALYTICS_IP_KEY` before enabling the tracking script.
3. Deploy the updated Worker before enabling the storefront script. Set `endpoint` in `bookstore-analytics.js` to the verified Worker's `/api/bookstore-analytics` URL when ready to collect events.
4. Test a sandbox checkout. A verified capture should produce one sales row per book. Retrying the same capture should preserve the same counts.

The visit marker starts a visit after 30 minutes of inactivity in a tab or at the first interaction of a new UTC day. The visit key is a daily HMAC of the Cloudflare-provided IP address and is stored separately from click and catalog events. The key can represent more than one visitor behind a shared connection. The visit handler removes daily keys outside the last 30 days.

## View the reports

Run the following in the D1 console. The country code `XX` is used when Cloudflare has no country.

```sql
SELECT * FROM bookstore_daily_engagement ORDER BY day DESC, visits DESC;
SELECT day, substr(ip_key, 1, 12) AS daily_visit_key, visits
FROM bookstore_daily_ip_visits ORDER BY day DESC, visits DESC LIMIT 100;
SELECT page, event, SUM(total) AS total
FROM bookstore_page_popularity GROUP BY page, event ORDER BY total DESC;
SELECT book_id, event, SUM(total) AS total
FROM bookstore_item_interest GROUP BY book_id, event ORDER BY total DESC;
SELECT book_id, payment_environment, SUM(orders) AS orders, SUM(copies) AS copies
FROM bookstore_item_sales GROUP BY book_id, payment_environment ORDER BY copies DESC;
```

## Activate checkout feedback

Set a separate random Worker secret named `BOOKSTORE_REVIEW_SIGNING_KEY`. Each verified PayPal capture can issue a signed review invitation that expires after 30 days and accepts a single response. Sandbox responses appear only in D1. They do not appear in the public listing, affect the public average, or email the owner.

Set `RESEND_API_KEY` as a Worker secret. Set `BOOKSTORE_FEEDBACK_FROM` to the verified Resend sender and `BOOKSTORE_FEEDBACK_TO` to the business feedback inbox, misshannah@scruffybuttdigitaldesigns.com. Set a Worker Cron Trigger for `*/15 * * * *` to retry unsent alerts. The first attempt runs after the negative feedback submission. D1 retains the original text and pending notification state if sending is unavailable.

The public link becomes visible after the first eligible live review. A review can appear when the buyer opts in, rates the experience four or five stars, and leaves written feedback that the word filter classifies as positive. Low ratings and flagged wording are sent privately to the business. All valid live checkout ratings feed the displayed average. The word filter is intentionally conservative with mixed wording.

The browser feature is disabled until an endpoint is configured. Before setting `endpoint` in `bookstore-reviews.js`, decide on publication criteria that apply equally across ratings and tie invitations to the verified buyer.

## Send a review request three days after purchase

The worker schedules one email to the PayPal buyer email 72 hours after a verified live capture. A completed review cancels the pending reminder. Sandbox orders do not queue emails. The existing Cron Trigger also sends due reminders and retries transient email failures.

Bind a private R2 bucket as `BOOKSTORE_REVIEW_PHOTOS` to enable one optional JPG, PNG, or WebP upload up to 5 MB. Images stay in the private bucket and are referenced from the review record. The public page displays ratings and approved written feedback.
