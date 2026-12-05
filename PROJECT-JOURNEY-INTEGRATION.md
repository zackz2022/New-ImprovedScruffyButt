# Project Journey and native Asana intake — preview integration contract

Status: **design contract only**. The `project-journey.html` page is present on this preview branch, but its API routes and the native form-to-Asana integration are **not deployed**. Do not direct customers here as an operational tracking service until end-to-end tests pass.

## Owner-approved event sequence

1. Website project request is validated server-side and assigned one unused, never-recycled PO. Create an Asana New Project task associated with client name and PO. A private owner-only historical purchase-order index makes existing/Completed records searchable.
2. Resend sends an owner new-request notification; Asana shows the PO, client and **Start Project** action and records delivery outcomes.
3. On Start Project, prefill **Sections 1–3 only** of the approved Customer Agreement from eligible request fields; leave unmapped applicable fields fillable. Owner signs before sending to the client. Send via Resend, verify send/delivery independently, receive and verify customer-signed return, privately file in PO folder and notify Asana **Next Task**.
4. After verified agreement and applicable deposit, move to In Design. Owner can send questions and design choices via Resend. Client may see a sanitized milestone timeline through authenticated Project Journey.
5. Moving from In Design to Start Invoice sends **Section 4 copyright transfer** through Resend exactly once. Signed return is matched to PO/revision, verified, filed, and opens **Finish Checklist**. Completing checklist opens final invoice editor without re-entering Start Invoice stage.
6. Owner approves prefilled, itemized final invoice; PayPal creates payment link; Resend sends invoice. Independently verified full settlement updates Asana and files receipt/invoice.
7. After release gates, privately deliver files, record verified download and acknowledgment separately, and show owner Complete Project. Completed creates immutable private `PO-{number}/Completed/` manifest/ZIP and closes Asana record.

## Client status API for `project-journey.html`

Routes shown are proposed and not currently implemented:

* `POST /api/project-journey/access`: body `{purchaseOrder,email}`. Apply IP/account throttles, a uniform outward success response for valid-looking requests, independent owner-backed lookup, no public client-name or PO enumeration. Create single-use, short-lived **opaque** access token stored only as a hash with expiry, user and project binding; dispatch signed link via Resend only to verified request email.
* `GET /api/project-journey/status`: requires `Authorization: Bearer <opaque-token>`, HTTPS, expiry and PO/user binding; return **only** `{purchaseOrder,stage}` where `stage` is one of `request`, `agreement`, `design`, `invoice`, `delivery`, `completed`. No client names, addresses, invoice amounts, direct document URLs, unfiltered Asana notes, or private files. Ensure `Cache-Control: no-store`, restrictive CORS and referrer policy, and rate limiting. Do not index page in search engines.
* The client link embeds the token as a URL fragment (`#access_token=...`) so it does not travel in the initial URL request. Client JavaScript sends token only in Authorization header; it clears fragment from browser history immediately.

## Required backend/storage setup

* The current preview Custom Orders Worker accepts Tally webhooks, and its private workspace is owner-only. It **does not** implement these public status routes or website-native intake; do not simply call its owner endpoints from public browser code.
* Implement a native signed request intake on a segregated endpoint with bot protection, CSRF/origin checks as applicable, request-size caps, server-side validation, submission idempotency keys, transactional PO allocation and Asana task creation on first submission. Store raw PII and forms in encrypted/access-controlled private storage, not public Github or public Asana projects.
* Use D1 as authoritative PO/status record and a private object store for agreement PDFs, final files and archive. Use Asana as work orchestration / authorized task metadata, not a public data store. Outbound and inbound Resend webhooks must be authenticated and deduplicated. Do not expose Resend or PayPal API secrets to browser.
* Preserve separate existing bookstore, service-checkout and custom-order payment paths. Do not copy sandbox keys into production.
* Keep Tally links working until native request intake passes a full fictional-data test. Then replace old `request.html` redirect and every Creative Services Tally CTA with native form links in the same reviewed change.

## Test gates

- Two simultaneous requests get distinct POs, but a repeated submission creates no duplicate Asana task or owner notification.
- Invalid email/PO never reveals whether client exists; rate limits and expired/replayed tokens behave securely.
- Owner-signed initial form precedes client-signed form, verified by exact PO/revision.
- Stage completion and client progress always agree; no other client's data can be read.
- Section 4 sends only on In Design → Start Invoice, exactly once per transition/revision.
- Invoice exactly matches the authorized quote plus approved additions less verified payments; PayPal success requires independent provider verification.
- Link open is distinct from file download completed; final Completed is owner-authorized, never triggered just by email pixel or link open.
- Full test includes inaccessible owner routes to unsigned users, safe error messages, keyboard/mobile accessibility, rollback instructions, and explicit production approval.

## Preview files

- `creative-services.html`: preview-only link to Project Journey
- `project-journey.html`: public-facing lookup UI, currently **non-operational until API exists**
- `custom-orders/workspace.mjs`, `custom-orders/tally-intake.mjs`, `custom-orders/schema.sql`: existing workflow implementation to extend in isolated preview and verify before deploying.
