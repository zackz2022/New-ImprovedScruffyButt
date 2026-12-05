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
const logoBytes=new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lT0AAAAASUVORK5CYII=","base64"));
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
