# Service checkout sandbox

Service Checkout uses the eight-service checkout catalog in `catalog.json` and the checkout pricing rules in `pricing.js`. The server resolves service IDs, add-on IDs, and quantities against that catalog. The Creative Cart inquiry flow continues to use its own quote policy. A quote from Creative Cart therefore needs a separate approved payment workflow.

The checkout page lists each service, quantity, add-ons, labor, and line total. The summary adds any labor minimum adjustment, subtracts the eligible discount, and shows the full total, amount due now, and remaining balance. PayPal receives the amount due now in USD. A remaining balance stays visible on the checkout page and in the test receipt.

## Connect the sandbox

1. Select a sandbox app and separate business and personal test accounts in PayPal Developer. Use the sandbox app credentials for the Worker secrets `PAYPAL_CLIENT_ID` and `PAYPAL_CLIENT_SECRET`.
2. Create a separate D1 database and apply `service-checkout-migrations/0001_checkout.sql`. Bind it to the sandbox Worker as `CHECKOUT_DB` in `wrangler.service-checkout-sandbox.toml`.
3. Set `CHECKOUT_ORIGIN` to the HTTPS origin serving the test page and `CHECKOUT_RETURN_URL` to the complete HTTPS URL of its `service-checkout.html`. Set `data-api` on the page's form to the sandbox Worker's HTTPS origin. Leave it empty to preview the pricing without a PayPal connection.
4. In Resend, select a verified sender and a key with permission to send from that sender. Set `RESEND_API_KEY` as a Worker secret. Set `RESEND_FROM` to the sender and `RESEND_TEST_RECIPIENT` to the intended test mailbox. Sandbox receipts always use that configured test mailbox.
5. Deploy the sandbox Worker with its five-minute cron trigger. Check that `/health` reports `sandboxReady` and `emailConfigured`, then make one test payment with the PayPal personal sandbox account. Compare the displayed amount due with PayPal's capture and look for a delivered receipt in the test mailbox or the Resend dashboard.

The return page asks the Worker to capture the approved order. The Worker verifies the stored order, reference, completed capture status, currency, and exact amount before saving the payment. The same database update queues the test receipt. The scheduled job retries temporary email failures with the same Resend idempotency key for up to 23 hours. A Resend API acceptance and a mailbox delivery are separate checks.

Run the local checks with `node service-checkout.test.mjs` on Node 24. The tests use SQLite and simulated PayPal and Resend responses.

Live activation requires a separate deployment decision and a verified reconciliation path for payments whose buyer closes the browser before returning. The existing production Worker runs independently of this sandbox code.
