import assert from "node:assert/strict";
import {PDFDocument} from "pdf-lib";
import {approvedAgreementManifest,assertManifestMatches} from "./agreement-manifest.mjs";
import {assembleAuthenticatedPacket} from "./packet-handoff.mjs";

async function samplePdf(width=612) {
  const doc=await PDFDocument.create();
  doc.addPage([width,792]);
  return new Uint8Array(await doc.save());
}
const sections13=await samplePdf();
const section4=await samplePdf();
const source={
  purchaseOrder:"SBDD-2026-AB12CD34",revision:2,sections13,section4,
  approvedTotalCents:150000,includedHours:24,extras:[]
};
const approved=await approvedAgreementManifest(source);
const payload={
  purchaseOrder:source.purchaseOrder,revision:source.revision,
  approvedTotalCents:source.approvedTotalCents,includedHours:source.includedHours,
  agreementSha256:approved.hash,customer:"Jamie Example",
  printedName:"Jamie Example",electronicSignatureConsent:true,
  initials:[
    {section:"Project agreement",initials:"JE"},
    {section:"Payment and invoices",initials:"JE"},
    {section:"Ownership and permitted use",initials:"JE"},
    {section:"Privacy and project materials",initials:"JE"}
  ],
  gallery:"no",ai:"yes",photos:"no",copyrightDecision:"decline",
  signatureType:"typed",signature:"Jamie Example"
};
assertManifestMatches(approved.hash,payload,approved);
const packet=await assembleAuthenticatedPacket({
  invitedManifestSha256:approved.hash,payload,ownerApprovedDocuments:source,
  now:new Date("2026-12-05T12:30:00Z")
});
assert.equal(packet.pages,3);
assert.equal(packet.manifestSha256,approved.hash);
assert.equal(packet.record.signedAt,"2026-12-05T12:30:00.000Z");
await assert.rejects(assembleAuthenticatedPacket({
  invitedManifestSha256:approved.hash,payload,
  ownerApprovedDocuments:{...source,approvedTotalCents:150001}
}),/do not match invitation/);
await assert.rejects(assembleAuthenticatedPacket({
  invitedManifestSha256:approved.hash,payload,
  ownerApprovedDocuments:{...source,section4:await samplePdf(613)}
}),/do not match invitation/);
await assert.rejects(assembleAuthenticatedPacket({
  invitedManifestSha256:approved.hash,payload:{...payload,ai:"no"},
  ownerApprovedDocuments:source
}),/Invalid signature payload/);
await assert.rejects(assembleAuthenticatedPacket({
  invitedManifestSha256:"0".repeat(64),payload,ownerApprovedDocuments:source
}),/do not match invitation/);
console.log("Agreement manifest and signing handoff checks passed");
