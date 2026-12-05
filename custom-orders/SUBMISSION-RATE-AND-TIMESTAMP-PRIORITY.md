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

## Duplicate click and repeat-project prevention

New preview modules:
- `project-duplicate-fingerprint.mjs` constructs a **private keyed HMAC**
  from normalized client legal name, email, project description, service
  selection, customizations and requested delivery date.
- `submission-admission.mjs` checks that fingerprint atomically in the
  same global Durable Object transaction as the 50-per-30s limit, **before**
  consuming an admission slot.
- `../single-submit-guard.js` locks the eventual website form submit
  control while the HTTP request is pending.

Five clicks with the same customer/project inputs within **15 minutes**
return the original server submission ID and acceptance timestamp. They
consume **one** quota slot, create **one** job and must reuse **one** PO.
Different project details or a changed customer email/name are evaluated
as a new request, subject to the normal capacity limit. This rule uses
the verified server-side fingerprint, never IP address as order identity.
No client identity details are written to the rate-limit ledger.

**Critical integration:** The first-party Worker must compute the HMAC
using a secret stored only in Worker configuration, call global admission,
then persist by the canonical returned `submissionId` (not a newly
generated one for a duplicate). The durable D1 job ID/idempotency key and
unique PO assignment must be checked before showing success. On a
network timeout, preserve the same client-generated stable retry key,
but never let a browser supply or override server identity or the HMAC.
When admission says `duplicate=true`, read the original job state and
return that state; don't enqueue or charge it again. If the original is
still pending/unconfirmed, show `Request is already being processed`
rather than implying the order is complete. A client-side button lock is
not security; the transactional server ledger is authoritative.

The 15-minute window is for rapid accidental resubmissions; design a
separate persistent active-project deduplication review before production
if requests might remain pending longer. Verify secure, idempotent
payment and email side effects separately. This duplicate check is
not yet wired to a live endpoint, and these tests have not yet run in
a Cloudflare Durable Object environment.
