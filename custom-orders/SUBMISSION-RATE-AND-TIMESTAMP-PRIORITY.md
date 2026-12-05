# Timestamp-priority intake: 50 immediate / 30 seconds and 100 total / 2 minutes

**Preview implementation only; not deployed to public customer submissions.**

## Current owner rules
- The server supplies an immutable accepted timestamp (UTC, milliseconds)
  and canonical request ID, independent of the customer's IP.
- A single global Cloudflare Durable Object serializes all website admissions.
  In any rolling 30 seconds, the first 50 accepted requests use the
  `immediate` lane. The 51st and later are **accepted into waiting**
  rather than rejected, so long as the total accepted in a rolling
  120 seconds is below 100.
- **100 total in two minutes:** the 101st receives HTTP 429 and
  `SUBMISSION_RATE_LIMIT`, with exact screen text
  "Error submitting. Try again in a minute."
  `Retry-After: 60` requests the customer retry after 60 seconds; it
  does not guarantee immediate availability.
- The waiting request retains its original accepted timestamp and identity.
  It must be durably recorded with state `waiting` in private D1/R2
  **before** a successful submission response is shown.
- Repeated submissions with the same verified name/email/project
  fingerprint within 15 minutes reuse the original request and do not
  count toward either quota.
- `waiting-job-promotion.mjs` promotes a limited number of stored waiting
  jobs to `pending` when configured processing capacity is available.
  Promotions use atomic UPDATE/RETURNING and choose oldest-waiting first.
  Newer pending jobs are processed first afterward by the timestamp
  scheduler, subject to its existing two-minute anti-starvation guard.
- A failed customer request stops only that request. No PO number or
  database slot is reserved for a failed, unpersisted submission.
  Every accepted request ultimately needs a unique randomized numeric PO,
  validated against the database. External emails, invoices and payments
  must be protected by their own idempotency rules.

## Source files and integration prerequisites
- `submission-admission.mjs`: serial rate admission + deduplication,
  return lane `immediate` or `waiting`
- `high-volume-queue-schema.sql`: D1 private job state includes
  `admission_lane` and `waiting` (preview schema only)
- `waiting-job-promotion.mjs`: atomic bounded waiting-to-pending promotion
- `timestamp-priority-scheduler.mjs`: newest-first active job selection
- `submission-priority.test.mjs`, `project-dedup.test.mjs`,
  `waiting-job-promotion.test.mjs`: synthetic tests
- `../submission-feedback.js`: error helper, awaiting live form wiring

**Before deployment:** connect a secure first-party submit route to
the single global Durable Object, persist accepted payloads in restricted
storage, durably assign waiting/immediate D1 jobs, handle interrupted
writes/recovery, release overflow only after verifying capacity,
integrate job wakeups and DLQ monitoring, apply secure rate limits,
and test simultaneous submissions plus unavailable storage and payment
providers. Updating the preview source does NOT activate the new policy.
No production migration or load test has been run.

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
