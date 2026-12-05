import assert from "node:assert/strict";
import {approvedAgreementManifest} from "./agreement-manifest.mjs";
import {sha256Hex} from "./signature-records.mjs";
import {loadOwnerApprovedDocuments,saveOwnerApprovedDocuments} from "./approved-documents.mjs";

const pdf=text=>new TextEncoder().encode("%PDF-1.4\n"+text+"\n%%EOF");
const source={purchaseOrder:"SBDD-2026-AB12CD34",revision:2,
 approvedTotalCents:150000,includedHours:24,
 sections13:pdf("sections"),section4:pdf("project-specific"),
 extras:[{kind:"nda",bytes:pdf("private nda")}]};
const inviteId="00000000-0000-4000-8000-000000000000";
const {hash}=await approvedAgreementManifest(source);
const docs=[
 {document_index:0,document_kind:"sections-1-3",document_label:"Approved Sections 1-3",pdf:source.sections13},
 {document_index:1,document_kind:"section-4",document_label:"Project-specific Section 4",pdf:source.section4},
 {document_index:2,document_kind:"nda",document_label:"Confidentiality agreement",pdf:source.extras[0].bytes}
];
for(const row of docs)row.sha256=await sha256Hex(row.pdf);
const set={
 source_id:"test-lead",revision:2,purchase_order:source.purchaseOrder,
 approved_total_cents:source.approvedTotalCents,included_hours:source.includedHours,
 manifest_sha256:hash
};
let documentReads=0;
const db={
 prepare(sql){
  return {bind(...params) {
   return {
    async first(){return set;},
    async all(){documentReads++;return {results:docs};}
   };
  }};
 }
};
const read=await loadOwnerApprovedDocuments(db,inviteId);
assert.equal(read.source.purchaseOrder,source.purchaseOrder);
assert.equal(read.documents.length,3);
assert.equal(read.source.extras[0].kind,"nda");
assert.equal(documentReads,1);
docs[1]={...docs[1],pdf:pdf("changed terms")};
await assert.rejects(loadOwnerApprovedDocuments(db,inviteId),/integrity failed/);
docs[1]={...docs[1],pdf:source.section4};
const reloaded=await loadOwnerApprovedDocuments(db,inviteId);
assert.equal(reloaded.revision,2);
docs[2]={...docs[2],document_index:4};
await assert.rejects(loadOwnerApprovedDocuments(db,inviteId),/malformed/);
await assert.rejects(loadOwnerApprovedDocuments(db,"bad"),/Invalid private invitation/);
await assert.rejects(saveOwnerApprovedDocuments(db,{
 sourceId:"test-lead",revision:2,ownerApprovedSource:source,
 documentLabels:["Sections 1-3","Section 4"]
}),/Invalid approved PDF labels/);
console.log("Private approved document loader rejects tampering and ordering changes");
