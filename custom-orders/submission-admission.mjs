// Private first-party intake admission. Bind ONE Durable Object ID for the
// entire website, NOT one ID per visitor/IP. No public route is installed.
// Serial transaction enforces 50 distinct accepted submissions per rolling 30s.
export const WINDOW_MS=30_000;
export const MAX_IN_WINDOW=50;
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
 submissionId,projectHash=null,now=Date.now()
}={}){
 if(!storage||typeof storage.transaction!=="function"||
    !KEY.test(submissionId||"")||!Number.isSafeInteger(now)||now<0||
    (projectHash!==null&&!DIGEST.test(projectHash)))
  throw new TypeError("Verified first-party submission required");
 return storage.transaction(async tx=>{
  // Deduplication is evaluated BEFORE rate limiting. Five clicks with
  // identical verified project details only use one admission slot.
  const recent=(await tx.get("recent-project-fingerprints"))||[];
  if(!Array.isArray(recent))throw new Error("Duplicate ledger invalid");
  const live=recent.filter(e=>e&&DIGEST.test(e.hash||"")&&
    KEY.test(e.id||"")&&Number.isSafeInteger(e.at)&&
    e.at>now-DUPLICATE_WINDOW_MS&&e.at<=now);
  const matched=projectHash?live.find(e=>e.hash===projectHash):null;
  if(matched)return Object.freeze({accepted:true,reused:true,
    duplicate:true,submissionId:matched.id,
    acceptedAt:new Date(matched.at).toISOString()});
  const entries=(await tx.get("accepted-submissions"))||[];
  if(!Array.isArray(entries))throw new Error("Admission ledger invalid");
  const active=entries.filter(e=>e&&Number.isSafeInteger(e.at)&&
   e.at>now-WINDOW_MS&&e.at<=now);
  const byId=active.find(e=>e.id===submissionId);
  if(byId)return Object.freeze({accepted:true,reused:true,
    duplicate:false,submissionId,
    acceptedAt:new Date(byId.at).toISOString()});
  if(active.length>=MAX_IN_WINDOW)throw new SubmissionRateLimitError();
  await tx.put("accepted-submissions",[...active,{id:submissionId,at:now}]);
  if(projectHash)await tx.put("recent-project-fingerprints",
    [...live,{hash:projectHash,id:submissionId,at:now}]);
  return Object.freeze({accepted:true,reused:false,duplicate:false,
   submissionId,acceptedAt:new Date(now).toISOString()});
 });
}
// Release the slot ONLY for a verified failed durable persist, using the
// same server-side submission ID and exact accepted timestamp. Never release
// an already persisted order based on a browser assertion.
export async function releaseUnpersistedSubmission(storage,{
 submissionId,acceptedAt,persistenceFailed=false,projectHash=null
}={}){
 if(!KEY.test(submissionId||"")||!Number.isFinite(Date.parse(acceptedAt))||
    persistenceFailed!==true||
    (projectHash!==null&&!DIGEST.test(projectHash)))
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
