// PRIVATE DRAFT ONLY — Federal copyright rights schedule (17 USC 101, 201,
// 202, 204; 15 USC 7001). NOT an executed transfer without the signature of
// the actual copyright owner or authorized agent and verified intent.
import {PDFDocument,StandardFonts} from "pdf-lib";
import {sha256Hex} from "./signature-records.mjs";
import {validateBusinessAgreementRecord,applyAgreementRecordStamp} from "./business-record-stamp.mjs";
import {addCopyrightBrandHeaders} from "./copyright-logo-header.mjs";
const PO=/^SBDD-\d{4}-[A-Z0-9]{8}$/;
const valid=(s,n=300)=>typeof s==="string"&&s.trim().length>0&&s.length<=n&&!/[\x00-\x1f]/.test(s);
const lineItems=(xs,name)=>{
 if(!Array.isArray(xs)||xs.length>35||xs.some(x=>!x||!valid(x.name,150)||
   !Number.isSafeInteger(x.quantity)||x.quantity<1||x.quantity>10000||
   !Number.isSafeInteger(x.approvedPriceCents)||x.approvedPriceCents<0||
   (x.description!=null&&!valid(x.description,300))))
  throw new TypeError("Invalid approved "+name);
 return xs.map(x=>({name:x.name.trim(),quantity:x.quantity,
    description:x.description?.trim()||"",approvedPriceCents:x.approvedPriceCents}));
};
const ascii=s=>String(s).normalize("NFKD").replace(/[^\x20-\x7e]/g,"?").trim();
export function buildFederalCopyrightTerms(approved,ownerAuthorization){
 if(!approved||!ownerAuthorization||ownerAuthorization.ownerApproved!==true||
   !PO.test(approved.purchaseOrder||"")||
   !Number.isSafeInteger(approved.revision)||approved.revision<1||
   !Number.isSafeInteger(approved.approvedTotalCents)||approved.approvedTotalCents<0||
   !Number.isSafeInteger(approved.includedHours)||approved.includedHours<0||
   !valid(approved.creatorLegalName,150)||!valid(approved.currentRightsHolder,150)||
   !valid(approved.customerLegalName,150)||!valid(approved.workDescription,1000)||
   !valid(approved.projectTitle,150)||
   !["assignment","license","no-transfer"].includes(approved.rightsType)||
   !valid(approved.rightsGranted,1000)||!valid(approved.rightsReserved,1000)||
   !valid(approved.thirdPartyAndAiLimits,1000)||
   !valid(approved.deliveryTerms,500))
  throw new TypeError("Owner-approved copyright record incomplete");
 const businessRecord=validateBusinessAgreementRecord(approved.businessRecord);
 if(businessRecord.purchaseOrder!==approved.purchaseOrder||businessRecord.revision!==approved.revision)
  throw new TypeError("Business identity must match approved order");
 const services=lineItems(approved.services,"services");
 const addons=lineItems(approved.addons||[],"add-ons");
 const customizations=lineItems(approved.customizations||[],"customizations");
 if(!services.length)throw new TypeError("No approved services");
 if(approved.rightsType==="assignment"&&!approved.transferEffectiveOnFullPayment)
  throw new TypeError("Owner-approved transfer conditions missing");
 if(approved.rightsType==="license"&&!valid(approved.licenseDuration,150))
  throw new TypeError("License duration required");
 // A server-controlled approved record; never derive selections or prices from
 // the signer's browser fields.
 return Object.freeze({
  schema:"sbdd-federal-copyright-draft-v1",businessRecord,
  purchaseOrder:approved.purchaseOrder,revision:approved.revision,
  projectTitle:approved.projectTitle,customerLegalName:approved.customerLegalName,
  creatorLegalName:approved.creatorLegalName,
  currentRightsHolder:approved.currentRightsHolder,
  workDescription:approved.workDescription,services,addons,customizations,
  rightsType:approved.rightsType,rightsGranted:approved.rightsGranted,
  rightsReserved:approved.rightsReserved,
  thirdPartyAndAiLimits:approved.thirdPartyAndAiLimits,
  deliveryTerms:approved.deliveryTerms,
  licenseDuration:approved.rightsType==="license"?approved.licenseDuration:null,
  transferEffectiveOnFullPayment:approved.rightsType==="assignment",
  approvedTotalCents:approved.approvedTotalCents,
  includedHours:approved.includedHours,
  ownerApprovalId:ownerAuthorization.approvalId||"owner-reviewed"
 });
}
export async function createFederalCopyrightDraftPdf(record,{logoBytes,privateEin}={}){
 if(record?.schema!=="sbdd-federal-copyright-draft-v1")throw new TypeError("Approved draft needed");
 // Full EIN is supplied only via a privileged business profile, never by the
 // signer or browser. Match against the approved masked identifier.
 if(typeof privateEin!=="string" || !/^\d{2}-\d{7}$/.test(privateEin) ||
    !record.businessRecord?.einMasked?.endsWith(privateEin.slice(-4)))
   throw new TypeError("Private copyright EIN is missing or mismatched");
 const pdf=await PDFDocument.create();
 const font=await pdf.embedFont(StandardFonts.Helvetica);
 const bold=await pdf.embedFont(StandardFonts.HelveticaBold);
 let page,y;
 const next=()=>{page=pdf.addPage([612,792]);y=695};
 const write=(text,head=false)=>{
   const input=ascii(text);const chars=head?68:96;
   for(let start=0;start<input.length;start+=chars){
     if(y<70)next();
     page.drawText(input.slice(start,start+chars),{x:42,y,font:head?bold:font,
       size:head?12:9,maxWidth:530});y-=head?21:15;
   }
   if(!input.length)y-=10;
 };
 const section=s=>{y-=7;write(s,true)};
 next();
 write("SCRUFFY BUTT DIGITAL DESIGNS — FEDERAL COPYRIGHT RIGHTS RECORD",true);
 write("DRAFT FOR REVIEW — NOT AN EXECUTED COPYRIGHT ASSIGNMENT",true);
 write("Purchase order: "+record.purchaseOrder+" | Revision: "+record.revision);
 section("1. IDENTIFICATION OF AUTHOR, WORK AND RIGHTS HOLDER");
 write("Project: "+record.projectTitle);
 write("Creator / author: "+record.creatorLegalName);
 write("Current copyright rights holder: "+record.currentRightsHolder);
 write("Customer / intended recipient: "+record.customerLegalName);
 write("Identified work: "+record.workDescription);
 write("Copyright generally initially belongs to the author (17 USC 201(a)).");
 write("Ownership of a copy is separate from copyright ownership (17 USC 202).");
 section("2. COPYRIGHT AGREEMENT TERMS AND BUSINESS IDENTIFICATION");
 write("Business: "+record.businessRecord.businessName);
 write("Business EIN (copyright agreement only): "+privateEin);
 write("Initial client request (UTC): "+record.businessRecord.initialRequestAt);
 write("Business email: "+record.businessRecord.businessEmail);
 write("Business website: "+record.businessRecord.businessWebsite);
 write("Approved services, add-ons and customizations attached to PO:");
 const items=[["Requested services",record.services],["Add-ons",record.addons],
   ["Customizations",record.customizations]];
 for(const [label,list] of items){
   write(label,true);if(!list.length)write("None approved");
   for(const item of list)write(item.quantity+" x "+item.name+
     (item.description?" — "+item.description:"")+
     " | approved line amount $"+(item.approvedPriceCents/100).toFixed(2));
 }
 write("Approved project total: $"+(record.approvedTotalCents/100).toFixed(2));
 write("Included labor hours: "+record.includedHours+
   " | extra labor only as separately approved under the signed service terms");
 write("Agreed delivery by item: "+record.deliveryTerms);
 section("3. RIGHTS BEING GRANTED, RESERVED AND EXCLUDED");
 write("Arrangement: "+record.rightsType);
 write("Rights included: "+record.rightsGranted);
 write("Rights reserved / excluded: "+record.rightsReserved);
 write("Third-party materials and AI limitations: "+record.thirdPartyAndAiLimits);
 if(record.rightsType==="assignment"){
   write("Assignment intended to take effect only on verified full payment,");
   write("AND execution by the actual copyright owner or authorized agent.");
   write("17 USC 204(a) requires a signed writing by that rights holder.");
 }else if(record.rightsType==="license"){
   write("License duration / conditions: "+record.licenseDuration);
   write("No ownership transfer is made by this license document.");
 }else write("No copyright ownership is transferred by this document.");
 write("Commissioning work alone does not prove work-made-for-hire status.");
 write("Work-made-for-hire claims require applicable 17 USC 101 conditions.");
 section("4. ELECTRONIC EXECUTION — SEPARATE RIGHTS-HOLDER SIGNATURE");
 write("Copyright holder / authorized agent printed name: ______________");
 write("Authorized agent capacity (if applicable): _____________________");
 write("Rights holder signature: __________________ Date: _____________");
 write("Customer acknowledgement: ________________ Date: ___________");
 write("An authenticated e-sign system must attach signing evidence.");
 write("Electronic signatures may satisfy requirements where 15 USC 7001 applies.");
 write("A customer-only signature cannot transfer a creator's copyright.");
 section("5. PRIVATE CHAIN-OF-TITLE ARCHIVE");
 write("Preserve the signed instrument, revision, owner authority, work");
 write("identification, consent, payment evidence and delivery confirmations.");
 write("Final legal archive retention is intended to be indefinite,");
 write("subject to applicable law and privacy/legal-review exceptions.");
 pdf.setTitle("Federal copyright rights draft - "+record.purchaseOrder);
 pdf.setSubject("Unexecuted owner-approved assignment or license terms");
 const bytes=new Uint8Array(await pdf.save({useObjectStreams:false}));
 const stamped=await applyAgreementRecordStamp({pdfBytes:bytes,
   record:record.businessRecord,stage:"prepared"});
 return addCopyrightBrandHeaders(stamped.pdf,{logoBytes});
}
