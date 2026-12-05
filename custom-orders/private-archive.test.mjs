import assert from "node:assert/strict";
import {webcrypto} from "node:crypto";
import {archiveReviewedSignedAgreement} from "./private-archive.mjs";
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const pdf=new TextEncoder().encode("%PDF-1.4\nfictional only\n%%EOF");
const hash=[...new Uint8Array(await crypto.subtle.digest("SHA-256",pdf))]
  .map(n=>n.toString(16).padStart(2,"0")).join("");
const inviteId="00000000-0000-4000-8000-000000000000";
let written=null,saved=null,writeCount=0;
const r2={
 async head(key){return written?.key===key?{size:pdf.byteLength,customMetadata:{sha256:hash}}:null;},
 async put(key,bytes,options){writeCount++;assert.equal(options.httpMetadata.contentType,"application/pdf");
  assert.ok(key.startsWith("orders/"));assert.equal(bytes.byteLength,pdf.byteLength);
  written={key};}
};
let verifiedRecord={
 source_id:"fictional-lead",revision:1,pdf_sha256:hash,
 signed_pdf:pdf.buffer,owner_reviewed_at:"2026-12-05T12:00:00.000Z"
};
const db={
 prepare(sql){return {bind(...args){return {
  async first(){
   if(sql.includes("FROM custom_order_signature_records")){
    assert.match(sql,/s\.owner_reviewed_at IS NOT NULL/);
    return verifiedRecord.owner_reviewed_at ? verifiedRecord : null;
   }
   if(sql.includes("FROM custom_order_archive_items"))return saved;
   throw Error("Unexpected read");},
   sql,args
 };}};},
 async batch(queries){
  assert.equal(queries.length,1);
  const params=queries[0].args;
  saved={object_key:params[3],sha256:params[4],byte_length:params[5]};
  return queries.map(()=>({meta:{changes:1}}));
 }
};
const input={db,r2,inviteId};
const first=await archiveReviewedSignedAgreement(input);
assert.equal(first.archived,true);assert.equal(first.sha256,hash);
assert.deepEqual(first.queuedDestinations,[]);
const second=await archiveReviewedSignedAgreement(input);
assert.equal(second.sha256,hash);assert.equal(writeCount,1);
verifiedRecord={...verifiedRecord,owner_reviewed_at:null};
await assert.rejects(archiveReviewedSignedAgreement(input),/not ready/);
verifiedRecord={...verifiedRecord,owner_reviewed_at:"2026-12-05T12:00:00.000Z",pdf_sha256:"b".repeat(64)};
await assert.rejects(archiveReviewedSignedAgreement(input),/hash mismatch/);
console.log("Reviewed-only R2 archive integrity and retry idempotency checks passed");
