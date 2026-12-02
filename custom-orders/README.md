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
