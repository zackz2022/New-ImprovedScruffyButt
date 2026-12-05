import assert from "node:assert/strict";
import {webcrypto} from "node:crypto";
import {PDFDocument} from "pdf-lib";
import {buildFederalCopyrightTerms,createFederalCopyrightDraftPdf} from "./federal-copyright-form.mjs";
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const businessRecord={purchaseOrder:"SBDD-2026-AB12CD34",revision:3,
 businessName:"Scruffy Butt Digital Designs",businessStructure:"sole proprietorship",
 businessContactName:"Business Owner",businessEmail:"office@example.test",
 businessWebsite:"https://www.scruffybuttdigitaldesigns.com",
 businessCityState:"Pensacola, FL",einMasked:"**-***1234",
 initialRequestAt:"2026-12-01T12:00:00Z",approvedAt:"2026-12-03T12:00:00Z"};
const approved={
 businessRecord,
 purchaseOrder:"SBDD-2026-AB12CD34",revision:3,projectTitle:"Website logo and brand assets",
 customerLegalName:"Fictional Customer",creatorLegalName:"Fictional Designer",
 currentRightsHolder:"Fictional Designer",workDescription:"Custom logo version three",
 services:[{name:"Brand identity",quantity:1,approvedPriceCents:85000}],
 addons:[{name:"Extra social media artwork",quantity:2,approvedPriceCents:10000}],
 customizations:[{name:"Gold accents",quantity:1,approvedPriceCents:5000}],
 approvedTotalCents:110000,includedHours:24,
 rightsType:"assignment",transferEffectiveOnFullPayment:true,
 rightsGranted:"Final approved human-authored logo artwork",
 rightsReserved:"Unused sketches, pre-existing tools and templates",
 thirdPartyAndAiLimits:"Third-party font licenses excluded; AI eligibility not guaranteed",
 deliveryTerms:"Logo files in PNG and SVG after approval"
};
const order=buildFederalCopyrightTerms(approved,{ownerApproved:true,approvalId:"test-approved-1"});
assert.equal(order.services[0].name,"Brand identity");
assert.equal(order.addons[0].quantity,2);
assert.equal(order.customizations[0].name,"Gold accents");
// Generate a non-branded, fictional PNG fixture larger than the 100-byte
// minimum, without loosening the approved-logo production safeguard.
const {deflateSync}=await import("node:zlib");
function pngChunk(type,data){
 const name=Buffer.from(type,"ascii");
 const len=Buffer.alloc(4);len.writeUInt32BE(data.length);
 const bytes=Buffer.concat([name,data]);
 let crc=0xffffffff;
 for(const byte of bytes){
  crc^=byte;
  for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
 }
 const checksum=Buffer.alloc(4);checksum.writeUInt32BE((crc^0xffffffff)>>>0);
 return Buffer.concat([len,bytes,checksum]);
}
const pngHeader=Buffer.alloc(13);
pngHeader.writeUInt32BE(16,0);pngHeader.writeUInt32BE(16,4);
pngHeader[8]=8;pngHeader[9]=2;
const pixels=Buffer.alloc(16*(1+16*3));
for(let y=0;y<16;y++)for(let x=0;x<16;x++){
 const index=y*49+1+x*3;
 pixels[index]=x*17;pixels[index+1]=y*17;pixels[index+2]=(x+y)*8;
}
const logoBytes=new Uint8Array(Buffer.concat([
 Buffer.from([137,80,78,71,13,10,26,10]),
 pngChunk("IHDR",pngHeader),
 pngChunk("IDAT",deflateSync(pixels)),
 pngChunk("IEND",Buffer.alloc(0))
]));
assert.ok(logoBytes.length>100);
const result=await createFederalCopyrightDraftPdf(order,{logoBytes,privateEin:"12-3451234"});
assert.ok(result.pdf.length>500);assert.match(result.sha256,/^[a-f0-9]{64}$/);
const parsed=await PDFDocument.load(result.pdf);
assert.ok(parsed.getPageCount()>0);
await assert.rejects(createFederalCopyrightDraftPdf(order,{logoBytes,privateEin:"12-3456789"}),/EIN is missing or mismatched/);
await assert.rejects(createFederalCopyrightDraftPdf(order,{privateEin:"12-3451234"}),/logo is required/);
assert.throws(()=>buildFederalCopyrightTerms({...approved,rightsType:"assignment",
 transferEffectiveOnFullPayment:false},{ownerApproved:true}),/conditions missing/);
assert.throws(()=>buildFederalCopyrightTerms(approved,{ownerApproved:false}),/incomplete/);
assert.throws(()=>buildFederalCopyrightTerms({...approved,services:[{name:"Tampered",
 quantity:1,approvedPriceCents:-10}]},{ownerApproved:true}),/Invalid approved services/);
assert.throws(()=>buildFederalCopyrightTerms({...approved,rightsType:"license"},
 {ownerApproved:true}),/License duration required/);
console.log("Federal copyright draft preserves exact approved services and requires owner authorization");
