# Scruffy Butt internal form field contract (preview)
All customer request details originate at the Scruffy Butt website, not Tally. These canonical IDs are **not** DOM element IDs; use `data-field-id` consistently on any request, agreement, invoice, or Section 4 control.

| Canonical field ID | Original request HTML ID | Current intake API property | Destination forms |
| --- | --- | --- | --- |
| `client.name` | `client-name` | `name` | Agreement, invoice, Section 4 |
| `client.email` | `client-email` | `email` | Agreement, invoice, Section 4 |
| `project.service` | `project-service` | `service` | Agreement, invoice, Section 4 |
| `project.description` | `project-details` | `description` | Agreement, invoice, Section 4 |
| `project.requestedDate` | `requested-date` | `requestedDate` | Agreement, invoice, Section 4 |
| `project.purchaseOrder` | Assigned by Worker, not user input | `purchaseOrder` response | Agreement, invoice, Section 4 |

Implementation:
- `project-request-preview.html` captures canonical fields, validates, and converts them to the existing Worker intake request shape. This keeps the current API contract unchanged.
- On **confirmed acceptance only**, show the PO and clear the input controls; rotate the submission idempotency UUID for the next request. On errors, keep the data and same UUID for safe retry.
- `project-fields.mjs` provides `canonicalRequest`, `readRequestForm`, `legacyRequestPayload`, `fillMatchingFields`.
- `internal-agreement-prefill.mjs` creates a draft with the same canonical IDs **only after owner approval** and attaches the PO. Future invoice and Section 4 views should reuse that exact field record, adding their own distinct IDs for approved extra billables, actual hours, and copyright scope.
- Server-side, the current Worker stores the five request attributes as columns in `journey_orders`; reconstruct the canonical field record from those saved columns by PO. Do not trust client-submitted invoice prices, payments, signing flags, task GIDs, or approval status.
- **Never pass customer data via public URL query parameters or browser localStorage.** Owner-only pages must fetch the canonical record through an authenticated endpoint using the exact PO with access checks. Do not render private prefilled agreement data in a publicly served static file.
- The upstream request may change before approval; ensure approval revision and immutable document snapshot are stored for each signed agreement or invoice. Do not overwrite signed or filed versions.
- `project-journey-config.js` and intake/outbound flags stay disabled until safe sandbox testing and verification, then separately authorize production activation.

These files establish field identity and draft mapping only; they do **not** complete Asana task action wiring, authenticated form retrieval, verified signatures, invoice API calls, Resend delivery, or final rights transfer.
