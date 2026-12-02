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

Approve the inquiry, open the published Sections 1–3 template, and finalize the project-specific Section 4 privately. Complete and sign the applicable pages outside Custom Orders. Upload the complete owner-signed packet as one PDF, then send it from the business mailbox. The customer can reply with the signed PDF for the owner to file under the same inquiry. The private workspace accepts files up to 1.5 MB per PDF and ties each file to the approval revision. Uploading records receipt of a file. The signer and signature must be checked before advancing the job.

Automatic sending and automated filing from the business inbox require Google Workspace authorization. The connected Gmail tooling does not grant the deployed Worker mailbox access.

## Test incoming mail from Resend

Apply `custom-orders/schema.sql` to the Custom Orders Worker’s existing `ORDERS` D1 database. Deploy the updated Worker and its modules on the existing callback host. The Resend endpoint is `https://intake-test.scruffybuttdigitaldesigns.com/webhooks/resend`.

1. In Resend, open **Emails → Receiving** and copy the account’s Resend-managed receiving domain. Use `test@<id>.resend.app` for the test and set the Worker variable `RESEND_TEST_RECIPIENT` to that exact address.
2. In **Webhooks → Add Webhook**, enter the callback URL above and select `email.received`. Copy the signing secret from the webhook details into Cloudflare as the Worker secret `RESEND_WEBHOOK_SECRET`.
3. Send a test message containing no customer data to that address. Check **Emails → Receiving** for the message and the webhook’s event log for an HTTP 200. The D1 table `custom_order_resend_receipts` should contain one row for that email ID. Replaying the event should leave the row count unchanged.

This test only records the provider email ID and time for the configured test address. It does not fetch attachments or act on customer orders. The existing Tally routes continue to use their own signing secrets.
