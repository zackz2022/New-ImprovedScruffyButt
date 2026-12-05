import assert from "node:assert/strict";
import {
 blankNextCopyrightForm,assertIndependentCopyrightRequests,
 preparePrivateCopyrightDelivery,prepareFreshCopyrightRequest,authorizeCopyrightFormReset
} from "./copyright-request-factory.mjs";
const empty1=blankNextCopyrightForm();
empty1.customerName="First Customer";empty1.services.push("Private Service");
const empty2=blankNextCopyrightForm();
assert.equal(empty2.customerName,"");
assert.deepEqual(empty2.services,[]);
assert.equal(empty2.signatureDrawing,null);
assert.equal(empty2.verificationCode,"");
const sample=(po,hash,id)=>({
 requestKey:id+":1",purchaseOrder:po,revision:1,
 recipientEmail:"test@example.test",pdfSha256:hash,
 pdf:new Uint8Array([1]),metadata:{status:"awaiting-owner-review"}
});
const one=sample("SBDD-2026-AB12CD34","a".repeat(64),"one");
const two=sample("SBDD-2026-EF56GH78","b".repeat(64),"two");
assert.equal(assertIndependentCopyrightRequests(one,two),true);
assert.throws(()=>assertIndependentCopyrightRequests(one,{...two,purchaseOrder:one.purchaseOrder}),/isolated/);
assert.throws(()=>assertIndependentCopyrightRequests(one,{...two,pdfSha256:one.pdfSha256}),/isolated/);
const delivery=preparePrivateCopyrightDelivery(one,{
 inviteId:"fictional-uuid",purchaseOrder:one.purchaseOrder,
 revision:1,recipientEmail:one.recipientEmail,pdfSha256:one.pdfSha256
});
assert.equal(delivery.deliveryMode,"private-expiring-authenticated-link");
assert.equal(delivery.clearCustomerInputsAfterConfirmedSend,false);
assert.equal(delivery.resetOnlyAfterVerifiedDeliveryAndFiling,true);
assert.throws(()=>preparePrivateCopyrightDelivery(one,{
 inviteId:"fictional-uuid",purchaseOrder:one.purchaseOrder,
 revision:1,recipientEmail:"wrong@example.test",pdfSha256:one.pdfSha256
}),/Delivery must match/);
await assert.rejects(prepareFreshCopyrightRequest({
 sourceId:"one",revision:1,purchaseOrder:"SBDD-2026-AB12CD34",
 recipientEmail:"one@example.test",ownerApprovedOrder:{
  purchaseOrder:"SBDD-2026-EF56GH78",revision:1
 },ownerAuthorization:{ownerApproved:true}
}),/identity mismatch/);
console.log("Copyright request isolation, clean next form and private delivery contracts passed");

const deliveryReceipt={
 verified:true,purchaseOrder:one.purchaseOrder,revision:one.revision,
 pdfSha256:one.pdfSha256,recipientEmail:one.recipientEmail,
 providerMessageId:"delivered-1234",deliveredAt:"2026-12-05T14:00:00Z"
};
const filingReceipt={
 verified:true,purchaseOrder:one.purchaseOrder,revision:one.revision,
 pdfSha256:one.pdfSha256,recipientEmail:one.recipientEmail,
 recordId:"record-1234",storageClass:"restricted-project-records",
 copyVerified:true,preservedOriginal:true,filedAt:"2026-12-05T14:01:00Z"
};
assert.throws(()=>authorizeCopyrightFormReset({request:one,deliveryReceipt}),/not both verified/);
assert.throws(()=>authorizeCopyrightFormReset({request:one,filingReceipt}),/not both verified/);
assert.throws(()=>authorizeCopyrightFormReset({request:one,
 deliveryReceipt,filingReceipt:{...filingReceipt,copyVerified:false}}),/not both verified/);
assert.throws(()=>authorizeCopyrightFormReset({request:one,
 deliveryReceipt,filingReceipt:{...filingReceipt,pdfSha256:two.pdfSha256}}),/not both verified/);
assert.throws(()=>authorizeCopyrightFormReset({request:one,
 deliveryReceipt,filingReceipt:{...filingReceipt,storageClass:"public"}}),/not both verified/);
const oldName=one.requestKey;
const next=authorizeCopyrightFormReset({request:one,deliveryReceipt,filingReceipt});
assert.equal(next.safeToReplaceEntryView,true);
assert.equal(next.deleteOperation,false);
assert.equal(next.retainedProjectRecord,true);
assert.equal(next.nextForm.customerName,"");
assert.equal(next.nextForm.signatureDrawing,null);
assert.equal(one.requestKey,oldName);
assert.equal(one.pdfSha256,"a".repeat(64));
