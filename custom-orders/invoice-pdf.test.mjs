import assert from "node:assert/strict";
import {buildOwnerInvoicePdf} from "./invoice-pdf.mjs";

const base = {
  purchaseOrder: "SBDD-2026-AB12CD34",
  revision: 2,
  generatedAt: "2026-12-05T12:00:00.000Z",
  agreementVerifiedAt: "2026-12-05T11:00:00.000Z",
  totalCents: 150000,
  verifiedUpfrontCents: 97500,
  verifiedFinalCents: 52500,
  upfrontInvoiceId: "INV2-TESTUPFRONT000",
  finalInvoiceId: "INV2-TESTFINAL00000",
  status: "Paid",
  finalPaymentPending: false
};
const pdf = buildOwnerInvoicePdf(base);
const text = new TextDecoder().decode(pdf);
assert.match(text, /^%PDF-1\.4/);
assert.match(text, /xref\n0 6\n/);
assert.match(text, /Approved project total: \$1500\.00/);
assert.match(text, /Verified upfront payment credit: \$975\.00/);
assert.match(text, /Verified final payment credit: \$525\.00/);
assert.match(text, /Remaining balance: \$0\.00/);
assert.match(text, /Payment status: Paid/);
assert.match(text, /%%EOF\n$/);
// Assert xref pointer and each referenced object's byte offset.
const startXref = Number(text.match(/startxref\n(\d+)\n%%EOF\n$/)[1]);
assert.equal(text.slice(startXref,startXref+5),"xref\n");
const entries = text.slice(startXref).match(/\d{10} 00000 n/g);
assert.equal(entries.length,5);
for(let i=0;i<entries.length;i++){
  const offset=Number(entries[i].slice(0,10));
  assert.ok(text.slice(offset).startsWith(`${i+1} 0 obj\n`));
}
const partial=buildOwnerInvoicePdf({
 ...base,verifiedFinalCents:0,finalInvoiceId:null,
 status:"Final Payment Pending",finalPaymentPending:true
});
assert.match(new TextDecoder().decode(partial),/Remaining balance: \$525\.00/);
assert.throws(()=>buildOwnerInvoicePdf({...base,status:"Unpaid"}),/Inconsistent/);
assert.throws(()=>buildOwnerInvoicePdf({...base,verifiedUpfrontCents:100,upfrontInvoiceId:null,status:"Balance Due"}),/Unlinked/);
assert.throws(()=>buildOwnerInvoicePdf({...base,purchaseOrder:"BAD"}),/purchase order/);
console.log("Owner invoice PDF structure and payment reconciliation tests passed");
