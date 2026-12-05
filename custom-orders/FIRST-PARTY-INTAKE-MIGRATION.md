# First-party website intake: Tally retirement

**Owner decision:** Tally is no longer used for new requests. All NEW
website forms must submit to an authenticated, first-party Cloudflare Worker
endpoint, with server-side validation, anti-abuse controls and private D1
records. The active public endpoint is not identified or deployed here.

## Live migration boundary
Older staging files currently still use `source='tally-live'`, including
`tally-intake.mjs`, `purchase-orders.mjs`, several agreement/signature
queries and foreign-key constraints. Do **not** swap only a source string
in production: this would break joins, approval validation, signature
invitations and existing purchase orders. Do not delete past orders or
the legacy source identifier used to read historical records.

Before deploying, identify the currently active first-party form route,
map its fields to the approved seven-form schema, create the schema migration
to support source `website-direct`, update all new-order joins, and ensure
older records remain readable. Disable retired /tally and /tally/live
ingress at the *router* only after ensuring no live flows still rely on it.

## Direct request requirements
1. New HTTPS POST to first-party server; origin / CSRF and signed session
   or other approved authorization where applicable, and bot protection.
2. Allocate a server-derived submission ID independent of visitor IP;
   treat retries using a scoped idempotency key.
3. Cloudflare edge's trusted `CF-Connecting-IP` is the visitor connection
   address only when Worker is reached directly from the visitor via
   Cloudflare. Treat forwarded proxy/third-party connections separately.
4. Persist private request audit with connection IP, UTC timestamp,
   one-second bucket, processing duration and status; redact fields and
   restrict access. Do not include IP in public invoices or PDF.
5. Generate random numeric `SBDD-YYYY-NNNNNNNN` numbers on server and
   enforce UNIQUE purchase_order with transactional write.
6. A duplicate PO returns HTTP 409 `PO_NUMBER_IN_USE`, halts only that
   submission and alerts the owner. Other concurrent submissions can
   proceed; no sequence number or reserved slot.
7. Atomic customer/order write, archive and signing rules; no processing
   success before verified persistence. Use server-verified PayPal data.
8. Explicitly decide IP notice / minimum retention. Rate limiting should
   combine per-IP / session / account and global abuse signals without
   rejecting legitimate shared-IP users. 1.0-second audit grouping is
   **not** a requirement to serialize requests or add a one-second delay.

## Status
- Preview branch: direct website connection audit default changed to
  `website-direct`.
- Legacy Tally handler and dependent database statements still exist.
- First-party route, D1 migration and full end-to-end tests are pending.
- Nothing in this staging directory is authorized for live deployment.
