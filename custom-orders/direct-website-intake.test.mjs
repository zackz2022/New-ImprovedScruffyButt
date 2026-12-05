import assert from "node:assert/strict";
import worker from "./direct-intake-worker.mjs";
import {ScruffyAdmission} from "./global-admission-object.mjs";
const url="https://www.scruffybuttdigitaldesigns.com/api/custom-orders";
const forbidden=await worker.fetch(new Request(url,{
 method:"POST",headers:{"Origin":"https://attacker.invalid",
 "Content-Type":"application/json"},body:"{}"
}),{});
assert.equal(forbidden.status,403);
const notEnabled=await worker.fetch(new Request(url,{
 method:"POST",headers:{"Origin":"https://www.scruffybuttdigitaldesigns.com",
 "Content-Type":"application/json"},body:"{}"
}),{});
assert.equal(notEnabled.status,503);
assert.equal((await notEnabled.json()).code,"SUBMISSIONS_UNAVAILABLE");
const unknown=await worker.fetch(new Request("https://example.test/not-intake"),{});
assert.equal(unknown.status,404);
const noOptions=await worker.fetch(new Request(url,{method:"OPTIONS"}),{});
assert.equal(noOptions.status,405);
const storageData=new Map();let chain=Promise.resolve();
const storage={transaction(fn){
 const run=chain.then(()=>fn({
  get:async k=>storageData.get(k),
  put:async(k,v)=>storageData.set(k,v)
 }));
 chain=run.catch(()=>{});return run;
}};
const secret="fictional-long-private-owner-token";
const gate=new ScruffyAdmission({storage},{INTAKE_INTERNAL_SECRET:secret});
const bad=await gate.fetch(new Request("https://internal.test/admit",{
 method:"POST",headers:{"X-Internal-Authorization":"wrong",
 "Content-Type":"application/json"},body:"{}"
}));
assert.equal(bad.status,403);
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const hash="a".repeat(64),keyHash="b".repeat(64);
const make=(n,projectHash=hash,retryHash=keyHash)=>gate.fetch(new Request(
 "https://internal.test/admit",{
 method:"POST",headers:{"X-Internal-Authorization":secret,
 "Content-Type":"application/json"},
 body:JSON.stringify({submissionId:id(n),projectHash,idempotencyHash:retryHash})
}));
const first=await make(1);
assert.equal(first.status,200);
const original=await first.json();
assert.equal(original.lane,"immediate");
const repeated=await make(2);
assert.equal(repeated.status,200);
const reused=await repeated.json();
assert.equal(reused.submissionId,original.submissionId);
assert.equal(reused.reused,true);
assert.equal(storageData.get("accepted-submissions").length,1);
console.log("PASS fail-closed public route, strict origin, internal auth, DO duplicate submission");
