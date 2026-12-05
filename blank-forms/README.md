# Scruffy Butt Digital Designs — Blank Forms Library

This directory contains **blank, reusable form templates** for starting
each new customer request. Copy a template to a **new** PO/revision record,
then populate it only with that request's owner-approved information.

**Never** fill a library template in place. Never put customer data,
signatures, full EINs, payment transaction details, passwords, or personal
documents into this public GitHub repository.

## Templates

| Template ID | Design/purpose | When to use |
| --- | --- | --- |
| customer-agreement | Approved two-page black/gold/pink layout | Each applicable new customer order |
| project-specific-terms | Project-specific Section 4 and scope | After owner approves each negotiated job |
| copyright-transfer | Approved two-page matching copyright design | Offer for each order; rights transfer only if duly executed |
| nda | Nondisclosure and confidentiality | When requested or required by the approved job |
| liability-acknowledgment | Liability terms and customer acknowledgments | With the customer agreement |
| service-schedule | Requested services, add-ons, customizations, pricing and labor | Generated from the approved quote |
| invoice-and-receipt | Payment summary, dates, methods and verified confirmations | From server-verified payment records |

The form catalog is `blank-forms/catalog.mjs`. It defines the blank
field structure, exact design identifier, and form-specific required
signatures. Real owner-approved PDFs stay unchanged until legal review.

## Protected record workflow

1. Start with the immutable blank template for the requested form.
2. Create a new order-linked document instance; never reuse prior customer answers.
3. Populate fields from a **server-approved** PO and revision.
4. Securely deliver the approved documents with an expiring authenticated link.
5. File a verified independent copy into that customer's restricted PO folder.
6. Only after verified delivery **and** successful filing, replace the **entry
   screen** with a new blank instance of the template. Do not delete or overwrite
   any existing order, uploaded document, or executed original.

This is a **staging-only design library**. The actual visual PDF artwork and
live e-sign integration are separate and must be verified before deployment.
