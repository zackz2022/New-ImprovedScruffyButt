// Private first-party intake admission. Bind ONE Durable Object ID for the
// entire website, NOT one ID per visitor/IP. No public route is installed.
// Serialized admission: 50 immediate/30s, excess held in private waiting storage,
// maximum 100 total accepted/rolling 2m. The overflow is not discarded.
export const WINDOW_MS=30_000;
export const MAX_IN_WINDOW=50;
export const TOTAL_WINDOW_MS=120_000;
export const MAX_IN_TWO_MINUTES=100;
export const RETRY_SECONDS=60;
export const DUPLICATE_WINDOW_MS=15*60_000;
const DIGEST=/^[a-f0-9]{64}$/;
const KEY=/^[a-f0-9-]{36}$/i;
export class SubmissionRateLimitError extends Error {
 constructor(){
  super("Error submitting. Try again in a minute.");
  this.name="SubmissionRateLimitError";
  this.code="SUBMISSION_RATE_LIMIT";
  this.status=429;
  this.retryAfter=RETRY_SECONDS;
 }
}
export function submissionRateLimitResponse(error){
 if(error?.code!=="SUBMISSION_RATE_LIMIT")throw error;
 return new Response(JSON.stringify({
  code:error.code,message:error.message,retryAfterSeconds:RETRY_SECONDS
 }),{status:429,headers:{
  "Content-Type":"application/json","Retry-After":String(RETRY_SECONDS),
  "Cache-Control":"no-store"
 }});
}
// operation is performed by an authenticated server handler after CSRF,
// bot/abuse checks; token is a trusted server-created stable submission ID.
// Replays are idempotent, not additional accepted requests.
// This gate must be global (one Durable Object instance) to cover all IPs.
export async function admitWebsiteSubmission(storage,{
 submissionId,projectHash=null,idempotencyHash=null,now=Date.now()
}={}){
 if(!storage||typeof storage.transaction!=="function"||
    !KEY.test(submissionId||"")||!Number.isSafeInteger(now)||now<0||
    (projectHash!==null&&!DIGEST.test(projectHash))||
    (idempotencyHash!==null&&!DIGEST.test(idempotencyHash)))
  throw new TypeError("Verified first-party submission required");
 return storage.transaction(async tx=>{
  // Guard against a clock moving backwards while parallel requests wait
  // for the global Durable Object transaction. Never let an older request
  // timestamp erase quota history from a newer admitted request.
  const highWatermark=await tx.get("admission-high-watermark-ms");
  if(highWatermark!==undefined&&
     (!Number.isSafeInteger(highWatermark)||highWatermark<0))
   throw new Error("Admission clock ledger invalid");
  now=Math.max(now,highWatermark||0);
  await tx.put("admission-high-watermark-ms",now);
  // Deduplication is evaluated BEFORE rate limiting. Five clicks with
  // identical verified project details only use one admission slot.
  const recent=(await tx.get("recent-project-fingerprints"))||[];
  if(!Array.isArray(recent))throw new Error("Duplicate ledger invalid");
  const live=recent.filter(e=>e&&DIGEST.test(e.hash||"")&&
    KEY.test(e.id||"")&&Number.isSafeInteger(e.at)&&
    e.at>now-DUPLICATE_WINDOW_MS&&e.at<=now);
  const keys=(await tx.get("recent-idempotency-keys"))||[];
  if(!Array.isArray(keys))throw new Error("Idempotency ledger invalid");
  const activeKeys=keys.filter(e=>DIGEST.test(e.hash||"")&&
    KEY.test(e.id||"")&&Number.isSafeInteger(e.at)&&
    e.at>now-DUPLICATE_WINDOW_MS&&e.at<=now);
  const keyMatch=idempotencyHash?activeKeys.find(e=>e.hash===idempotencyHash):null;
  if(keyMatch)return Object.freeze({accepted:true,reused:true,duplicate:true,
    submissionId:keyMatch.id,lane:keyMatch.lane,
    acceptedAt:new Date(keyMatch.at).toISOString()});
  const matched=projectHash?live.find(e=>e.hash===projectHash):null;
  if(matched){
   if(idempotencyHash)await tx.put("recent-idempotency-keys",
    [...activeKeys,{hash:idempotencyHash,id:matched.id,at:matched.at,lane:matched.lane}]);
   return Object.freeze({accepted:true,reused:true,
    duplicate:true,submissionId:matched.id,
    lane:matched.lane||"immediate",acceptedAt:new Date(matched.at).toISOString()});
  }
  const entries=(await tx.get("accepted-submissions"))||[];
  if(!Array.isArray(entries))throw new Error("Admission ledger invalid");
  const active=entries.filter(e=>e&&Number.isSafeInteger(e.at)&&
   KEY.test(e.id||"")&&e.at>now-TOTAL_WINDOW_MS&&e.at<=now);
  const immediateCount=active.filter(e=>e.lane==="immediate"&&e.at>now-WINDOW_MS).length;
  const byId=active.find(e=>e.id===submissionId);
  if(byId)return Object.freeze({accepted:true,reused:true,
    duplicate:false,submissionId,lane:byId.lane||"immediate",
    acceptedAt:new Date(byId.at).toISOString()});
  if(active.length>=MAX_IN_TWO_MINUTES)throw new SubmissionRateLimitError();
  const lane=immediateCount>=MAX_IN_WINDOW?"waiting":"immediate";
  await tx.put("accepted-submissions",[...active,{id:submissionId,at:now,lane}]);
  if(projectHash)await tx.put("recent-project-fingerprints",
    [...live,{hash:projectHash,id:submissionId,at:now,lane}]);
  if(idempotencyHash)await tx.put("recent-idempotency-keys",
    [...activeKeys,{hash:idempotencyHash,id:submissionId,at:now,lane}]);
  return Object.freeze({accepted:true,reused:false,duplicate:false,
   submissionId,lane,acceptedAt:new Date(now).toISOString()});
 });
}
// Release the slot ONLY for a verified failed durable persist, using the
// same server-side submission ID and exact accepted timestamp. Never release
// an already persisted order based on a browser assertion.
export async function releaseUnpersistedSubmission(storage,{
 submissionId,acceptedAt,persistenceFailed=false,projectHash=null,idempotencyHash=null
}={}){
 if(!KEY.test(submissionId||"")||!Number.isFinite(Date.parse(acceptedAt))||
    persistenceFailed!==true||
    (projectHash!==null&&!DIGEST.test(projectHash))||
    (idempotencyHash!==null&&!DIGEST.test(idempotencyHash)))
  throw new TypeError("Verified rollback required");
 const at=Date.parse(acceptedAt);
 return storage.transaction(async tx=>{
  const entries=(await tx.get("accepted-submissions"))||[];
  const next=entries.filter(e=>!(e.id===submissionId&&e.at===at));
  if(next.length!==entries.length)await tx.put("accepted-submissions",next);
  if(projectHash){
   const recent=(await tx.get("recent-project-fingerprints"))||[];
   const filtered=recent.filter(e=>!(e.id===submissionId&&
     e.at===at&&e.hash===projectHash));
   if(filtered.length!==recent.length)
    await tx.put("recent-project-fingerprints",filtered);
  }
  if(idempotencyHash){
   const keys=(await tx.get("recent-idempotency-keys"))||[];
   const updated=keys.filter(e=>!(e.id===submissionId&&e.at===at&&
    e.hash===idempotencyHash));
   if(updated.length!==keys.length)
    await tx.put("recent-idempotency-keys",updated);
  }
  return {released:next.length!==entries.length};
 });
}
// Server acceptance timestamp is authoritative. Never sort by browser
// timestamps or IP address. UI must render the server error verbatim.
export function admissionResultForScreen(result){
 if(result?.code==="SUBMISSION_RATE_LIMIT")
  return "Error submitting. Try again in a minute.";
 return null;
}
