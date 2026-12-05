// PRIVATE STAGING: owner-approved business identity and staged evidence stamps.
// Stamps are annotations on a COPY of the PDF; preserve original, signatures,
// payment verification, and independent signed records for audit.
import {PDFDocument,StandardFonts,rgb,degrees} from "pdf-lib";
import {sha256Hex} from "./signature-records.mjs";
const PO=/^SBDD-\d{4}-[A-Z0-9]{8}$/;
const EIN=/^\*\*-\*\*\*[0-9]{4}$/;
const email=x=>typeof x==="string"&&x.length<=160&&/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x);
const text=(x,max=160)=>typeof x==="string"&&x.trim()&&x.length<=max&&!/[\x00-\x1f]/.test(x);
const validDate=x=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}T/.test(x)&&!Number.isNaN(Date.parse(x));
function safe(x){return String(x).normalize("NFKD").replace(/[^\x20-\x7e]/g,"?").slice(0,130)}
export function validateBusinessAgreementRecord(record){
 if(!record||!PO.test(record.purchaseOrder||"")||
   !Number.isSafeInteger(record.revision)||record.revision<1||
   record.businessName!=="Scruffy Butt Digital Designs"||
   record.businessStructure!=="sole proprietorship"||
   !text(record.businessContactName)||!email(record.businessEmail)||
   !text(record.businessWebsite)||!/^https:\/\//.test(record.businessWebsite)||
   !text(record.businessCityState,120)||!EIN.test(record.einMasked||"")||
   !validDate(record.initialRequestAt)||!validDate(record.approvedAt)||
   Date.parse(record.initialRequestAt)>Date.parse(record.approvedAt))
   throw new TypeError("Invalid owner-approved agreement business identity");
 return Object.freeze({
  purchaseOrder:record.purchaseOrder,revision:record.revision,
  businessName:record.businessName,businessStructure:record.businessStructure,
  businessContactName:record.businessContactName,
  businessEmail:record.businessEmail,businessWebsite:record.businessWebsite,
  businessCityState:record.businessCityState,einMasked:record.einMasked,
  initialRequestAt:record.initialRequestAt,approvedAt:record.approvedAt
 });
}
export async function applyAgreementRecordStamp({
 pdfBytes,record,stage,signedAt,completedAt,reviewedSignature=false,
 verifiedCompletion=false
}){
 const info=validateBusinessAgreementRecord(record);
 if(!(pdfBytes instanceof Uint8Array)||pdfBytes.byteLength>30_000_000||
    new TextDecoder().decode(pdfBytes.subarray(0,5))!=="%PDF-"||
    !["prepared","signed","completed"].includes(stage))
   throw new TypeError("Invalid agreement stamp request");
 if(stage!=="prepared"&&(!reviewedSignature||!validDate(signedAt)))
   throw new Error("Signed record verification required");
 if(stage==="completed"&&(!verifiedCompletion||!validDate(completedAt)||
     Date.parse(completedAt)<Date.parse(signedAt)))
   throw new Error("Completed date and verified closeout required");
 if(stage!=="completed"&&completedAt!=null)
   throw new Error("Do not stamp completion on unfinished project");
 const pdf=await PDFDocument.load(pdfBytes,{updateMetadata:false});
 const font=await pdf.embedFont(StandardFonts.Helvetica);
 const bold=await pdf.embedFont(StandardFonts.HelveticaBold);
 const blush=rgb(0.74,0.13,0.25),gray=rgb(0.38,0.38,0.38);
 const stageLabel=stage==="prepared"?"PREPARED - NOT SIGNED":
   stage==="signed"?"SIGNED - COMPLETION PENDING":"FINAL - COMPLETED";
 const stageDate=stage==="completed"?completedAt:stage==="signed"?signedAt:info.approvedAt;
 for(const page of pdf.getPages()){
   const {width,height}=page.getSize();
   page.drawText(stageLabel,{
     x:Math.max(20,width/2-140),y:height/2,
     size:24,font:bold,color:blush,opacity:0.11,rotate:degrees(32)
   });
   page.drawText(safe("PO "+info.purchaseOrder+"  Rev "+info.revision),{
     x:35,y:Math.max(30,height-28),font,size:8,color:gray,opacity:.75
   });
   page.drawText(safe(stageLabel+" | "+new Date(stageDate).toISOString().slice(0,10)+" UTC"),{
     x:35,y:Math.min(24,height-20),font:bold,size:9,color:blush,opacity:.85
   });
 }
 // A front-page business record leaves all original document text unaltered.
 const first=pdf.insertPage(0,[612,792]);
 const lines=[
  "SCRUFFY BUTT DIGITAL DESIGNS - AGREEMENT RECORD",
  "Business: "+info.businessName+" ("+info.businessStructure+")",
  "Contact: "+info.businessContactName,
  "Email: "+info.businessEmail,
  "Website: "+info.businessWebsite,
  "Business location: "+info.businessCityState,
  "Tax EIN (masked for customer copy): "+info.einMasked,
  "Purchase order: "+info.purchaseOrder,
  "Approved revision: "+info.revision,
  "Initial request (UTC): "+info.initialRequestAt,
  "Approved terms (UTC): "+info.approvedAt,
  "Document state: "+stageLabel,
  ...(signedAt?["Signed (UTC): "+signedAt]:[]),
  ...(completedAt?["Finished (UTC): "+completedAt]:[]),
  "Federal copyright rights depend on the executed rights-holder writing.",
  "A document stamp is administrative evidence, not proof of rights transfer.",
  "The original signed PDF and original record must remain independently archived."
 ];
 lines.forEach((x,i)=>first.drawText(safe(x),{
  x:42,y:748-28*i,size:i===0?12:9,
  font:i===0?bold:font,color:i===0?blush:gray,maxWidth:540
 }));
 pdf.setSubject("Owner-approved business record "+stageLabel);
 const output=new Uint8Array(await pdf.save({useObjectStreams:false}));
 return {pdf:output,sha256:await sha256Hex(output),stage,
   finishedAt:stage==="completed"?completedAt:null};
}
