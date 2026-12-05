# Private electronic signing — staging design

These files are **not deployed** and do not create a public signing endpoint:
- `signature-schema.sql` introduces one-time invitation and signed-record tables in D1.
- `signature-records.mjs` prepares SHA-256-bound invitations and stores signed payload/PDF evidence against the same purchase order and latest approved revision.
- `agreement-signing-preview.html` / `agreement-signing-preview.js` remain fictional, browser-only demos.

## Before enabling production
1. Use a separate D1 testing database and run `signature-schema.sql` after the existing schema.
2. Implement owner-only invite issuance and verified recipient authentication. Deliver single-use tokens through a private email flow; never put tokens, names, signatures or PDFs in GitHub, URLs exposed to analytics, or logs.
3. Serve the **exact owner-approved Sections 1–3 PDF and privately negotiated Section 4**, verified against the invite's agreement SHA-256, before collecting initials or a signature. Require confirmation of consent, completed NDA/liability provisions where applicable, and matching service selections.
4. Generate the actual signed PDF **server-side** from that approved document with initials and signature evidence. A typed or drawn name alone is not proof of recipient identity. Store time, version, document hash, consent and signing evidence behind restricted Cloudflare Access/Worker authentication.
5. Validate intended signer, token expiry/replay, purchase-order ownership, agreement revision, payload and PDF consistency on the server. Add abuse prevention, audit logs excluding private content, recovery and retention policy.
6. Confirm signed record and downloadable PDF in private owner workspace; only then make it eligible for manual agreement verification. Connect the invoice to PayPal's server-side verified invoice and capture records, never client-provided 'paid' flags.
7. Test on iOS Safari, Android Chrome, and desktop; test replay, expired invite, wrong PO, stale revision, missing initials, refused AI use, failed uploads, and PDF integrity.
8. Obtain legal review of consent, copyright transfer, liability, e-signatures, confidentiality and record retention before real customer use.

**Do not apply this staging schema to production or merge the branch until the full secure signing route and tests are implemented and reviewed.**

## Signed PDF packet generator (preview branch)

`signed-packet.mjs` merges the exact approved Sections 1–3 and Section 4
PDFs, optionally approved NDA and copyright documents, then adds a separate
execution record page with project initials, signature, timestamp and
approved monetary terms. It hashes the source PDFs before using them.
It does **not** claim the recipient was authenticated or that a PDF is legally
executed merely because a typed name or drawing was submitted.

From the `custom-orders` directory, install its scoped dependency and
run the offline PDF structure tests:

```sh
npm install
npm run test:packet
```

The module is intentionally not called by the public demo or a deployed
endpoint. A future authenticated Worker must independently verify the
invitation, signer, PO, latest approved revision, full PDF text and
consents, then generate a server-side packet from owner-approved source
documents. It must compare the final assembled PDF against that approved
source set and persist the bytes through the private, one-time signing
transaction. **Do not accept a PDF supplied by the browser as the signed
official agreement.**

Before the end-to-end test, update the staging invite data model so the
hash bound to an invitation represents the exact concatenated approved
agreement source set. No invitation should be activated while its source
hashes are inconsistent. Require individual document hashes for approved
NDA/copyright appendices and confirm there is exactly one signature.

## Approved document set binding

`agreement-manifest.mjs` computes a SHA-256 digest of an ordered manifest
containing the purchase order, approved revision, project amount, included
hours, and individual hashes of Sections 1–3, Section 4, and any appendices.
`prepareSigningInvite` now requires this **whole-packet manifest hash**.
Old invites created with a single PDF hash must be revoked and reissued
before a staged signing implementation can use them.

`packet-handoff.mjs` verifies that the approved document manifest matches
the invitation and submitted terms before assembling the PDF. Its signature
timestamp comes from the server. The interface is internal-only and not an
authenticated route. The tests in `packet-handoff.test.mjs` cover changed
Section 4, changed approved prices, wrong invitation hash and refused AI
authorization.

Before activation, implement authenticated invite access, agreement preview
of all required pages, identity and consent verification, atomic one-time
invite consumption, verified signed PDF persistence, and secure delivery.
The existing signing storage function is not yet integrated with the packet
handoff. Never expose the invitation token to analytics or public logs.

## Internal authenticated finalization bridge

`finalize-signature.mjs` verifies a one-time invitation against its
token hash, expiry, latest approval revision, owner purchase order and
**already authenticated** email address. It calls the manifest-checked
packet assembler and then atomically consumes the invitation and files the
signed PDF using the same server-generated timestamp. Records are marked
for owner review, **not automatically legally verified** or paid.

This is an internal function, not a public route. The caller must provide
verified customer authentication, CSRF and rate limits, and fetch the
owner-approved PDF bytes from protected storage. The function **must never
receive approved document bytes from a public browser payload**.

The current D1 signed PDF storage limit is 1.5 MB; the finalizer refuses
larger packets. A larger signed agreement requires a separately reviewed
private R2 storage flow. Do not deploy until integration tests confirm
one-time consumption, race handling, reject-on-revision-change, protected
download, and receipt delivery. Payment reconciliation stays in the
PayPal server-side verifier, not the signing finalizer.

## Email-address verification gate (staging)

The `email-verification.mjs` helper issues an eight-digit, 10-minute
single-use code for the invitation and uses an HMAC-SHA-256 digest rather
than storing plaintext codes. The correct code issues a 15-minute signing
session; verification is limited to five attempts. Both the invite token
and email session are now required by the private signature finalizer and
are consumed in the same D1 batch as the signed record.

**Before any live use**, an owner-authorized sender must deliver the code
to the **stored invited email**, and a trusted route must verify the code.
Keep the `hmacSecret` in a Worker secret, never in GitHub or browser code.
The verified email address must be determined by the server-side challenge,
not supplied as a free-form client claim. Do not log code, token, session,
signed PDFs or customer agreement content. Add rate limits on issuance and
verification, IP/replay abuse controls, retry/recovery, delivery failures,
and end-to-end tests on an isolated D1 database. Never enable production
routes or send real customer messages without completing these safeguards.

## Restricted Resend code delivery (preview only)

`signing-code-delivery.mjs` reuses the existing Resend helper to send an
8-digit code **only** when `SIGNING_EMAIL_SANDBOX_ENABLED=true`, the invite
belongs to the currently approved fictional order, and the stored customer
email exactly matches `RESEND_TEST_RECIPIENT` on a Resend testing domain
(`*.resend.app`). The HMAC key must be stored as Worker secret
`SIGNING_CODE_HMAC_SECRET`. The Resend API key is also a private Worker
secret. The return value contains delivery metadata only, never the code.

This helper has no HTTP route and has **not sent an email** or been deployed.
Actual Resend sandbox delivery needs integration verification with the
existing configured test sender. A failed Resend send after code issuance
leaves the one-time challenge locked; the owner must investigate and revoke
or reset the fictional invitation in the private test database. Never
silently reissue codes or email live customers from the testing helper.

Before live customer verification, replace this test-only address
restriction with a production-approved verified-delivery route, enforce
recipient identity and abuse limits, and integrate the verification form
without returning signing sessions to untrusted clients. A customer-typed
email address does not establish identity.

## Private verification form (staging only)

`signing-code-page.mjs` renders the iPhone/Android/desktop code-entry
screen, with one-time-code autofill, accessible status messages and
locked/expired states. It has a restrictive CSP, no third-party assets,
no analytics, no-cache headers and no signing secrets in HTML. The form
POSTs to the relative private path `/signing/verify-code`. **That endpoint
has not been implemented or registered**, so this is not yet an active
customer flow.

A trusted Worker router must validate an invite-specific, HttpOnly,
Secure, SameSite session cookie before rendering. It must generate
and verify CSRF tokens, enforce server-side attempts, validate the code
with `verifyEmailChallenge`, then establish a protected signing session
without putting it in a query string or untrusted browser storage.
State changes (expired/locked/verified) must be read from D1, never
trusted from request parameters. The verified session must remain bound
to exactly one invite and its approved document manifest.

## Private verification route (staging only)

`signing-code-route.mjs` joins the server-rendered page to the
`verifyEmailChallenge` helper. It limits request size, checks Origin,
requires a server-provided CSRF token, rejects malformed codes, and puts a
verified session in a Secure, HttpOnly, SameSite=Strict cookie. It redirects
to `/signing/review`, which is **not implemented**. This route is **not
registered** in the deployed Worker. Tests in
`signing-code-route.test.mjs` cover its fail-closed request checks.

An upstream trusted router must **first** authenticate an invite-bound
session, populate `context` from private server state, limit requests and
issue a CSRF token. Neither the email address nor the invite ID or token
may be accepted merely from HTML form fields. The review/signature route
must read the HttpOnly cookie, independently check its hash and expiry in
D1, and bind it to the same invite before showing approved documents or
filing a signature. Add realistic D1 integration and concurrent-request
tests before any activation.

## Private final review and single signature page

`agreement-review-page.mjs` renders the customer-facing mobile form from
**server-owned** PO, revision, approved amount, included hours and approved
document list. Document PDF links use relative protected URLs; the authenticated
router must serve the exact owner-approved, manifest-hashed documents from D1
or private storage and reject anyone outside the verified invite session.

The page requires one final typed electronic signature, four policy initials,
an explicit acknowledgement that all documents were reviewed, AI/gallery/photo
consent choices, the copyright transfer choice, liability acknowledgement and
an NDA acknowledgement when required. The parser returns **only the customer's
choices and signature**—not the approved price, PO or document hashes.

This module has no live route. Before activation, implement the protected
`/signing/review`, `/signing/document/:index`, and `/signing/complete`
routes with same-site CSRF validation, trusted invite/session lookup, document
set hash checks, strict request limits, consent validation and server-side PDF
assembly/storage through `finalizeVerifiedCustomerSignature`. Drawing a
signature with a stylus/finger is not yet implemented on this private page;
the earlier public-facing demonstration must not be used for real signatures.

## Private agreement review route (preview branch)

`agreement-review-route.mjs` is an **unmounted internal handler** for
`/signing/review`, `/signing/document/:index` and `/signing/complete`.
It requires an already authenticated invite-bound context, an HttpOnly
verified-email session cookie, D1 invite checks, and exact owner-approved
manifest hashing before serving any PDF or taking a signature.

The host must implement `loadOwnerApprovedDocuments(inviteId)` using
private server-side storage, never browser fields or public downloads. It
must also construct `context` with the authenticated customer email,
name, invitation ID/token and CSRF secret solely from protected server
state. The handler parses choices, validates CSRF, then calls the private
signature finalizer. It returns only a filing acknowledgment—not signed
agreement bytes, payment information, or authentication secrets.

**The route is not mounted, tested end-to-end or deployed.** Before
enabling it, add a real protected owner-approved document source and
invite-bound cookie/session initiation, verify document labels and required
appendices against that source, thoroughly test D1 one-time consumption
and concurrency, and perform mobile/desktop and privacy reviews. The
email verification page's upstream secure context remains to be built.

## Immutable owner-approved document storage (preview branch)

`approved-documents-schema.sql` adds private D1 tables for one approved
document set per purchase order and revision. The PDF files, their sequence,
individual SHA-256 hashes, approved total and included hours are bound to
the overall signing manifest. Section 4 remains unique to each approved
job. Changes require a newly approved revision, not an overwrite.

The internal `saveOwnerApprovedDocuments` function must be called
**only from owner-authenticated, owner-authorized tooling** after
approving Sections 1–3, private Section 4 and any required attachments.
It does not provide a public upload endpoint. Each stored PDF is capped
at 1.5 MB for this D1 staging implementation.

`loadOwnerApprovedDocuments` checks that the invitation remains current,
retrieves the private documents in their approved sequence and rejects
altered PDFs and manifest mismatches. `approved-review-adapter.mjs`
connects this loader to the protected review handler; it is intentionally
not mounted on the public Worker.

**Setup/testing:** Apply `schema.sql`, `signature-schema.sql` and
`approved-documents-schema.sql` to a separate test D1 database
with foreign-key enforcement enabled. Test storing and reading
fictional PDFs and verify invite concurrency/revocation. These schema
changes have not been applied to production or tested with D1.
An authenticated invite/session bootstrap and delivery pipeline remain
necessary before real customer activation.

## Private R2 + restricted Google Drive and Asana synchronization

The approved target architecture is:

1. **Cloudflare R2**: private primary archive for *owner-reviewed* signed
   agreements. No public bucket, website URL, CDN distribution or unsigned
   public download links. Object names use a hashed internal source ID and a
   content digest, never customer names or email addresses.
2. **Cloudflare D1**: order, consent, signed-document hash, review status,
   R2 object registry and idempotent synchronization queue.
3. **Google Drive**: one restricted backup file in a business-owned folder
   with least-privilege access. No link-sharing or customer data in folder
   names. The upload adapter must verify the exact SHA-256 of the R2 bytes,
   search by an idempotency key, and store only the returned file ID in D1.
4. **Asana**: only a project task/status and purchase-order reference. Do
   **not** upload signed PDFs, signatures, private links, customer photos,
   full addresses, payment credentials or agreement contents to Asana.
5. **Resend**: customer notification only once an approved delivery route
   exists. Never email signing secrets in a project tracking message.

Preview source files:
- `archive-sync-schema.sql`: private archive registry and provider queue
- `private-archive.mjs`: owner-reviewed-only R2 content-addressed storage,
  hash verification and retry-safe D1 queue insertion
- `restricted-sync.mjs`: provider-agnostic, fail-closed restricted Google
  Drive PDF backup and Asana metadata-only task update
- `private-archive.test.mjs` / `restricted-sync.test.mjs`: fictional mock
  checks; these tests have **not** yet been executed

**Not yet connected or deployed:** No provider OAuth/token handshake,
Drive folder creation, Asana project selection, sync job scheduler,
claim/lease/retry worker, live D1 migrations, signed PDF R2 migration,
production security review, or actual backup upload has occurred.
`restricted-sync.mjs` requires injected owner-authorized providers and
has deliberately no embedded credentials or network logic.

To prepare an isolated Cloudflare test deployment, provision a private R2
bucket and separate D1 test database; apply migrations with foreign keys
enabled; use scoped Cloudflare bindings; keep Worker secrets outside source
control. For Drive, approve a business-owned **restricted** folder and
minimal Drive permissions. For Asana, approve a project and minimal task
permissions. Configure per-provider retry queues, alerts and reconciliation,
then test only with synthetic PDFs and fictitious orders. Do not activate
backup or notifications for real records until access scopes, retention,
privacy policy, backups, revoke/delete handling and signed-record
consistency are reviewed.

**Transition caveat:** Existing preview code still stores signed PDF blobs
in D1. R2 is a **new archive layer**, not yet the sole live source of
document bytes. Moving all PDF bytes out of D1 requires a separate tested
migration and safe owner-only fallback. Multiple backup destinations
increase exposure unless access, retention and audit logs are controlled.

## ONE final master PDF per customer project (owner-approved design)

The owner requested a single downloadable backup per completed project,
not separate Drive copies for agreements, invoice and receipts. The final
backup is named `<purchase-order>-v<revision>-master-project-record.pdf`
in a restricted business-owned Google Drive folder.

Ordered packet contents:
1. Cover sheet identifying the one purchase order, approved agreement
   revision and component contents.
2. Signed Sections 1–3 and project-specific Section 4 (including electronic
   signature, initials, applicable NDA and copyright decisions).
3. Any additional separately signed forms not already within the agreement.
4. Verified initial-payment receipt **only for split-payment projects**.
5. Final invoice, including approved credits and remaining balance.
6. Independently verified final-payment receipt.
7. Other independently verified payment ledger/confirmation PDFs.

For a paid-in-full project, omit the nonexistent deposit receipt. A master
packet MUST NOT be created without owner review, verified final settlement,
matching transaction IDs and source PDF checksums. No simulated, estimated
or unverified receipt can appear as proof of payment.

Implementation on preview branch:
- `master-project-pdf.mjs` builds the single final PDF, preserving all
  component PDF pages and recording each component digest.
- `master-archive.mjs` stores it under a content-addressed private R2
  key and queues one final Drive backup and one Asana metadata update.
- `restricted-sync.mjs` refuses to back up individual source documents
  to Drive; the originals remain separate and private in R2 for audit.
- `private-archive.mjs` preserves individual signed originals in R2 but
  no longer queues them for external backup.
- `master-project-pdf.test.mjs` exercises paid-in-full, split-payment,
  document ordering, missing receipts and mismatched purchase orders.

There is **no project-count threshold or batch transfer trigger**:
each eligible project queues its own final packet. The finalized master
file is immutable for its revision. If a revised invoice/receipt is
necessary after filing, use a new authorized amended archive version,
preserving the original audit history; do not silently overwrite records.

Not yet deployed: actual signed documents, provider-created receipt PDFs,
final invoice and PayPal settlement proof must be retrieved by a trusted
private adapter; the verification callback must return immutable settlement
timestamps and verified transaction IDs. Run isolated D1/R2/Resend/PayPal
sandbox tests and ensure PDF sizes, access permissions, Google Drive
service credentials, sharing settings, backup verification and retention
are reviewed before processing real customer documents. No live files
have been uploaded as a result of this preview branch.

## Approved project retention schedule (2026-12-05 owner request)

- **Incomplete request:** 45 days after its last activity; then flag
  for owner review and closure, rather than silently deleting records.
- **Active projects:** retained in the active workspace, with a review
  after two years of inactivity. A two-year review is not automatic
  project cancellation or destruction. Completion can occur earlier;
  a project does NOT have to wait two years for archiving.
- **Completed projects:** after approval and verified final payment,
  create the single consolidated master PDF, archive in private R2, and
  queue a separate restricted Google Drive **Final Legal Archive**
  backup immediately. Each project remains a separate file.
- **Final legal archive:** the owner's intent is retention indefinitely
  for ownership, agreements, copyright history, receipts, and potential
  legal disputes. Periodic legal/privacy review can require exceptions
  or disposal of unnecessary personal information; never promise
  unconditional perpetual retention.
- **Legal hold:** preserve affected records and suspend deletion while
  a lawful hold or dispute is unresolved.
- **Destructive cleanup:** OFF. The classification function
  `retention-policy.mjs` only returns owner-review/archive actions.
  No deletion scheduler or provider lifecycle rule has been deployed.

The preview `policies.html` copyright Section 2 and customer-data
Section 8 include customer-facing disclosure. Existing signed agreements
and official PDF sections are not modified retroactively. Ensure the
owner-approved forms carry the final legally reviewed wording **before**
new customers electronically sign them. Do not retain verification
secrets, unnecessary customer source photos, raw payment instruments,
or unrelated sensitive material indefinitely.

For cloud setup: ensure R2 bucket lifecycle expiration is DISABLED for
final records; restrict Drive final folder access; disable accidental
auto-deletion/overwrite; track access logs, record digest, backup
confirmation, recovery tests and privacy/deletion exceptions. Provider
connections, scheduled transfers, lifecycle automation and live deployment
are still outstanding.

## Copyright ownership evidence purpose (owner clarification)

Permanent legal archiving has a specific documented purpose: preserving
evidence of the creator of each commissioned work, the identity of the
rights holder, the rights retained or assigned, signed transfers/licenses,
original and final work descriptions or hashes, agreement revision,
payment/consideration and dated approvals/delivery. The owner-approved
copyright disclosure on `policies.html` now states that purpose.

Keep the definitive signed assignment when rights are transferred; a
paid invoice or file backup alone is not evidence that copyright ownership
changed. Do not label a declined/unexecuted transfer as an assignment.
The legal archive may contain the minimum necessary original-work
fingerprints and ownership trail, but should not automatically retain all
temporary personal photographs, authentication secrets or unrelated
working files indefinitely. Access must be restricted, with audit logs
and lawful exceptions. Seek legal review before changing the customer's
previously signed agreement or implementing destructive retention.

## Federal copyright form with order-populated service terms

`federal-copyright-form.mjs` generates a private, owner-approved,
unexecuted copyright rights form PDF linked to the exact purchase order
and revision. It transfers service names, quantities, descriptions,
approved line prices, add-ons, customizations, total, included hours and
item-specific delivery terms from the **server-approved order snapshot**,
not from visitor-controlled form fields. Changes require a reviewed
new order revision and freshly prepared copyright form.

Required rights fields: author/creator identity, current copyright owner,
intended recipient, description of covered work, expressly included rights,
retained rights, third-party and AI limits, arrangement type
(assignment / license / no transfer), full-payment condition where an
assignment is intended, and authorized-signatory capacity. These fields
must be verified by the rights holder before issue; the adapter does not
infer that a client owns copyright simply by ordering or paying.

Federal references: 17 U.S.C. 101 (work made for hire), 201(a) (initial
ownership), 202 (ownership of a copy versus the copyright), 204(a)
(written and rights-holder-signed transfers), and 15 U.S.C. 7001
(electronic-signature rules for covered transactions). Federal copyright
law is primary; state contract law may still apply to noncopyright terms.

**Important:** A PDF draft or client acknowledgement alone does not
constitute a completed transfer. Before activation, implement a separate
verified rights-owner or authorized-agent signature and audit record,
customer acknowledgement as applicable, documented effective date,
the executed document's integrity hash, correct conditional payment check,
and review by a qualified U.S. copyright attorney. The preview form is
not sent automatically; no live signing endpoint is added. Original
approved Sections 1-3 and the privately delivered Section 4 are untouched.

## Business identity header and dated signed/completion stamps

`business-record-stamp.mjs` creates a business-record cover plus faint
red diagonal page watermark and a red status/date line, with separate stages:
`PREPARED - NOT SIGNED`, `SIGNED - COMPLETION PENDING`, and
`FINAL - COMPLETED`. The **finished date is only added after independently
verified closeout**; signing date and final completion date are separate.

Required trusted record data: legal/trade business name (Scruffy Butt Digital
Designs), business form (sole proprietorship, not LLC), authorized contact
name, business contact email, official website, operating city/state, masked
EIN, initial request date, approved terms date, assigned purchase order and
revision. Stamps explicitly state that a watermark does not transfer rights
or establish payment. The complete name/owner identity must match filed
business records; do not silently assume a DBA has been registered.

`federal-copyright-form.mjs` now requires the owner-approved business record
and inserts its cover into the **pre-signing** copyright draft. The final
master project archive uses the independent final stamp and verified
completion timestamp. Never tamper with or replace the signed original:
store the original and derived stamped copies with their own SHA-256 values.

**EIN security:** do NOT embed the full employer identification number in
customer-facing agreement PDFs, browser HTML, public source files or task
descriptions. Show only masked last four on customer versions. Supply a full
EIN to a verified requester only via a controlled and appropriately protected
tax document (such as IRS Form W-9), when required. The preview contains
no real EIN or secret identifiers.

Additional record/evidence checklist for eventual production: exact parties,
business-authorized representative and capacity; recipient contact; PO and
revision; initial request/subsequent revision dates; scope, agreed delivery
per item; add-ons and customization snapshot; pricing and taxes, approved
included/billable labor, cancellation/refund terms; work-identification
hashes and copyrighted elements; actual owner/agent signature and effective
transfer terms; e-sign intent and audit timestamp; payment confirmations;
customer approval, delivery and owner review; reproducible final PDF and
legal hold controls.

**Still required:** client-specific data binding, review of correct business
contact details, the actual verification/stamp invocation in the signed
execution handler, test runs on isolated environment, and legal review.
The dated final stamp is integrated into the preview master archive only;
no production routes have been activated. Date of *completion* comes from
verified settlement/closeout data, not client input. If payment and actual
project completion dates differ, use a separately approved actual-completion
record instead of calling a payment date a finished date.

## Reusable copyright form per customer request (design approved 2026-12-05)

The approved visual reference is the two-page black/gold/pink `COPYRIGHT
TRANSFER AGREEMENT` image, with client/project information on page 1 and
rights-holder execution plus customer acknowledgement on page 2. This image
is a visual reference **only** and is not yet a generated, legally reviewed,
fillable PDF or a deployed signing UI. Preserve branding and logical fields
when implementing the real responsive design.

`copyright-request-factory.mjs` provides the isolated, in-memory
preparation contract. Each owner-approved source inquiry and PO/revision
gets a newly cloned terms schedule and PDF, unique digest and recipient-bound
handoff. No previous recipient name, payment, signature drawing, initials,
email verification code or other customer state is used as a default on the
next request. `blankNextCopyrightForm()` returns the exact blank client
form state only after **both** confirmed secure delivery **and** independent verification that a copy of the request's exact PDF was filed under the correct PO/revision in restricted project storage, not earlier. The frozen,
signed, versioned business record is retained in private storage.

Required live workflow before any actual sending:
1. Owner approves customer inquiry, requested services, add-ons,
   customizations, terms, copyright owner and exact PO revision.
2. Privileged service generates a fresh branded copyright PDF from
   approved server-side order data. Do not autofill from browser guesses.
3. Store that PDF in immutable owner-approved document set and bind its
   SHA-256 into the invite manifest. Show actual complete PDF to signer.
4. Authenticate recipient using one-time private invite and independently
   verified email challenge; do not reuse the invite or an old PDF.
5. For a transfer, obtain the **actual rights holder's** authenticated,
   recorded signature, separately from the recipient's acknowledgement.
   A customer-only signature cannot transfer the creator's copyright.
6. After delivery is confirmed AND the exact immutable PDF has been copied\n   into the restricted project filing system and its checksum verified,\n   replace the data-entry UI with a fresh blank instance of the same design.\n   Never delete, overwrite, or clear the archived customer request. Record\n   delivery and filing receipts privately.
7. After signing and owner review, retain the executed original and
   independently stamped final PDF in the customer's isolated restricted
   legal archive; create a fresh blank next request.

**No live email dispatch, secure production link, D1 migration, or
authenticated rights-holder signing endpoint is installed by this change.**
No existing signed form or original approved Sections 1-3 PDF is replaced.
Run tests, connect each service adapter securely, verify both iPhone and
Android drawing behavior, and obtain legal review before publication.

## Clarification: copy the template; never delete a previous request

`authorizeCopyrightFormReset()` is the staging barrier for changing the
**visible editable UI** to a freshly instantiated blank form, not clearing
databases, removing files, or deleting the previous customer's record.
It refuses to authorize a reset unless the backend supplies independently
verified secure-delivery and restricted-project-filing receipts both
identifying the same purchase order, revision, recipient and PDF SHA-256.
The restricted primary copy must exist, be checksum verified and retain its
source original. A successful email send alone is insufficient.

Retain original inquiry, approved revision, generated form, verified delivery
receipt, and all later signature, final PDF and payment/ownership evidence
in their respective PO-specific records. Never carry any names, initials,
drawn signature, email codes or other customer values forward into a
new customer entry. The standard design is recreated from a pristine
template. Verification of actual storage and mail provider results remains
a production integration prerequisite; receipt flags may not originate
from customer/browser-provided input.

## Immediate owner escalation if PO assignment fails

PO registration must **fail closed**. A duplicate PO returns HTTP 409 and
`PO_NUMBER_IN_USE` ("PO number in use already") without creating any
replacement. Other failures stop processing with a server error.
The checked agreement-preparation path now attempts an owner alert before
returning; failed atomic Tally intake attempts an alert tagged
`PO_ASSIGNMENT_UNCONFIRMED` before returning HTTP 503.

Required **private environment** configuration (never commit values):
- `PO_ALERT_TO`: verified, owner-controlled notification mailbox
- `RESEND_PROJECT_FROM`: verified Resend sending identity
- `RESEND_API_KEY`: Resend API secret

`purchase-order-alerts.mjs` emails the owner's configured mailbox with
an error code, opaque request ID, affected PO if known and required action,
without attaching customer details, signatures, invoices, or uploaded files.
Each logical failure has a stable Resend idempotency key to reduce duplicate
alerts. A provider acceptance response is **not proof of inbox delivery**.
If the alert cannot be accepted, the request remains stopped and the
agreement handler reports notification failure; errors are not silently
replaced by another PO. Intake returns 503 if its atomic batch fails.

**Not yet live:** Configure a real owner mailbox, run the preview tests in
an isolated worker with a mock or restricted Resend account, verify provider
delivery and operational monitoring, then separately authorize deployment.
The code is on the preview branch only. No actual notification has been sent.

## Independent PO assignment and randomized numeric identifiers

All **new** purchase orders are generated as `SBDD-YYYY-NNNNNNNN`,
where the final eight digits are cryptographically random (not sequential).
The UTC year is a label, not a sequence or slot counter. Failed assignments
do not reserve a PO, consume any queue position or hold space for that order.

The database enforces a UNIQUE purchase-order value and a one-PO-per-source
primary key. If two requests collide on the same PO, only the colliding
request receives `PO_NUMBER_IN_USE`, HTTP 409, with owner escalation.
It is **not** automatically replaced with a new number for that request.
Independent submissions from other IP addresses can continue concurrently,
start or retry their own end-to-end workflow, and receive unrelated random
POs. A request retried with the same source ID reuses its already committed
PO, preserving idempotency. If a failed request is reviewed/restarted later,
it can receive a new independently generated number when there is no
existing committed assignment.

The Tally intake transaction remains atomic, and any failed transaction
is scoped to that webhook invocation; no global processing lock exists.
No customer IP address is used to determine PO ownership (the verified
submission/source ID is the identity). No existing PO, pricing rule,
invoice or legal record is modified by this change.

Eight decimal digits have a finite collision probability; server-side
uniqueness checks remain mandatory. The numeric format fits the existing
`[A-Z0-9]{8}` validators without invalidating legacy letter-containing
POs. Tests cover the concurrency scenario but must be executed before
production release.

## Concurrent IP connection audit (one-second timing)

Preview code: `request-connection-audit.mjs`,
`request-connection-audit-schema.sql`, and associated tests.
The verified signed Tally intake stores independent request IDs,
UTC received timestamps, `second_bucket=floor(epoch_ms/1000)` (1.0s),
measured processing duration in milliseconds, result code, and the
Cloudflare `CF-Connecting-IP` connection address where available.
`X-Forwarded-For` and customer-provided IP values are NOT trusted.
This is **not** a 1-second pause or an IP-address-based request queue.
Different submissions can be received in the same time bucket; PO identity
continues to derive from authenticated Tally submission ID, not IP.

**Important:** The signed Tally webhook's network IP normally belongs to
Tally, not the end customer. It is labeled `webhook-provider`. A future
direct form endpoint may label its verified Cloudflare edge IP as
`website-visitor`, but that endpoint must have its own authentication,
abuse protection and privacy notice before use. Never claim to know the
original visitor IP from the signed Tally request.

Before production: apply the private SQL migration, restrict reads to owner
admin, decide whether visitor IP collection is necessary, state it in
the website privacy policy, and implement/approve retention (suggested
30 days, subject to legal requirements). Consider Cloudflare WAF rate
limits and bot protection keyed to verified client traffic, and
signed webhooks validated by HMAC and provider settings. Avoid blunt
one-IP-one-order throttling: NAT, business networks and families share IPs.

The connection audit write is best-effort after validated webhook processing.
A failed audit does not cause another customer's workflow to stop.
For stronger audit guarantees, add durable queue/outbox and storage-health
monitoring before enabling live submission. Unit tests are committed but
have not yet run against a real Cloudflare D1/Workers environment.
