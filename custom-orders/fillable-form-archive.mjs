// PRIVATE STAGING ONLY. No public route or delivery.
// Archive the completed combined fillable PDF and machine-readable data
// together under the approved purchase-order revision, without overwrite.
import {sha256Hex} from "./signature-records.mjs";
const PO=/^SBDD-\d{4}-[A-Z0-9]{8}$/;
const SOURCE=/^[A-Za-z0-9_-]{1,100}$/;
const KINDS=new Set(["customer-agreement","project-specific-terms","copyright-transfer",
 "nda","liability-acknowledgment","service-schedule","invoice-and-receipt"]);
const SIGNED=new Set(["customer-agreement","project-specific-terms",
 "copyright-transfer","nda","liability-acknowledgment"]);
const bytes=v=>v instanceof Uint8Array?v:v instanceof ArrayBuffer?new Uint8Array(v):null;
function validateFields(fields){
 if(!fields||typeof fields!=="object"||Array.isArray(fields)||
    Object.keys(fields).length<2||Object.keys(fields).length>250)
  throw new TypeError("Invalid extracted PDF field record");
 const clean=Object.create(null);
 for(const [key,value] of Object.entries(fields)){
  if(!/^[A-Za-z0-9_-]{1,100}$/.test(key)||
    !(typeof value==="boolean"||typeof value==="string")||
    (typeof value==="string"&&(value.length>2000||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value))))
    throw new TypeError("Invalid extracted PDF field");
  clean[key]=value;
 }
 return clean;
}
async function saveExact(r2,key,content,hash,type){
 const existing=await r2.head(key);
 if(existing&& (existing.size!==content.byteLength||
   existing.customMetadata?.sha256!==hash))
  throw new Error("Existing archive object conflicts with approved content");
 if(!existing)await r2.put(key,content,{
  httpMetadata:{contentType:type},
  customMetadata:{sha256:hash}
 });
 const stored=await r2.get(key);
 if(!stored||typeof stored.arrayBuffer!=="function")
  throw new Error("Archived object cannot be read back");
 const storedBytes=new Uint8Array(await stored.arrayBuffer());
 if(storedBytes.byteLength!==content.byteLength||
    await sha256Hex(storedBytes)!==hash)
  throw new Error("Archived object failed checksum verification");
}
export async function archiveCompletedFillableForm({
 r2,sourceId,purchaseOrder,revision,templateId,pdf,extractedFields,
 extractedFromPdf=false,ownerApproved=false,signatureVerified=false
}){
 if(!r2||typeof r2.head!=="function"||typeof r2.put!=="function"||
    typeof r2.get!=="function"||!SOURCE.test(sourceId||"")||
    !PO.test(purchaseOrder||"")||!Number.isSafeInteger(revision)||
    revision<1||!KINDS.has(templateId)||ownerApproved!==true||
    extractedFromPdf!==true)
  throw new TypeError("Trusted owner-approved PDF filing context required");
 if(SIGNED.has(templateId)&&signatureVerified!==true)
  throw new Error("Verified signing evidence required for this completed agreement");
 const b=bytes(pdf);
 if(!b||b.length<5||b.length>10_000_000||
    new TextDecoder().decode(b.subarray(0,5))!=="%PDF-")
  throw new TypeError("Invalid completed PDF");
 const f=validateFields(extractedFields);
 if(f.purchaseOrder!==purchaseOrder||String(f.revision)!==String(revision))
  throw new Error("PDF embedded purchase order / revision mismatch");
 // The caller is responsible for extracting fields from the actual PDF,
 // checking every field against an approved server-side schema, and ensuring
 // that PDF appearances match the extracted values. Do not accept browser
 // fields as evidence of what's rendered in the PDF.
 const pdfHash=await sha256Hex(b);
 const record=JSON.stringify({
  schema:"sbdd-fillable-record-v1",purchaseOrder,revision,templateId,
  pdfSha256:pdfHash,fields:f
 });
 const recordBytes=new TextEncoder().encode(record);
 const recordHash=await sha256Hex(recordBytes);
 const sourceHash=await sha256Hex("sbdd-fillable-source-v1:"+sourceId);
 const prefix=`orders/${sourceHash}/v${revision}/fillable/${templateId}/`;
 const pdfKey=prefix+pdfHash+".pdf";
 const fieldsKey=prefix+pdfHash+".fields.json";
 // Idempotent object keys; never mutate or delete completed records.
 await saveExact(r2,pdfKey,b,pdfHash,"application/pdf");
 await saveExact(r2,fieldsKey,recordBytes,recordHash,"application/json");
 return Object.freeze({
  purchaseOrder,revision,templateId,pdfSha256:pdfHash,
  fieldRecordSha256:recordHash,pdfObjectKey:pdfKey,
  fieldObjectKey:fieldsKey,verifiedPrivateCopy:true
 });
}
