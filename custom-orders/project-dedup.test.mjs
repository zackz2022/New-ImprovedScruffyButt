import assert from "node:assert/strict";
import {projectFingerprint} from "./project-duplicate-fingerprint.mjs";
import {admitWebsiteSubmission,MAX_IN_WINDOW,
 releaseUnpersistedSubmission,SubmissionRateLimitError,MAX_IN_TWO_MINUTES}
 from "./submission-admission.mjs";
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const secret="fictional-test-only-hmac-secret-at-least-32-chars";
const client={clientName:"  Jane   Doe ",email:"Jane@example.test",
 projectDescription:"Website redesign",serviceSelection:"Website",
 customizations:"Five pages"};
const hash=await projectFingerprint(client,secret);
assert.match(hash,/^[a-f0-9]{64}$/);
assert.equal(hash,await projectFingerprint({...client,
 clientName:"jane doe",email:" jane@EXAMPLE.TEST "},secret));
const otherProject=await projectFingerprint({...client,
 projectDescription:"Logo redesign"},secret);
assert.notEqual(hash,otherProject);
const otherEmail=await projectFingerprint({...client,
 email:"other@example.test"},secret);
assert.notEqual(hash,otherEmail);
const data=new Map();let chain=Promise.resolve();
const storage={transaction(fn){
 const call=chain.then(()=>fn({
  get:async k=>data.get(k),put:async(k,v)=>{data.set(k,v)}
 }));
 chain=call.catch(()=>{});return call;
}};
const base=1796500000000;
const five=await Promise.all(Array.from({length:5},(_,n)=>
 admitWebsiteSubmission(storage,{submissionId:id(n+1),
 projectHash:hash,now:base+n})));
assert.equal(five.filter(x=>x.reused===false).length,1);
assert.equal(five.filter(x=>x.duplicate===true).length,4);
assert.equal(new Set(five.map(x=>x.submissionId)).size,1);
assert.equal(new Set(five.map(x=>x.acceptedAt)).size,1);
assert.equal(data.get("accepted-submissions").length,1);
assert.equal(data.get("recent-project-fingerprints").length,1);
// A genuinely different project from same person gets its own ID.
const distinct=await admitWebsiteSubmission(storage,{
 submissionId:id(6),projectHash:otherProject,now:base+6
});
assert.equal(distinct.reused,false);
assert.equal(data.get("accepted-submissions").length,2);
// Repeated clicks when quota fills do not consume additional capacity.
const remaining=await Promise.all(Array.from({length:MAX_IN_WINDOW-2},(_,i)=>
 admitWebsiteSubmission(storage,{submissionId:id(100+i),
 projectHash:null,now:base+50+i})));
assert.equal(remaining.length,48);
const overflow=await admitWebsiteSubmission(storage,{
 submissionId:id(500),projectHash:otherEmail,now:base+200
});
assert.equal(overflow.lane,"waiting");
const additional=await Promise.all(Array.from({length:MAX_IN_TWO_MINUTES-51},(_,i)=>
 admitWebsiteSubmission(storage,{submissionId:id(600+i),now:base+201+i})));
assert.equal(additional.length,49);
assert(additional.every(x=>x.lane==="waiting"));
await assert.rejects(admitWebsiteSubmission(storage,{
 submissionId:id(900),now:base+280
}),e=>e instanceof SubmissionRateLimitError);
const replayUnderLimit=await admitWebsiteSubmission(storage,{
 submissionId:id(501),projectHash:hash,now:base+201
});
assert.equal(replayUnderLimit.duplicate,true);
assert.equal(replayUnderLimit.submissionId,id(1));
assert.equal(data.get("accepted-submissions").length,100);
// Rollback only after verified persistence failure releases both ledgers.
const released=await releaseUnpersistedSubmission(storage,{
 submissionId:id(6),acceptedAt:distinct.acceptedAt,
 projectHash:otherProject,persistenceFailed:true
});
assert.equal(released.released,true);
assert.equal(data.get("recent-project-fingerprints").some(x=>x.id===id(6)),false);
const retried=await admitWebsiteSubmission(storage,{
 submissionId:id(502),projectHash:otherProject,now:base+300
});
assert.equal(retried.duplicate,false);
assert.equal(retried.reused,false);
// Same customer/project after deduplication period is a new legitimate job.
const later=await admitWebsiteSubmission(storage,{
 submissionId:id(503),projectHash:hash,now:base+15*60_000+1000
});
assert.equal(later.reused,false);
assert.equal(later.submissionId,id(503));
console.log("PASS five clicks = one request, same timestamp, quota counted once, distinct projects accepted, rollback, 15-minute expiry");
