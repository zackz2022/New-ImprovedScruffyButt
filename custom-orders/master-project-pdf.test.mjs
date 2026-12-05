import assert from "node:assert/strict";
import {webcrypto} from "node:crypto";
import {PDFDocument} from "pdf-lib";
import {buildConsolidatedProjectRecord} from "./master-project-pdf.mjs";
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const po="SBDD-2026-AB12CD34", revision=2;
async function part(kind,label,extra={}){
 const pdf=await PDFDocument.create();pdf.addPage([612,792]);
 const bytes=new Uint8Array(await pdf.save());
 const sha256=[...new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))]
   .map(n=>n.toString(16).padStart(2,"0")).join("");
 return {kind,label,purchaseOrder:po,revision,pdf:bytes,sha256,...extra};
}
const paid={serverVerified:true,transactionId:"PAYPAL-TEST-101",
 paidAt:"2026-12-05T12:00:00Z",amountCents:5000};
const finalPaid={serverVerified:true,transactionId:"PAYPAL-TEST-102",
 paidAt:"2026-12-05T13:00:00Z",amountCents:10000};
const common={
 purchaseOrder:po,revision,
 signedAgreement:await part("signed-agreement","Signed forms and customer agreement"),
 finalInvoice:await part("final-invoice","Final itemized invoice"),
 finalPaymentReceipt:await part("final-payment-receipt","Final verified receipt",finalPaid),
 finalPaymentVerified:true,ownerReviewCompletedAt:"2026-12-05T14:00:00Z",
 generatedAt:"2026-12-05T14:05:00Z"
};
const single=await buildConsolidatedProjectRecord({...common,paymentMode:"single"});
assert.equal(single.pageCount,4);
assert.deepEqual(single.componentHashes.map(x=>x.kind),
 ["signed-agreement","final-invoice","final-payment-receipt"]);
const split=await buildConsolidatedProjectRecord({...common,paymentMode:"split",
 initialPaymentReceipt:await part("initial-payment-receipt","Initial verified receipt",paid),
 additionalForms:[await part("signed-additional-form","Separate NDA signed")],
 paymentRecords:[await part("verified-payment-record","Transaction ledger",{serverVerified:true})]});
assert.equal(split.pageCount,7);
assert.deepEqual(split.componentHashes.map(x=>x.kind),
 ["signed-agreement","signed-additional-form","initial-payment-receipt",
  "final-invoice","final-payment-receipt","verified-payment-record"]);
await assert.rejects(buildConsolidatedProjectRecord({...common,paymentMode:"split"}),
 /initial-payment-receipt/);
await assert.rejects(buildConsolidatedProjectRecord({...common,paymentMode:"single",
 finalPaymentVerified:false}),/Finalized approved project/);
await assert.rejects(buildConsolidatedProjectRecord({...common,paymentMode:"single",
 finalPaymentReceipt:{...common.finalPaymentReceipt,serverVerified:false}}),
 /Unverified payment receipt/);
await assert.rejects(buildConsolidatedProjectRecord({...common,paymentMode:"single",
 finalInvoice:{...common.finalInvoice,purchaseOrder:"SBDD-2026-XXXXXXXX"}}),
 /mismatched/);
console.log("One master PDF per order combines signed forms with matched verified payment receipts");
