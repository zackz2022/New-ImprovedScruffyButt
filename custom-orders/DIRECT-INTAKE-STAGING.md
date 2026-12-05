# First-party direct request integration — preview checkpoint

This implementation is staged on `preview/online-agreement-signing`,
**not deployed or enabled on the public site**.

## Customer form
- `../request.html` includes client name/email, requested service,
  project description, optional customizations and preferred delivery date.
- `../request-direct.js` provides a single-flight submit lock, stable
  retry key, Turnstile, and status messages for waiting/processing and
  capacity errors.
- `../request-config.js` sets `enabled:false`. Never enable before
  authenticated Cloudflare staging tests and a valid public site key.

## Server pathway
- `direct-intake-worker.mjs`: first-party POST `/api/custom-orders`;
  it is **not currently routed to production**.
- `direct-website-intake.mjs`: validates Origin, payload size, fields,
  UUID retry key, and Turnstile; creates a private HMAC project
  fingerprint and invokes the global Durable Object.
- `global-admission-object.mjs` + `submission-admission.mjs`:
  globally 50 immediate / rolling 30 seconds, up to 100 total accepted /
  rolling 120 seconds; overflow enters waiting state. Duplicate keys and
  identical verified project details reuse a canonical submission ID.
- Successful first-party persistence stores customer details in private
  R2 and D1 job metadata, not public GitHub or queue messages. The
  processing Queue receives only the opaque job ID.
- Server timestamps and request IDs are authoritative; no client price,
  PO, paid flag, or signature is trusted.

## Required before enabling real submissions
1. Deploy to an **isolated preview Worker** and create private D1, R2,
   Queue and global Durable Object resources. The file
   `wrangler.preview.example.toml` is a template only; its identifiers
   are intentionally placeholders.
2. Apply the preview D1 job and connection audit schemas and check the
   real Cloudflare runtime. Protect IP and customer records with
   owner-only access and a reviewed retention policy.
3. Configure `TURNSTILE_SECRET`, `DEDUP_HMAC_SECRET`, and
   `INTAKE_INTERNAL_SECRET` in Worker secrets, never in GitHub or
   public JavaScript. Add only the Turnstile **site key** in the
   public configuration after staging verification.
4. Register a same-origin secure route, TLS, WAF/bot controls, origin
   and CSRF defenses, restricted storage permissions, and monitoring.
5. Implement a **recovery sweeper** for interrupted Durable Object
   admission, R2 writes, D1 commits, Queue publish and lost responses;
   verify an existing job before permitting a retry. A successful
   202 must not be shown before durable request persistence.
6. Complete Queue consumer integration, waiting-state promotion,
   newest-first timestamp selection with 120-second fairness guard,
   dead-letter queue, owner alerts and safe idempotency around
   purchase orders, invoices, signed PDFs, PayPal and outgoing emails.
7. Fix and verify any remaining older Tally-keyed **historical**
   database joins before new `website-direct` orders use agreement
   and payment workflows. Do not delete historical records.
8. Run all new unit tests and real isolated Cloudflare tests:
   5 simultaneous duplicate clicks, 50/51/100/101 submissions,
   30/120-second window boundaries, WAF/Turnstile errors, R2/D1
   partial writes, Queue outages, app restart, and iPhone/Android/
   desktop accessibility.

## Caveats
No real customer submissions, payments or messages were sent.
The intake endpoint, queue consumer and disabled form are incomplete
until the staging infrastructure, recovery, and verification exist.
Nothing here authorizes changes to live payments or pricing.
