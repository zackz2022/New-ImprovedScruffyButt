# Custom Orders intake test

The owner workspace at `orders.scruffybuttdigitaldesigns.com` requires both Cloudflare Access and a Worker-validated owner token. The separate callback host accepts only authenticated webhook payloads from the **Custom Orders Intake Test** form. It returns status codes without exposing order data.

1. Sign in to the workspace and open **Tally test setup**.
2. Publish the test draft in Tally. In **Integrations**, connect **Webhooks** and copy the endpoint and signing secret directly from the private setup page.
3. Submit a fictional project name from the test form and look for the resulting **New lead** in the owner workspace.

Use a separate binding, form ID, and signing key for production intake. The current callback is deliberately scoped to the test form and stores only the test title, submission identifier, and submission time.
