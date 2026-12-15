# Private intake PDF rehearsal

This is a separately enabled sandbox check. It does **not** replace approved
production agreements and does not turn old simulated signatures into evidence.
The two visibly nonbinding documents use the existing draft record's PO,
revision and project details. Neither signer is impersonated.

1. Reconcile this change with the actual preview deployment source before
   replacing any Worker. On the intended **private preview database only**,
   apply migration `0019_sandbox_intake_signatures.sql`.
2. Confirm the existing copyright rehearsal's configured fixture is the same PO,
   sandbox PayPal, the existing distinct owner and test-client Cloudflare Access
   applications and accounts, and the private R2 binding. Set
   `JOURNEY_ENABLE_SANDBOX_INTAKE_PDFS=true` on that sandbox only. Keep public
   intake, outbound and Asana switches off. No other environment enables this.
3. Open All Agreement Forms for the fixture and select the sandbox intake PDFs.
   As the authorized owner, preview both draft PDFs and type your own test
   signature. Use the designated test-client identity and its Access session
   for the next step; it cannot sign before the owner.
4. From either authorized view, preview and download both completed PDFs. Verify
   their PO, revision, different document titles, both typed names and timestamps.
   Confirm the two bytestrings match the private stored hashes. Repeat the same
   submit; it must not make an additional signing record or replace PDF bytes.
   Check on iPhone and with keyboard only. If filing is interrupted, use Retry
   filing instead of signing or paying again.

No test here charges PayPal, sends an email, changes the project stage, or
unlocks Section 4. The two PDFs are filed under the same PO in private R2.
The existing reviewed intake-file and closeout controls remain separate;
this helper does not automatically attest a pair into the final archive.
Production needs the real approved agreement/waiver templates and a separately
verified customer-signing and archival path; do not use these rehearsal terms.

Local verification: `node project-journey/sandbox-invoice-tip.test.mjs`.
