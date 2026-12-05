// Conditional agreement attachments. This module does not execute signatures or send legal forms.
// Inputs come from the owner's review of customer choices; never trust a public query string.
export const ADDITIONAL_FORMS = Object.freeze({
  nda: Object.freeze({
    title: "Separate confidentiality agreement (NDA)",
    trigger: "agreement.requestNda",
    stage: "agreement",
    details: "Identify confidential information, allowed sharing, exceptions and both signing parties."
  }),
  photoRelease: Object.freeze({
    title: "Permission from the person pictured",
    trigger: "agreement.thirdPartyPhoto",
    stage: "agreement",
    details: "Use only when a photo depicts another person and that person's permission is required."
  }),
  commercialLicense: Object.freeze({
    title: "Business or commercial use details",
    trigger: "agreement.commercialUse",
    stage: "agreement",
    details: "Clarify permitted business use, resale, changes, channels, and excluded third-party material."
  }),
  copyrightTransfer: Object.freeze({
    title: "Section 4: copyright transfer (later stage)",
    trigger: "agreement.copyrightTransferRequested",
    stage: "after-final-invoice",
    details: "Prepare only after final invoice review and the applicable verified payment conditions; identify rights and finished designs."
  })
});
export function requiredAdditionalForms(choices) {
  if(!choices || typeof choices!=="object" || Array.isArray(choices)) throw Error("Choices required");
  return Object.entries(ADDITIONAL_FORMS)
    .filter(([,rule])=>choices[rule.trigger]===true)
    .map(([key,rule])=>({id:key,...rule}));
}
export function conditionalFormDraft(type,fieldRecord,choices={}) {
  const rule=ADDITIONAL_FORMS[type];
  if(!rule || !requiredAdditionalForms(choices).some(item=>item.id===type)) throw Error("Form not selected");
  const fields=fieldRecord?.fields;
  if(!fields || typeof fields!=="object" ||
     !/^SBDD-\d{4}-\d{7,8}$/.test(fields["project.purchaseOrder"]||"") ||
     !fields["client.name"] || !fields["client.email"]) throw Error("Approved project context required");
  return {
    kind:"conditional-agreement-attachment-draft",type,stage:rule.stage,
    status:rule.stage==="after-final-invoice"?"deferred-final-invoice-review":"owner-review-required",
    sourcePurchaseOrder:fields["project.purchaseOrder"],
    fieldRecord:{version:fieldRecord.version,fields:{...fields}},
    title:rule.title,details:rule.details,signatureStatus:"not-requested"
  };
}
