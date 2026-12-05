// PRIVATE STAGING — reusable copyright request isolation and preparation.
// Not a public endpoint. No email is sent and no customer data is logged.
// The owner-approved input MUST come from a private, authorized server lookup.
import {buildFederalCopyrightTerms,createFederalCopyrightDraftPdf} from "./federal-copyright-form.mjs";
import {sha256Hex} from "./signature-records.mjs";
const PO=/^SBDD-\\d{4}-[A-Z0-9]{8}$/;
const REQUEST=/^[A-Za-z0-9_-]{1,100}$/;
const EMAIL=/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/;
const HEX=/^[a-f0-9]{64}$/;
function deepCopy(value){return JSON.parse(JSON.stringify(value));}
function frozen(value){
 if(value&&typeof value==="object"){
  for(const item of Object.values(value))frozen(item);
  Object.freeze(value);
 }
 return value;
}
export async function prepareFreshCopyrightRequest({
 sourceId,revision,purchaseOrder,recipientEmail,ownerApprovedOrder,
 ownerAuthorization,logoBytes,privateEin
}){
 if(!REQUEST.test(sourceId||"")||!PO.test(purchaseOrder||"")||
    !Number.isSafeInteger(revision)||revision<1||
    !EMAIL.test(recipientEmail||"")||recipientEmail.length>180||
    !ownerApprovedOrder||typeof ownerApprovedOrder!=="object"||
    ownerApprovedOrder.purchaseOrder!==purchaseOrder||
    ownerApprovedOrder.revision!==revision||
    ownerAuthorization?.ownerApproved!==true)
   throw new TypeError("Private approved copyright request identity mismatch");
 // Independent structured clone: no mutable references to another request.
 const approved=deepCopy(ownerApprovedOrder);
 const record=buildFederalCopyrightTerms(approved,ownerAuthorization);
 const generated=await createFederalCopyrightDraftPdf(record,{logoBytes,privateEin});
 if(!(generated.pdf instanceof Uint8Array)||!HEX.test(generated.sha256))
   throw new Error("Copyright PDF generation failed");
 // The generated content and approved terms are bound to this order/revision.
 // The original template never carries customer answers or old signature art.
 const orderSha256=await sha256Hex(JSON.stringify(record));
 return Object.freeze({
  requestKey:sourceId+":"+revision,
  purchaseOrder,revision,recipientEmail,
  orderSha256,pdfSha256:generated.sha256,
  // Dedicated byte array per request; archive server-side; never in Git.
  pdf:new Uint8Array(generated.pdf),
  // Never include raw EIN, signer image, invite token, or passwords in metadata.
  metadata:frozen({schema:"sbdd-copyright-request-v1",sourceId,revision,
   purchaseOrder,documentKind:"copyright-transfer",status:"awaiting-owner-review",
   orderSha256,pdfSha256:generated.sha256})
 });
}
// The client receives a new *blank* interactive form state only after the
// server confirms receipt and gives a fresh, unassociated request context.
// Clearing the browser UI does NOT delete immutable legal records in D1/R2.
export function blankNextCopyrightForm(){
 return {
  purchaseOrder:"",revision:null,customerName:"",email:"",
  projectTitle:"",services:[],addons:[],customizations:[],
  rightsChoice:null,initials:[],printedName:"",signatureDrawing:null,
  signedAt:null,verificationCode:"",signed:false
 };
}
export function assertIndependentCopyrightRequests(a,b){
 if(!a||!b||a.requestKey===b.requestKey||
    a.purchaseOrder===b.purchaseOrder||
    a.pdfSha256===b.pdfSha256||
    a.pdf===b.pdf||
    a.metadata?.status!=="awaiting-owner-review"||
    b.metadata?.status!=="awaiting-owner-review")
  throw new Error("Copyright requests must be isolated by source, PO, and revision");
 return true;
}
export function preparePrivateCopyrightDelivery(request,invite){
 if(!request||request.metadata?.status!=="awaiting-owner-review"||
    !HEX.test(request.pdfSha256||"")||
    typeof invite?.inviteId!=="string"||!invite.inviteId||
    invite.purchaseOrder!==request.purchaseOrder||
    invite.revision!==request.revision||
    invite.pdfSha256!==request.pdfSha256||
    invite.recipientEmail!==request.recipientEmail)
   throw new Error("Delivery must match approved recipient, order, revision and PDF");
 // Handoff only. The actual mailer must independently authenticate,
 // rate-limit, send a single-use link (NOT an attached public PDF or raw token),
 // record delivery and clear UI on CONFIRMED send only.
 return Object.freeze({purchaseOrder:request.purchaseOrder,
  revision:request.revision,recipientEmail:request.recipientEmail,
  inviteId:invite.inviteId,pdfSha256:request.pdfSha256,
  deliveryMode:"private-expiring-authenticated-link",
  clearCustomerInputsAfterConfirmedSend:true,
  preserveImmutableSignedCopy:true});
}
