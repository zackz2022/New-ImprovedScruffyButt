# Timestamp-priority intake + 50 per rolling 30 seconds

**Preview implementation only; no new public form endpoint has been deployed.**

## Exact owner rules
- Every accepted FIRST-PARTY request gets a **server** acceptance timestamp
  (UTC ISO 8601 millisecond precision) and unique server submission ID.
  Never trust a browser-supplied timestamp/IP/PO number.
- A **single global** Cloudflare Durable Object instance for this website
  serializes admissions across all IPs. It admits at most **50 distinct
  accepted requests within any rolling 30,000 milliseconds**.
  Do not use per-IP KV or individual DO IDs for the global quota.
- The 51st distinct request gets HTTP **429**, JSON code
  `SUBMISSION_RATE_LIMIT`, `Retry-After: 60`, and exact customer-screen
  text **"Error submitting. Try again in a minute."**
  This is a policy delay, not a guarantee that a slot opens exactly 60s later.
- Retried requests with the SAME verified submission ID are idempotent.
  A failed durable save may release admission ONLY if server-side recovery
  verifies the request was never persisted. Accepted requests keep their
  timestamp; none is silently deleted or replaced.
- Order processing claims the **most recently accepted, pending** timestamp
  first using an atomic D1 SQL `UPDATE ... RETURNING`, with an anti-starvation
  guard: requests older than 120s are processed oldest-first until caught up.
  This is intentionally not strict LIFO when old work would be starved.
- Queues by themselves do NOT guarantee newest-first. The queue must only
  wake a private timestamp-priority scheduler which claims D1 jobs; the
  earlier FIFO per-message consumer must be replaced or adapted before
  shipping this priority rule.
- Concurrent customer requests remain independently tracked and don't
  share locks on the processing stage. Global admission serialization only
  protects the 50/30s quota; it does not serialize PDF/signature/payment work.
  Cloudflare rate limiting/WAF and backend resource safeguards remain separate.

## Files
- `submission-admission.mjs`: Durable Object storage transaction quota;
  server error mapping and verified rollback helper
- `timestamp-priority-scheduler.mjs`: newest-first D1 atomic job claim
  with 120s fairness guard
- `submission-priority.test.mjs`: 60 simulated concurrent admissions,
  50 successful, 10 rejected, exact 429, retry, expiry, rollback and SQL shape
- `../submission-feedback.js`: accessible submission-screen response helper;
  `../request.html` contains a hidden live status element for later wiring

## Required integration before deployment
1. Bind a **single global Durable Object** instance to the first-party
   submission endpoint; only a trusted server route calls admission.
2. Require CSRF/session protections, bot screening, size checks, request
   field validation and an authenticated/replay-safe idempotency key.
3. Persist the order, timestamp and payload privately with unique ID.
   The Durable Object quota is NOT a cross-service atomic transaction
   with D1/R2; recover failed saves deterministically. Reused requests
   older than 30s must be deduplicated by the durable D1 ID as well.
4. Publish only an opaque queue wake token, then let the private D1
   scheduler pick eligible jobs by server timestamp. Do not run
   simultaneous uncoordinated pollers without atomic claims.
5. Connect the website submission form to the verified route. On 429,
   show the exact error text and allow retry after a minute;
   keep entered fields in the browser without claiming a saved order.
6. Load-test at 50, 51, 100 and 1000 parallel attempts, 29.999s/30.001s
   windows, retries, outages, 120s aging, concurrency, duplicate POs and
   external service throttling.
7. Monitor rolling-window rejections, queue age, backlog, database
   lock contention, retry rate, DLQ, latency and persistence failures.
   Confirm abuse-control limits do not unfairly block shared-IP users.

**Status:** Code and tests committed to preview branch only. Tests have not
been executed against Cloudflare Durable Objects/D1 or a browser.
The active request.html remains an honest planner/contact page until
the secure first-party submit route is available.
