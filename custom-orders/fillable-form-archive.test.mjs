import assert from "node:assert/strict";
import {archiveCompletedFillableForm} from "./fillable-form-archive.mjs";
const saved=new Map();
const r2={
 async head(k){const x=saved.get(k);return x?{size:x.bytes.length,customMetadata:x.opts.customMetadata}:null},
 async put(k,b,opts){if(saved.has(k))throw Error("overwrite");saved.set(k,{bytes:new Uint8Array(b),opts})},
 async get(k){const x=saved.get(k);return x?{arrayBuffer:async()=>x.bytes.buffer.slice(0)}:null}
};
const args={r2,sourceId:"fictional-source",purchaseOrder:"SBDD-2026-AB12CD34",
 revision:1,templateId:"service-schedule",pdf:new TextEncoder().encode("%PDF-fictional-test"),
 extractedFields:{purchaseOrder:"SBDD-2026-AB12CD34",revision:"1",customerName:"Fictional Test"},
 extractedFromPdf:true,ownerApproved:true};
const first=await archiveCompletedFillableForm(args);
assert.equal(first.verifiedPrivateCopy,true);
assert.equal(saved.size,2);
assert.deepEqual(await archiveCompletedFillableForm(args),first);
assert.equal(saved.size,2);
const json=JSON.parse(new TextDecoder().decode(saved.get(first.fieldObjectKey).bytes));
assert.equal(json.fields.customerName,"Fictional Test");
assert.equal(json.pdfSha256,first.pdfSha256);
await assert.rejects(archiveCompletedFillableForm({...args,
 extractedFields:{...args.extractedFields,purchaseOrder:"SBDD-2026-XXXXXXXX"}}),/mismatch/);
await assert.rejects(archiveCompletedFillableForm({...args,
 templateId:"copyright-transfer"}),/Verified signing evidence/);
const broken={...r2, get:async()=>({arrayBuffer:async()=>new Uint8Array([1]).buffer})};
await assert.rejects(archiveCompletedFillableForm({...args,r2:broken}),/checksum verification/);
console.log("Private fillable PDF and readable-field archive isolation passed");
