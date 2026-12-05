# Security checks before native intake becomes active

This checklist applies to the preview-only project request, purchase-order, agreement and payment workflow. It does not certify that any deployment is secure or live.

## PII: two independent protections
- Edge: exact HTTPS origin allowlist, verified Cloudflare Turnstile, Cloudflare WAF/bot rules, strict body-size caps, rate limits, MFA for owner administration, least-privilege access.
- Storage/application: private D1 and document storage, one-time time-limited access tokens, owner-only client-name/PO history search, no customer names or agreements in publicly accessible pages, no raw PII in application logs, sanitized client milestone responses, versioned signing and access audit. Keep secrets outside repository and encrypt sensitive content where warranted.
- Protect signed PDF return workflow against wrong sender, wrong PO, stale revision, malicious attachment and retries; never auto-sign or infer consent from email replies.

## Payment: two independent protections
- Server-side invoice calculation: owner-approved itemizations, catalog rates, discount rules, existing verified deposit credits, integer-cent totals, immutable PO/invoice/revision, owner final invoice approval. PayPal processes card payment; website/Asana/Resend must never collect raw PAN, security code or payment credentials.
- Provider-side settlement: validate PayPal webhook signature and registered invoice IDs, independently retrieve provider status, compare exact expected amount and currency, reject partial payments or refunds/disputes, deduplicate events. Email and browser redirects are not payment evidence.
- Signed Section 4, full verified payment, client final approval, and owner release approval are separate gates before secure file release.
- Use expiring authenticated R2 links; record link open separately from verified download and then owner-selected Completed.

## Non-production release gate
1. Apply isolated schema to sandbox D1; verify transactional PO allocation and deduplication with two concurrent fictional submissions.
2. Configure Turnstile and Cloudflare firewall rules, exact allowed origin and backend hostname, salted IP rate limiting and private API/Resend/Asana secrets. Do not enable outbound flags until approved.
3. Run malformed-input, enumeration, forged webhook, replay, wrong signer, double invoice, partial payment, cross-order access and download tests.
4. Keep current Tally form and live checkout unchanged until full replacement and rollback have been tested.
5. Enable staged access first, sandbox intake second, and owner-only Resend/Trello-free? No: Asana notifications only when explicit owner approval is recorded.
6. Never assign fixed due dates to reusable task templates; record actual task start and finish timestamps only.

Existing source checked: custom-orders/project-journey-worker.mjs has allowlisted origins, Turnstile verification, disabled-by-default flags, one-time token consumption and salted rate-limit support; existing custom-orders/payment-webhook.mjs validates PayPal event signatures and invoice references. Additional WAF rules, token configuration and runtime tests remain required.
