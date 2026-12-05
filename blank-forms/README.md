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

## Owner-approved matching visual masters

The seven form IDs in `catalog.mjs` now map to these **specific approved
two-page designs**, supplied separately as
`Scruffy_Approved_Blank_Form_Design_Masters.zip`:

- Customer Agreement: `01_Customer_Agreement` (original approved reference)
- Project-Specific Terms: `02_Project_Specific_Terms`
- Copyright Transfer Agreement: `03_Copyright_Transfer`
- Nondisclosure Agreement: `04_Nondisclosure_Agreement`
- Liability & Consent Acknowledgment: `05_Liability_Acknowledgment`
- Services & Customizations Schedule: `06_Service_Schedule`
- Invoice & Payment Record: `07_Invoice_Payment_Record`

Each artwork folder in that archive contains the two-page reference
image, separated page PNGs and a **visual-only PDF**. These are design
masters, not executable PDFs, not e-sign records and not legally operative
contracts. Any example contacts, EIN, legal sentences, amounts, or other
AI-rendered details in a reference image MUST NOT be treated as authorized
facts or final legal policy.

Implementation must reproduce this selected logo, branded black header,
pink rules, gold trim and Celeste Hannah footer using accessible, editable
PDF/HTML content. Do not place flattened screenshot images over live
fields or use screenshot text as contractual terms. Allow signatures only
after authenticated PO/revision and rights-holder validation. Preserve
the prior approved original agreement; no customer records are removed.

The artwork ZIP is a local deliverable. This GitHub preview branch
currently contains **catalog-to-artwork mappings**, not the binary image
masters, and is not deployed to live customer workflows.
