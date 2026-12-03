# Custom Orders intake

The owner workspace at `orders.scruffybuttdigitaldesigns.com` requires both Cloudflare Access and a Worker-validated owner token. The separate callback host accepts only authenticated Tally webhook payloads from the configured test and live forms. It returns status codes without exposing order data.

1. Sign in to the workspace and open **Tally test setup**.
2. Publish the test draft in Tally. In **Integrations**, connect **Webhooks** and copy the endpoint and signing secret directly from the private setup page.
3. Submit a fictional project name from the test form and look for the resulting **New lead** in the owner workspace.

The test route stores only the test title, submission identifier, and submission time.

## Live inquiry setup

Open **Live Tally setup** in the owner workspace. In the **Design Project Inquiry** form's Integrations tab, connect **Webhooks** with the endpoint and signing secret from that page. The live endpoint uses a distinct signing key and accepts only the live form ID. The test webhook keeps its current settings.

Customer answers appear under **New leads**. The lead record retains answered questions and a website package selection when present. Tally remains the source for uploaded reference images. Duplicate deliveries leave the existing lead untouched.

## Review an inquiry

Open a live lead and select **Approve**, **Decline**, or **Negotiate**. A saved decision moves the lead to **Reviewed inquiries**. The decision history is recorded in D1. Approval marks the inquiry ready for the owner's signature. Decline and negotiation prepare a client email for manual sending. The signature and outbound email integrations are pending.

## File signed customer agreements

Approve the inquiry and open the published Sections 1–3 template. If negotiated, record acceptance of the exact offer revision, then file the signed offer and send its signed copy before the Sections 1–3 packet. Complete and sign the applicable pages outside Custom Orders. Upload only the owner-signed Sections 1–3 packet as one PDF, then send it by the approved email route. Do not include Section 4. The customer can reply with the signed PDF for the owner to file under the same inquiry. The private workspace accepts files up to 1.5 MB per PDF and ties each file to the approval revision. Uploading records receipt of a file. The signer and signature must be checked before advancing the job.

Automatic sending and automated filing from the business inbox require Google Workspace authorization. The connected Gmail tooling does not grant the deployed Worker mailbox access.

## Test incoming mail from Resend

Apply `custom-orders/schema.sql` to the Custom Orders Worker’s existing `ORDERS` D1 database. Deploy the updated Worker and its modules on the existing callback host. The Resend endpoint is `https://intake-test.scruffybuttdigitaldesigns.com/webhooks/resend`.

1. In Resend, open **Emails → Receiving** and copy the account’s Resend-managed receiving domain. Use `test@<id>.resend.app` for the test and set the Worker variable `RESEND_TEST_RECIPIENT` to that exact address.
2. In **Webhooks → Add Webhook**, enter the callback URL above and select `email.received`. Copy the signing secret from the webhook details into Cloudflare as the Worker secret `RESEND_WEBHOOK_SECRET`.
3. Send a test message containing no customer data to that address. Check **Emails → Receiving** for the message and the webhook’s event log for an HTTP 200. The D1 table `custom_order_resend_receipts` should contain one row for that email ID. Replaying the event should leave the row count unchanged.

The dedicated test address only records the provider email ID and time. It does not fetch attachments or act on customer orders. The existing Tally routes continue to use their own signing secrets.

## Route agreement replies to a purchase order

1. Apply the updated schema to the existing `ORDERS` database before deploying the updated Worker. New live Tally inquiries get a stable PO number at intake. Existing inquiries get a PO when the owner first sends an agreement via Resend.
2. Add `RESEND_API_KEY` as a Worker secret. Use a key on the same Resend account that can send email and retrieve received email and attachments. Set `RESEND_PROJECT_FROM` to an address on a verified Resend sending domain. The reply address uses the receiving domain from `RESEND_TEST_RECIPIENT`.
3. In the private workspace, approve an inquiry and upload the owner-signed PDF for its current revision. Select **Send owner-signed agreement via Resend**. The email includes the PO and revision and has a unique Reply-To address for that approval.
4. Reply from the inquiry's email address with one signed PDF up to 1.5 MB. A matching reply files the PDF in the current agreement record. Download it from the inquiry and verify the signatures before advancing. A sender or PO mismatch, missing or ambiguous PDF, or stale revision requires manual review in Resend. Existing signed files are never replaced automatically.

Use a fictional inquiry and sample PDF for the first end-to-end test. This integration covers agreements. Payment verification, copyright assignment, and project closeout use separate workflow steps.

## Sandbox payment verification and closeout

Apply the updated schema to the existing Orders database before deploying the Custom Orders Worker. Use `wrangler.custom-orders-invoices-sandbox.toml` to build the isolated `scruffybutt-custom-order-invoices-sandbox` verifier. In an isolated Custom Orders test deployment, point `SERVICE_INVOICES` to that service's named `CustomOrderInvoices` entrypoint. The verifier uses PayPal sandbox app credentials and performs read-only invoice lookups. The production checkout Worker is a separate deployment.

1. Submit a fictional inquiry through the Design Project Inquiry form using the workspace owner email. Approve the inquiry and file the owner and customer sample agreement PDFs. Open **Project closeout** and confirm the signatures. Keep sample files and payments in sandbox.
2. In PayPal sandbox, prepare an upfront invoice with the PO in its **Reference** field and the approved upfront amount in USD. Use the approved Creative Cart terms for that amount. Enter its `INV2-…` ID and the exact amount and select **Register or verify upfront invoice**. **Start design** becomes available once PayPal confirms that invoice is fully paid.
3. From In Design, upload the approved **Section 4 (Copyright Transfer)** PDF and select **Start Invoice & send Section 4**. The sandbox queues email for the owner test mailbox at this transition. Record the work and enter the approved final job total. Custom Orders subtracts the verified upfront payment. If there is a balance, use a separate sandbox invoice for that balance, with the same PO in its **Reference** field. A zero balance can proceed using the cleared upfront payment.
4. Resend uses a unique Reply-To address for the PO and revision. Reply from the owner inbox with a single signed PDF up to 1.5 MB. The return can file before or after settlement; confirm the signature in the owner workspace. Manual filing is also available. Verify that delivery remains blocked until both full settlement and signed Section 4 are confirmed, then record final delivery and acknowledgment.
5. Select **Complete**. The Worker checks the invoices again, saves the completion text and status in the same database update, and makes `{PO}-completion-record.txt` downloadable from the private **Completed** view. Resend sends the completion email to the owner test inbox. If sending is unconfirmed, use **Retry completion email** within the retry window. The recorded project remains a sandbox record.

## Activate automatic sandbox invoice updates

On the PayPal sandbox app used by the invoice verifier, register the isolated test callback host at `/webhooks/paypal-invoices` for `INVOICING.INVOICE.PAID`. Set `PAYPAL_WEBHOOK_ID` on that Worker using the registered webhook ID. The callback verifies the event with PayPal and independently looks up a registered invoice before recording a payment. Pending or partial payments do not advance the project. Register the upfront and final invoice before paying so events can be matched. If payment arrives early, use the manual verification button after registration.

The verifier uses sandbox credentials and performs read-only invoice lookups. This workflow is restricted to fictional inquiries using the configured owner email. Automatic delivery emails and live PayPal checkout have separate activation requirements.
