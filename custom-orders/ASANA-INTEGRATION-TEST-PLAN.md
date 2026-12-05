# Cloudflare → Asana private integration test

**Status:** SETUP ONLY. HTTP authentication and task creation from Cloudflare have NOT been tested.

## Target configuration (preview only)
- Worker: `scruffybutt-project-journey-preview`
- D1 binding: `JOURNEY_DB` -> `scruffy-journey-sandbox`
- Asana project: `1221188616871208` (Scruffy Butt Master Project Request & Delivery Workflow)
- Asana token secret: `ASANA_PAT` (presence verified in Worker settings; never commit or paste its value)
- Feature flags `JOURNEY_ENABLE_INTAKE=false`, `JOURNEY_ENABLE_ACCESS=false`, `JOURNEY_ENABLE_OUTBOUND=false`
- Public Worker subdomain disabled; customer site `project-journey-config.js` disabled.
- **No due dates** on reusable Asana tasks. Only record actual started/finished dates when they occur.

## Acceptance tests
1. Provision a **private**, authenticated test transport (for example Cloudflare Access + owner MFA, or local Wrangler test runtime). Do not expose a public test endpoint carrying `ASANA_PAT`.
2. Verify token with Asana `GET /api/1.0/users/me`, performed **server-side** with the bound `ASANA_PAT` secret. Return only a boolean and HTTP status family, never token or account PII.
3. Verify access to the exact Asana project. `403` means insufficient access; do not retry by putting credentials in URLs or a GitHub file.
4. With owner test approval, use a new fictional customer and unique stable sandbox submission key. Create a single Asana intake task with `[SANDBOX TEST]` prefix, PO, and no sensitive customer data or due date. Store Asana task GID in D1.
5. Replay the **same** submission key. Assert one order, one task, same PO and Asana task GID.
6. Force a simulated API timeout and confirm the outbox/reconciliation process safely checks for an already-created Asana task before any retry. The current `journey_events` attempted marker prevents automatic replay after an uncertain outcome, but a durable reconciliation mechanism is still required before launch.
7. Confirm `JOURNEY_ENABLE_OUTBOUND=false` means no Resend or other external production messages. Preserve live PayPal and old Tally routes.
8. Record success/failure in the Asana integration task. Do not mark the integration task completed until the actual Worker → Asana call and retry behavior pass.

## Deployment prerequisites
- Turnstile widget/secret and expected hostname for any test of `/api/project-journey/intake`.
- `JOURNEY_ALLOWED_ORIGIN` configured to the exact HTTPS preview site origin.
- `JOURNEY_RATE_LIMIT_SALT` set as a 32+ character Worker secret.
- Temporary test endpoints should be owner-only, separately gated, disabled after tests, and should never accept tokens supplied in URL query strings.
- Do not enable customer form, emails, or payment actions just to check Asana authentication.
