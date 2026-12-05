import { canonicalRequest, PO_FIELD_ID } from "./project-fields.mjs";
// Scruffy Butt internal workspace: server-side mapping only.
// This does not send, sign, publish, or file any agreement.
// Keep personal data behind owner authentication; never put it in a public URL.
const read = v => typeof v === "string" ? v.trim() : "";
const cleanedEntries = values => Array.isArray(values)
  ? values.filter(row => Array.isArray(row) && row.length >= 2)
      .map(([label, value]) => [read(label), read(value)])
      .filter(([label]) => !!label)
  : [];
const lookup = (entries, key) => entries.find(([label]) => label.toLowerCase() === key)?.[1] || "";

export function prepareInternalAgreementDraft(order, approval) {
  if (!order || !approval) throw Error("Order and approval are required");
  const po=read(order.purchase_order || order.purchaseOrder);
  if (!/^SBDD-\d{4}-\d{7,8}$/.test(po)) throw Error("Valid purchase order required");
  if (approval.decision !== "approve" || !Number.isSafeInteger(approval.revision) || approval.revision < 1)
    throw Error("Approved revision required before preparing an agreement");
  const entries=cleanedEntries(order.answers);
  const customerName=read(order.client_name || order.clientName) || lookup(entries,"your name");
  const customerEmail=read(order.client_email || order.clientEmail) || lookup(entries,"your email address");
  if (!customerName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail))
    throw Error("Customer identity needs review");
  const requestDetails=read(order.description) || lookup(entries,"describe your request");
  const service=read(order.service) || lookup(entries,"package selected on the website");
  if (!service || !requestDetails) throw Error("Original request details required");
  // This same snapshot is reused by agreement, invoice and copyright forms.
  // Canonical field IDs travel with the purchase order, not public query strings.
  const canonical=canonicalRequest({
    name:customerName,email:customerEmail,service,description:requestDetails,
    requestedDate:read(order.requested_date || order.requestedDate)
  });
  const fieldRecord={
    version:canonical.version,
    fields:{...canonical.fields,[PO_FIELD_ID]:po}
  };
  return {
    kind:"internal-customer-agreement-draft",
    status:"owner-review-required",
    purchaseOrder:po,
    fieldRecord,
    revision:approval.revision,
    source:"scruffy-internal-website",
    customer:{name:customerName,email:customerEmail},
    request:{service,description:requestDetails,requestedDate:read(order.requested_date || order.requestedDate)},
    approvedTerms:approval.details ?? null,
    originalRequestAnswers:entries,
    signatures:{owner:"not-requested",customer:"not-requested"},
    agreementTemplate:"approved-sections-1-3",
    // Section 4 belongs to later copyright-transfer review, not this initial agreement draft.
    section4:"separate-later-workflow",
    payableStatus:"not-verified",
  };
}
