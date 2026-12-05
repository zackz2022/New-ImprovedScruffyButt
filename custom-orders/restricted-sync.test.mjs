import assert from "node:assert/strict";
import {webcrypto} from "node:crypto";
import {planPrivateSync} from "./restricted-sync.mjs";
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const bytes=new TextEncoder().encode("%PDF-1.4\nfictional signed agreement\n%%EOF");
const sha256=[...new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))]
  .map(n=>n.toString(16).padStart(2,"0")).join("");
const job={purchaseOrder:"SBDD-2026-AB12CD34",revision:1,
  kind:"master-project-record",sha256,
  objectKey:"orders/"+"a".repeat(64)+"/v1/master-project-record/"+sha256+".pdf"};
let uploads=0,upserts=0,lookups=0;
const bucket={async get(){return {
  customMetadata:{sha256},async arrayBuffer(){return bytes.buffer;}
}}};
const drive={
 async findByKey({key,folderId}){assert.ok(key.includes(sha256));assert.equal(folderId,"restrictedfolder123");lookups++;return null;},
 async uploadRestrictedPdf(input){uploads++;assert.equal(input.shareWithAnyone,false);
  assert.equal(input.mimeType,"application/pdf");return {id:"private-drive-file-id"};}
};
const asana={
 async findByKey(){return null;},
 async upsertStatus(data){upserts++;assert.doesNotMatch(data.details,/example@|https?:\/\//);
 return {id:"123456789"};}
};
const settings={job,privateBucket:bucket,drive,asana,
  driveFolderId:"restrictedfolder123",asanaProjectId:"123456789"};
const done=await planPrivateSync(settings);
assert.equal(done.driveFileId,"private-drive-file-id");
assert.equal(done.asanaTaskId,"123456789");
assert.equal(uploads,1);assert.equal(upserts,1);assert.equal(lookups,1);
await assert.rejects(planPrivateSync({...settings,job:{...job,kind:"signed-agreement",objectKey:job.objectKey.replace("master-project-record","signed-agreement")}}),\n  /Only the completed master project PDF/);\nawait assert.rejects(planPrivateSync({...settings,job:{...job,sha256:"b".repeat(64)}}),
  /integrity mismatch/);
await assert.rejects(planPrivateSync({...settings,driveFolderId:"public"}),/not configured/);
await assert.rejects(planPrivateSync({...settings,job:{...job,objectKey:"../secret"}}),
  /Invalid private archive sync job/);
console.log("Restricted sync respects scoped metadata-only Asana and PDF integrity");
