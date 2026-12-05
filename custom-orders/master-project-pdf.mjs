// PRIVATE STAGING: one final, single-PDF project record for the owner.
// Inputs MUST be fetched from private verified sources, never customer uploads.
// The full signed agreement already includes approved Sections 1-4, initials,
// signature execution page, and any signed additional forms.
// No payment can be represented as received without a verified receipt PDF.
import {PDFDocument,StandardFonts,rgb} from "pdf-lib";
import {sha256Hex} from "./signature-records.mjs";

const PO=/^SBDD-\d{4}-[A-Z0-9]{8}$/;
const SHA=/^[a-f0-9]{64}$/;
const RECEIPTS=new Set(["initial-payment-receipt","final-payment-receipt"]);
const EXTRA=new Set(["signed-additional-form","verified-payment-record"]);
const safe=(s,max=150)=>typeof s==="string"&&s.length>0&&s.length<=max&&
  !/[\x00-\x1f]/.test(s);
const ascii=s=>String(s).normalize("NFKD").replace(/[^\x20-\x7e]/g,"?").slice(0,102);
const isPdf=b=>b instanceof Uint8Array&&b.length>=5&&b.length<=10_000_000&&
  new TextDecoder().decode(b.subarray(0,5))==="%PDF-";

async function verifiedPart(part,kind,po,revision){
  if(!part||part.kind!==kind||!safe(part.label,100)||
     part.purchaseOrder!==po||part.revision!==revision||
     !SHA.test(part.sha256||"")||!isPdf(part.pdf)||
     await sha256Hex(part.pdf)!==part.sha256)
    throw new Error("Missing, mismatched, or altered "+kind+" document");
  if(RECEIPTS.has(kind)&&
     (!part.serverVerified||!safe(part.transactionId,120)||
      !safe(part.paidAt,50)||!Number.isFinite(Date.parse(part.paidAt))||
      !Number.isSafeInteger(part.amountCents)||part.amountCents<=0))
    throw new Error("Unverified payment receipt");
  return part;
}
async function copyPdf(target,part){
  const input=await PDFDocument.load(part.pdf,{updateMetadata:false});
  if(input.getPageCount()<1||input.getPageCount()>180)throw new Error("Invalid PDF page count");
  for(const page of await target.copyPages(input,input.getPageIndices()))target.addPage(page);
}
export async function buildConsolidatedProjectRecord({
  purchaseOrder,revision,signedAgreement,initialPaymentReceipt,
  finalInvoice,finalPaymentReceipt,additionalForms=[],paymentRecords=[],
  finalPaymentVerified,paymentMode,ownerReviewCompletedAt,generatedAt=new Date().toISOString()
}){
  if(!PO.test(purchaseOrder||"")||!Number.isSafeInteger(revision)||revision<1||
     finalPaymentVerified!==true||!["single","split"].includes(paymentMode)||
     !safe(ownerReviewCompletedAt,50)||
     !Number.isFinite(Date.parse(ownerReviewCompletedAt))||
     !Number.isFinite(Date.parse(generatedAt))||
     !Array.isArray(additionalForms)||additionalForms.length>10||
     !Array.isArray(paymentRecords)||paymentRecords.length>10)
    throw new TypeError("Finalized approved project required");
  const items=[
    await verifiedPart(signedAgreement,"signed-agreement",purchaseOrder,revision)
  ];
  // All separately signed forms follow the main signed agreement.
  for(const p of additionalForms){
    if(p?.kind!=="signed-additional-form")throw new Error("Invalid additional form");
    items.push(await verifiedPart(p,p.kind,purchaseOrder,revision));
  }
  if(paymentMode==="split"){
    items.push(await verifiedPart(initialPaymentReceipt,
      "initial-payment-receipt",purchaseOrder,revision));
  } else if(initialPaymentReceipt != null) {
    throw new Error("Unexpected upfront receipt for single-payment order");
  }
  items.push(await verifiedPart(finalInvoice,"final-invoice",purchaseOrder,revision));
  items.push(await verifiedPart(finalPaymentReceipt,
    "final-payment-receipt",purchaseOrder,revision));
  for(const p of paymentRecords){
    if(p?.kind!=="verified-payment-record"||p.serverVerified!==true)
      throw new Error("Unverified payment record");
    items.push(await verifiedPart(p,p.kind,purchaseOrder,revision));
  }
  const ids=items.filter(p=>RECEIPTS.has(p.kind)).map(p=>p.transactionId);
  if(new Set(ids).size!==ids.length)throw new Error("Duplicate payment transaction");
  const pdf=await PDFDocument.create();
  const cover=pdf.addPage([612,792]);
  const regular=await pdf.embedFont(StandardFonts.Helvetica);
  const bold=await pdf.embedFont(StandardFonts.HelveticaBold);
  let y=742;
  const line=(value,heading=false)=>{
    cover.drawText(ascii(value),{x:48,y,size:heading?15:10,font:heading?bold:regular,
      color:heading?rgb(0.56,0.27,0.43):rgb(0.12,0.12,0.12),maxWidth:520});
    y-=heading?32:22;
  };
  line("SCRUFFY BUTT DIGITAL DESIGNS",true);
  line("MASTER PROJECT RECORD - PRIVATE OWNER ARCHIVE",true);
  line("Purchase order: "+purchaseOrder);
  line("Approved agreement revision: "+revision);
  line("Owner review completed: "+ownerReviewCompletedAt);
  line("Final payment verified: Yes");
  line("Generated: "+generatedAt);
  y-=18;line("CONTENTS IN ORDER",true);
  for(let i=0;i<items.length;i++){
    line((i+1)+". "+items[i].label);
  }
  y-=10;
  line("Receipt IDs and payment details come from verified provider records.");
  line("This archive does not create or independently verify a payment.");
  line("Original source records and transaction references remain separately preserved.");
  for(const part of items)await copyPdf(pdf,part);
  pdf.setTitle("Complete project record - "+purchaseOrder);
  pdf.setSubject("Private consolidated forms, agreement, invoice and verified receipts");
  pdf.setCreator("Scruffy Butt Digital Designs private archive");
  const bytes=new Uint8Array(await pdf.save({useObjectStreams:false}));
  if(bytes.length>30_000_000)throw new RangeError("Master archive exceeds 30MB");
  return {pdf:bytes,sha256:await sha256Hex(bytes),pageCount:pdf.getPageCount(),
    componentHashes:items.map(p=>({kind:p.kind,sha256:p.sha256})),status:"final"};
}
