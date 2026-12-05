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
