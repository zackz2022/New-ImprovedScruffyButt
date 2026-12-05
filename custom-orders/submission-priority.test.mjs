import assert from "node:assert/strict";
import {admitWebsiteSubmission,releaseUnpersistedSubmission,
 submissionRateLimitResponse,SubmissionRateLimitError,admissionResultForScreen}
 from "./submission-admission.mjs";
import {claimTimestampPriorityJob} from "./timestamp-priority-scheduler.mjs";
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
// Concurrent requests can reach the serialized object with slightly out-of-order
// timestamps. The admission clock must never go backwards and bypass quotas.
// Serial-transaction storage mock approximates a single Durable Object.
// Do not use a non-atomic KV store for this quota.
const data=new Map();let chain=Promise.resolve();
const storage={transaction(fn){
 const run=chain.then(()=>fn({
  get:async k=>data.get(k),
  put:async(k,v)=>{data.set(k,v)}
 }));
 chain=run.catch(()=>{});return run;
}};
const base=1796500000000;
const attempts=await Promise.allSettled(Array.from({length:110},(_,i)=>
 admitWebsiteSubmission(storage,{submissionId:id(i+1),now:base+(i%10)})));
assert.equal(attempts.filter(x=>x.status==="fulfilled").length,100);
const accepted=attempts.filter(x=>x.status==="fulfilled").map(x=>x.value);
assert.equal(accepted.filter(x=>x.lane==="immediate").length,50);
assert.equal(accepted.filter(x=>x.lane==="waiting").length,50);
const rejected=attempts.filter(x=>x.status==="rejected");
assert.equal(rejected.length,10);
assert(rejected.every(x=>x.reason instanceof SubmissionRateLimitError));
const rejectedResponse=submissionRateLimitResponse(rejected[0].reason);
assert.equal(rejectedResponse.status,429);
assert.equal(rejectedResponse.headers.get("Retry-After"),"60");
assert.deepEqual(await rejectedResponse.json(),{
 code:"SUBMISSION_RATE_LIMIT",
 message:"Error submitting. Try again in a minute.",
 retryAfterSeconds:60
});
assert.equal(admissionResultForScreen({code:"SUBMISSION_RATE_LIMIT"}),
 "Error submitting. Try again in a minute.");
const replay=await admitWebsiteSubmission(storage,{submissionId:id(51),now:base+15000});
assert.equal(replay.reused,true);
assert.equal(replay.lane,"waiting");
await assert.rejects(admitWebsiteSubmission(storage,{submissionId:id(200),now:base+30001}),
 e=>e.code==="SUBMISSION_RATE_LIMIT");
const passed=await admitWebsiteSubmission(storage,{submissionId:id(200),now:base+120001});
assert.equal(passed.reused,false);
assert.equal(passed.lane,"immediate");
const release=await releaseUnpersistedSubmission(storage,{
 submissionId:id(200),acceptedAt:passed.acceptedAt,persistenceFailed:true
});
assert.equal(release.released,true);
const again=await admitWebsiteSubmission(storage,{submissionId:id(200),now:base+120002});
assert.equal(again.accepted,true);
await assert.rejects(releaseUnpersistedSubmission(storage,{
 submissionId:id(200),acceptedAt:again.acceptedAt,persistenceFailed:false
}),/Verified rollback/);
// Verify atomic SQL claim has newest-first priority and aged-job guard.
// The database itself enforces ordering; this mock captures query and binds.
let sql="",binds=[],called=0;
const db={prepare(query){sql=query;
 return {bind(...b){binds=b;return this;},async first(){
  called++;
  return {task_id:id(12),created_at:new Date(base+12000).toISOString(),
   attempts:1,lease_until:binds[1]};
 }};}};
const got=await claimTimestampPriorityJob(db,{now:new Date(base+30000),
 leaseToken:id(999)});
assert.equal(got.taskId,id(12));
assert.equal(got.leaseToken,id(999));
assert.match(sql,/UPDATE website_order_jobs/);
assert.match(sql,/RETURNING task_id/);
assert.match(sql,/CASE WHEN created_at<=\? THEN 0 ELSE 1 END/);
assert.match(sql,/CASE WHEN created_at>\? THEN created_at END DESC/);
assert.equal(binds[2],new Date(base+30000-120000).toISOString());
assert.equal(called,1);
console.log("PASS: 50 immediate/30s, requests 51-100 waiting, 101st 429, one-minute retry, idempotency, rollback, newest-first SQL and aged-job protection");
