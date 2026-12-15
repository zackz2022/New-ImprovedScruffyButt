# Purchase order assignment and task ownership — Scruffy Butt Project Journey

Status: implementation specification on preview branch. Not permission to enable payments, email, or intake.

## One authoritative PO

Cloudflare D1 `journey_orders` is the source of truth. Each validated NEW project request gets one non-reused `SBDD-YYYY-NNNNNNN` PO, derived from its inserted D1 order ID after idempotent intake. Re-submission of the same request returns the same PO; different content under a reused submission key is rejected. Returning customers with a genuinely new approved request get a new PO; revisions within the same project retain its PO and increment revision. Archived projects retain their original PO when reopened; do not reuse or renumber POs. D1 must enforce unique submission keys and PO values, atomic allocation, no sequence reset, and no allocation solely from browser fields or Asana.

## Ownership and handoffs

1. **Website form / Cloudflare intake (technical owner):** validate Turnstile, customer request, selected services/add-ons and idempotency. Create D1 order and PO. The website only displays the server-issued PO. Never trust a browser-supplied PO.
2. **Asana task creation (workflow owner):** create or find exactly one master Asana intake task per PO. Task title uses `PO <number> — <service category>` without client PII. Put client details and private record references only in restricted fields/links. Save Asana task GID back to the same D1 order. Assign the intake review task to the business owner until explicitly delegated; do not assign tasks to customers. Owner reviews and uses the Start Project action.
3. **Pricing / approved estimate (owner approval):** calculate under the CURRENT approved pricing and deposit rules, capture the signed approval and immutable quote revision. Do not alter rates, discounts, thresholds, or legal agreements as part of PO assignment.
4. **PayPal invoice service (server implementation):** after owner approves each charge stage, create invoice via PayPal Sandbox API with `detail.reference = PO`, separately for upfront and final invoice revisions; keep the same PO for every invoice of that job. Save returned PayPal `INV2-` ID, currency, approved expected cents, revision and phase in `journey_payment_invoices` before sending the link. Idempotent retry must return the existing invoice, not issue another. Do not guess PayPal IDs from sharing links.
5. **Payment verification (security owner):** accept only authentic signed, timestamp-checked webhook; independently retrieve the invoice from PayPal and require matching `INV2-` ID, `detail.reference`, amount/currency, paid status, transactions and refund checks. Dedupe webhook event and payment references. Failed/partial payments stay pending.
6. **Asana payment and delivery (workflow owner):** update the existing Asana PO task after provider-side verified settlement; don't create a second project/PO. Link invoice IDs, verified receipt, agreement forms, customer communications, stages and owner decisions to that PO. Resend delivery is gated by owner confirmation and existing consent/terms.
7. **Filing and archive (operations owner):** keep a private PO-indexed folder and history; completed and reopened work uses original PO. No public customer records.

## Example: isolated Sandbox fixture

PO `SBDD-2026-0000008` belongs to sandbox order ID 8, PayPal invoice `INV2-WM6W-EDVD-LFAG-V2LM`, amount USD 1.06 (106 cents), phase upfront/revision 1. This fixture is NOT a real client order or production pricing example. Do not link it to other customers, mark it paid manually, or enable live processing to test.

## Work allocation (existing Asana master worklist)

- Intake/registry: assign and track server-side creation, idempotency, returning-client history and owner Start Project action.
- Invoice automation: implement approved quote -> PayPal invoice API -> D1 registration with same PO.
- Final invoices: reuse PO with revision/phase; owner-reviewed editable billable items and verified prior credits; approved pricing preserved.
- Payment integrity: signed Sandbox webhook + independent provider lookup + replay protections.
- Filing: single PO record with restricted links, receipts and final archive.
- Tests: competing submissions; retries and duplicate Asana/invoice creation; multiple invoice phases; mismatched PO/currency/amount, unpaid/refunded invoices; return/reopen/archive; sandbox signed webhook. Keep `JOURNEY_ENABLE_WEBHOOKS`, `JOURNEY_ENABLE_INTAKE`, `JOURNEY_ENABLE_ASANA`, and `JOURNEY_ENABLE_OUTBOUND` false until separate approval and end-to-end tests pass.

No separate PO counter in Asana or PayPal. No Tally integration. Do not merge this preview branch without review.
