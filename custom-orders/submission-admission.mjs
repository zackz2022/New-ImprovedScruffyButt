// Private first-party intake admission. Bind ONE Durable Object ID for the
// entire website, NOT one ID per visitor/IP. No public route is installed.
// Serial transaction enforces 50 distinct accepted submissions per rolling 30s.
export const WINDOW_MS=30_000;
export const MAX_IN_WINDOW=50;
export const RETRY_SECONDS=60;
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
export async function admitWebsiteSubmission(storage,{submissionId,now=Date.now()}={}){
 if(!storage||typeof storage.transaction!=="function"||
    !KEY.test(submissionId||"")||!Number.isSafeInteger(now)||now<0)
  throw new TypeError("Verified first-party submission required");
 return storage.transaction(async tx=>{
  const entries=(await tx.get("accepted-submissions"))||[];
  if(!Array.isArray(entries))throw new Error("Admission ledger invalid");
  const active=entries.filter(e=>e&&Number.isSafeInteger(e.at)&&
   e.at>now-WINDOW_MS&&e.at<=now);
  if(active.some(e=>e.id===submissionId))
   return Object.freeze({accepted:true,reused:true,acceptedAt:
    new Date(active.find(e=>e.id===submissionId).at).toISOString()});
  if(active.length>=MAX_IN_WINDOW)throw new SubmissionRateLimitError();
  const next=[...active,{id:submissionId,at:now}];
  await tx.put("accepted-submissions",next);
  return Object.freeze({accepted:true,reused:false,
   acceptedAt:new Date(now).toISOString()});
 });
}
// Release the slot ONLY for a verified failed durable persist, using the
// same server-side submission ID and exact accepted timestamp. Never release
// an already persisted order based on a browser assertion.
export async function releaseUnpersistedSubmission(storage,{
 submissionId,acceptedAt,persistenceFailed=false
}={}){
 if(!KEY.test(submissionId||"")||!Number.isFinite(Date.parse(acceptedAt))||
    persistenceFailed!==true)throw new TypeError("Verified rollback required");
 const at=Date.parse(acceptedAt);
 return storage.transaction(async tx=>{
  const entries=(await tx.get("accepted-submissions"))||[];
  const next=entries.filter(e=>!(e.id===submissionId&&e.at===at));
  if(next.length!==entries.length)await tx.put("accepted-submissions",next);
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
