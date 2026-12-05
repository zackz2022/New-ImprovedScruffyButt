import assert from "node:assert/strict";
import {PDFDocument} from "pdf-lib";
import {createSignedAgreementPacket} from "./signed-packet.mjs";

const hash = async bytes => Array.from(new Uint8Array(
  await crypto.subtle.digest("SHA-256", bytes)), v => v.toString(16).padStart(2,"0")).join("");
const makePdf = async count => {
  const doc=await PDFDocument.create();
  for(let i=0;i<count;i++)doc.addPage([612,792]);
  return new Uint8Array(await doc.save());
};
const sections13=await makePdf(3), section4=await makePdf(1);
const record={
  purchaseOrder:"SBDD-2026-AB12CD34",revision:1,
  customer:"Jamie Example",printedName:"Jamie Example",
  approvedTotalCents:150000,includedHours:24,
  electronicSignatureConsent:true,
  initials:[
    {section:"Project agreement",initials:"JE"},
    {section:"Payment and invoices",initials:"JE"},
    {section:"Ownership and permitted use",initials:"JE"},
    {section:"Privacy and project materials",initials:"JE"}
  ],
  gallery:"no",ai:"yes",photos:"no",copyrightDecision:"decline",
  signatureType:"typed",signature:"Jamie Example",
  signedAt:"2026-12-05T12:00:00.000Z"
};
const args={
  approvedSections13Pdf:sections13,
  approvedSection4Pdf:section4,
  expectedSections13Sha256:await hash(sections13),
  expectedSection4Sha256:await hash(section4),record
};
const result=await createSignedAgreementPacket(args);
assert.equal(result.pages,5);
assert.match(new TextDecoder().decode(result.pdf.subarray(0,8)), /^%PDF-/);
assert.equal(result.sha256,await hash(result.pdf));
const loaded=await PDFDocument.load(result.pdf);
assert.equal(loaded.getPageCount(),5);
await assert.rejects(createSignedAgreementPacket({...args,expectedSection4Sha256:"0".repeat(64)}),/hash mismatch/);
await assert.rejects(createSignedAgreementPacket({...args,record:{...record,ai:"no"}}),/Invalid approved signing/);
await assert.rejects(createSignedAgreementPacket({...args,record:{...record,signature:"Someone Else"}}),/Invalid approved signing/);
const withExtra=await makePdf(1);
const extra=await createSignedAgreementPacket({...args,approvedExtras:[{pdf:withExtra,sha256:await hash(withExtra)}]});
assert.equal(extra.pages,6);
console.log("Signed packet assembly and source hash checks passed");
