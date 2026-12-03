# Custom project workflow

One purchase order follows an inquiry through review, design, payment, delivery, and archiving. The private Custom Orders workspace stores the status and decision history in D1. The [sample workflow](custom-order-preview.html) uses fictional data and demonstrates the operator experience. The [worker setup guide](custom-orders/README.md) covers the separate owner workspace and callbacks.

## What is available in this build

| Stage | Current implementation | Next integration |
| --- | --- | --- |
| Request and purchase order | A signed Tally submission creates a lead and assigns a stable PO. The owner sees the inquiry answers in Custom Orders. | Verify the existing Tally-to-owner email with a fictional submission. Keep the same PO on notifications, files, and payment records. |
| Agreement and review | The private workspace offers Approve, Decline, and Negotiate. The owner uploads the current signed agreement packet. Approve can send the packet by Resend after owner review. Decline and Negotiate prepare email drafts. | Populate the approved Sections 1–3 template from the inquiry, finalize the project-specific Section 4 privately, and send the approved decision. Give each counteroffer a revision and a private sign-or-decline link with the original answers and itemized alternatives. |
| Returned agreement and design | A matching Resend reply can attach one signed PDF to the correct PO and revision. The owner verifies signatures. The sandbox Design step also checks the upfront invoice. | Send an owner notification linking directly to that PO. Add an authenticated client questionnaire for design details and file requests. |
| Final invoice and payment | The sandbox records work and a final total, credits the verified upfront payment, and manually registers an existing PayPal invoice. A verified fully paid invoice can advance the project. The storefront checkout is separate. | Build the final invoice from approved scope and itemized labor, materials, and credits. Create and send the PayPal invoice, save the invoice PDF, and generate the receipt from verified payment records. Add an owner-controlled replacement path for canceled unpaid invoices. |
| Copyright transfer | Sandbox closeout sends a sample assignment to the test mailbox. A matching Resend reply files the PDF under the PO and revision. The owner confirms signatures. | After settlement, send the approved copyright transfer to the client. File the signed PDF and its audit record before allowing delivery. |
| Delivery and completion | The owner records delivery and acknowledgment in sandbox. Closeout stores an immutable text record after rechecking payment and the checklist. | Send an expiring client download link. Record completed download separately and request explicit acknowledgment. Create the completed ZIP from the final documents and a manifest. |

## Recommended setup

- **Tally, Cloudflare, and Resend.** Keep Tally for intake and use Cloudflare Access, Workers, and D1 for the single project record. Use Cloudflare Workflows for steps that need retrying, such as sending messages, issuing signed links, or building the archive. Resend should handle outbound email and authenticated reply callbacks.
- **Docusign.** Use it for client signatures and the copyright transfer when you want a signed document and audit trail. The production integration would need the Docusign API and verified completion events. The ChatGPT connector can assist with agreement management. Preserve the approval and document language already in use.
- **PayPal Invoicing.** Use it for custom-project deposits and final balances. Calculate charges from the approved project snapshot. Apply discounts from that snapshot, credit verified payments, and send the link and invoice PDF associated with the PO. Keep the service storefront's checkout policy separate from the Creative Cart quote rules.
- **Private R2, with Google Drive or Asana as optional views.** Keep the source files and ZIP in a private bucket using paths such as `Customer Projects/{PO}/Agreements/`, `Invoices/`, `Copyright Transfer/`, `Delivery/`, and `Completed/{PO}.zip`. Google Drive can mirror the finished archive for owner access. Asana can mirror stages and tasks if you want a team board. The PO record in D1 stays authoritative for approval, settlement, and completion.

Track provider event IDs and the PO revision so retries cannot repeat an email, replace a signed document, or advance the wrong project. A mail-open pixel cannot establish that a customer opened a delivered file. Record delivery confirmation through an explicit client action.

## Integration and release notes

The integration branch includes the tips of all repository branches reviewed for this build. The older storefront checkout scripts, pricing experiments, and obsolete settings are retained in Git history. The newest compatible pricing and routing take priority. Draft bookstore package prices were left out where they conflict with Creative Cart. Bookstore analytics and public review scripts await a verified API endpoint and approval of publication criteria.

Use the isolated sandbox configuration to test an approved agreement, a returned signed PDF, a paid invoice, and the closeout checklist with fictional data. Keep checkout and custom-order invoice verification on their separately named Workers. Review [Service Checkout Sandbox](SERVICE-CHECKOUT-SANDBOX.md) and [bookstore analytics](BOOKSTORE-ANALYTICS.md) before enabling either integration.
