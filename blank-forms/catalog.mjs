// PRIVATE STAGING BLANK TEMPLATE CATALOG. No customer data is included.
// Clone one pristine template for each new PO; do not persist filled instances here.
const common={
 design:"scruffy-approved-two-page-black-gold-pink-v2",
 designMasterArchive:"Scruffy_Approved_Blank_Form_Design_Masters.zip",
 businessName:"Scruffy Butt Digital Designs",
 businessWebsite:"https://www.scruffybuttdigitaldesigns.com",
 ownerDisplayName:"Celeste Hannah",
 structure:"Sole Proprietor"
};
const templates={
 "customer-agreement":{
  artworkFolder:"01_Customer_Agreement",
  title:"Customer Agreement",pages:2,
  fields:["customerLegalName","customerBusinessName","phone","email","mailingAddress",
   "initialRequestDate","projectDescription","requestedDeliveryDate",
   "purchaseOrder","revision","effectiveDate","services","addons","customizations",
   "includedHours","approvedEstimate","paymentStatus","aiConsent",
   "personalPhotoAiConsent","galleryConsent","sectionInitials","printedLegalName",
   "drawnSignature","signatureDate","electronicSignatureConsent"],
  signedBy:["customer"]
 },
 "project-specific-terms":{
  artworkFolder:"02_Project_Specific_Terms",
  title:"Project-Specific Agreement",fields:["purchaseOrder","revision",
   "approvedScope","deliverables","exclusions","perItemDeliveryTerms",
   "includedHours","additionalAuthorizedHours","approvedPrice","paymentTerms",
   "customerAcknowledgement","customerSignature"],signedBy:["customer"]
 },
 "copyright-transfer":{
  artworkFolder:"03_Copyright_Transfer",
  title:"Copyright Transfer Agreement",pages:2,
  fields:["purchaseOrder","revision","initialRequestDate","customerName",
   "businessContact","businessEinForCopyrightTermsOnly","creatorLegalName",
   "currentCopyrightOwner","coveredWork","approvedServices","addons",
   "customizations","rightsChoice","rightsGranted","rightsReserved",
   "excludedThirdPartyAssets","aiContentNotice","consideration",
   "effectiveDateCondition","rightsHolderName","rightsHolderCapacity",
   "rightsHolderDrawnSignature","rightsHolderSignedAt",
   "customerAcknowledgement","customerDrawnSignature","customerSignedAt"],
  signedBy:["actual-copyright-rights-holder-or-authorized-agent","customer-acknowledgement"]
 },
 "nda":{
  artworkFolder:"04_Nondisclosure_Agreement",
  title:"Nondisclosure Agreement",fields:["purchaseOrder","revision","parties",
   "confidentialInformation","permittedUse","exceptions","duration",
   "returnOrDeletionTerms","printedName","drawnSignature","signedAt"],
  signedBy:["applicable-parties"]
 },
 "liability-acknowledgment":{
  artworkFolder:"05_Liability_Acknowledgment",
  title:"Liability and Consent Acknowledgment",
  fields:["purchaseOrder","revision","applicableLiabilityTerms",
   "permissionChoices","acknowledgementInitials","printedName","signedAt"],
  signedBy:["customer"]
 },
 "service-schedule":{
  artworkFolder:"06_Service_Schedule",
  title:"Approved Services and Customizations",
  fields:["purchaseOrder","revision","services","addons","customizations",
   "quantities","lineTotals","includedHours","additionalLaborTerms",
   "approvedEstimate","deliveryTerms"],signedBy:[]
 },
 "invoice-and-receipt":{
  artworkFolder:"07_Invoice_Payment_Record",
  title:"Invoice and Payment Record",
  fields:["purchaseOrder","revision","invoiceNumber","approvedTotal",
   "amountPaid","remainingBalance","paymentStatus","paymentDates",
   "paymentMethods","verifiedConfirmationCodes","creditsApplied"],
  signedBy:[]
 }
};
export const blankForms=Object.freeze(Object.fromEntries(
 Object.entries(templates).map(([id,def])=>[id,Object.freeze({...common,...def,
  fields:Object.freeze([...def.fields]),signedBy:Object.freeze([...def.signedBy])})])
));
export function createBlankForm(templateId){
 const def=blankForms[templateId];
 if(!def)throw new TypeError("Unknown blank form");
 return {templateId,design:def.design,title:def.title,
  artworkFolder:def.artworkFolder,
  values:Object.fromEntries(def.fields.map(field=>[field,null])),
  status:"blank",signatureCaptured:false,attachedCustomerRecord:false};
}
export function listBlankForms(){
 return Object.keys(blankForms);
}
