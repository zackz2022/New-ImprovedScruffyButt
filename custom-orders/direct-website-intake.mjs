// FIRST-PARTY PRIVATE PREVIEW: no public route registered by this file.
// Caller must supply a Cloudflare Worker request with same-origin protection,
// verified Turnstile, a global Durable Object stub, D1, private R2 and Queue.
// No client-provided PO, price, paid status, signature or IP enters the ledger.
import {projectFingerprint} from "./project-duplicate-fingerprint.mjs";
import {enqueueOrderTask} from "./high-volume-queue.mjs";
import {recordConnectionAuditSafely,startConnectionAudit}
 from "./request-connection-audit.mjs";

const MAX_BYTES=16_384;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const REPLY_HEADERS={"Content-Type":"application/json; charset=utf-8",
 "Cache-Control":"no-store","X-Content-Type-Options":"nosniff",
 "X-Robots-Tag":"noindex, nofollow"};
const respond=(body,status=200,extra={})=>new Response(JSON.stringify(body),
 {status,headers:{...REPLY_HEADERS,...extra}});
const validText=(v,min,max)=>typeof v==="string"&&
 v.trim().length>=min&&v.trim().length<=max;
const sha=async text=>Array.from(new Uint8Array(
 await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text))),
 b=>b.toString(16).padStart(2,"0")).join("");

async function verifyTurnstile(env,request,token){
 if(!validText(token,10,2048)||!env.TURNSTILE_SECRET)return false;
 const form=new URLSearchParams({secret:env.TURNSTILE_SECRET,response:token});
 const ip=request.headers.get("CF-Connecting-IP");
 if(ip)form.set("remoteip",ip);
 const res=await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify",{
  method:"POST",body:form,signal:AbortSignal.timeout(6000)
 });
 if(!res.ok)return false;
 const body=await res.json();
 const allowedHosts=new Set(String(env.TURNSTILE_HOSTNAMES||"")
  .split(",").map(host=>host.trim().toLowerCase()).filter(Boolean));
 return body.success===true&&body.action==="custom_order"&&
  allowedHosts.size>0&&typeof body.hostname==="string"&&
  allowedHosts.has(body.hostname.toLowerCase())&&
  body.hostname.toLowerCase()===new URL(request.url).hostname.toLowerCase();
}
function validate(input){
 if(!input||typeof input!=="object"||Array.isArray(input)||
    !validText(input.clientName,2,150)||
    !validText(input.email,3,254)||
    !validText(input.projectDescription,4,4000)||
    !validText(input.serviceSelection,2,250)||
    (input.customizations!==undefined&&!validText(input.customizations,0,1500))||
    (input.requestedDeliveryDate!==undefined&&
     !validText(input.requestedDeliveryDate,0,30)))
  throw new TypeError("Valid customer name, email, service and project are required");
 return {
  clientName:input.clientName.trim(),email:input.email.trim(),
  projectDescription:input.projectDescription.trim(),
  serviceSelection:input.serviceSelection.trim(),
  customizations:(input.customizations||"").trim(),
  requestedDeliveryDate:(input.requestedDeliveryDate||"").trim()
 };
}
async function durableAdmission(stub,env,data){
 const res=await stub.fetch("https://internal.sbdd.invalid/admit",{
  method:"POST",
  headers:{"Content-Type":"application/json",
   "X-Internal-Authorization":env.INTAKE_INTERNAL_SECRET},
  body:JSON.stringify(data)
 });
 if(res.status===429)return {limited:true};
 if(!res.ok)throw new Error("Admission service unavailable");
 return {admission:await res.json()};
}
function stateReply(job,duplicate=false){
 if(!job)return respond({code:"PERSISTENCE_PENDING",
  message:"Request verification is pending. Retry with the same request ID."},503,
  {"Retry-After":"10"});
 return respond({
  requestId:job.task_id,acceptedAt:job.created_at,
  status:job.state==="waiting"?"waiting":job.state==="completed"?"completed":"processing",
  duplicate:!!duplicate,
  message:job.state==="waiting"?
   "Request saved in the waiting area. Processing will begin when capacity is available.":
   "Your request has been received and is being processed."
 },202);
}
export async function handleDirectSubmission(request,env){
 if(request.method!=="POST")
  return respond({code:"METHOD_NOT_ALLOWED"},405,{"Allow":"POST"});
 const url=new URL(request.url);
 if(request.headers.get("Origin")!==url.origin)
  return respond({code:"INVALID_ORIGIN"},403);
 if(request.headers.get("Content-Type")?.split(";")[0].trim()!=="application/json")
  return respond({code:"UNSUPPORTED_MEDIA_TYPE"},415);
 if(Number(request.headers.get("Content-Length"))>MAX_BYTES)
  return respond({code:"REQUEST_TOO_LARGE"},413);
 if(env.DIRECT_INTAKE_ENABLED!=="true"||!env.ORDERS||
    !env.PRIVATE_ORDER_PAYLOADS||!env.ORDER_QUEUE||
    !env.INTAKE_ADMISSION||!env.DEDUP_HMAC_SECRET||
    !env.INTAKE_INTERNAL_SECRET||!env.TURNSTILE_SECRET)
  return respond({code:"SUBMISSIONS_UNAVAILABLE",
   message:"Online submissions are temporarily unavailable."},503);
 let input;
 try{
  const raw=await request.arrayBuffer();
  if(raw.byteLength>MAX_BYTES)return respond({code:"REQUEST_TOO_LARGE"},413);
  input=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw));
 }catch{return respond({code:"INVALID_JSON"},400);}
 if(!UUID.test(request.headers.get("Idempotency-Key")||""))
  return respond({code:"IDEMPOTENCY_KEY_REQUIRED"},400);
 const clientKey=request.headers.get("Idempotency-Key");
 let customer;
 try{customer=validate(input);}catch{
  return respond({code:"INVALID_REQUEST_FIELDS"},422);
 }
 if(!await verifyTurnstile(env,request,input.turnstileToken).catch(()=>false))
  return respond({code:"VERIFICATION_FAILED"},403);
 const audit=startConnectionAudit(request,{source:"website-direct"});
 // Only a server-created ID is allowed as the canonical order task.
 const candidate=crypto.randomUUID();
 const projectHash=await projectFingerprint(customer,env.DEDUP_HMAC_SECRET);
 const idempotencyHash=await sha("sbdd-intake-v1:"+clientKey+":"+
  env.DEDUP_HMAC_SECRET);
 const stub=env.INTAKE_ADMISSION.get(
  env.INTAKE_ADMISSION.idFromName("scruffy-global-submission-admission"));
 let admission;
 try{
  const result=await durableAdmission(stub,env,{
   submissionId:candidate,projectHash,idempotencyHash
  });
  if(result.limited)return respond({code:"SUBMISSION_RATE_LIMIT",
   message:"Error submitting. Try again in a minute.",retryAfterSeconds:60},
   429,{"Retry-After":"60"});
  admission=result.admission;
 }catch{return respond({code:"ADMISSION_UNAVAILABLE"},503);}
 if(!UUID.test(admission?.submissionId||"")||
    !["waiting","immediate"].includes(admission?.lane))
  return respond({code:"ADMISSION_INVALID"},503);
 const taskId=admission.submissionId;
 // Durable DO admission deduplicates by project fingerprint. The D1 ledger
 // confirms previously persisted submissions; never add a second job.
 let existing;
 try{
  existing=await env.ORDERS.prepare(
   "SELECT task_id,state,created_at FROM website_order_jobs WHERE task_id=?"
  ).bind(taskId).first();
 }catch{
  // A failed D1 lookup is not proof that no job exists. Never overwrite
  // its private R2 payload or create another PO during an outage.
  return respond({code:"ORDER_LOOKUP_UNAVAILABLE"},503,{"Retry-After":"10"});
 }
 if(existing){
  if(existing.state==="pending"){
   await enqueueOrderTask({db:env.ORDERS,queue:env.ORDER_QUEUE,taskId})
    .catch(()=>{});
  }
  return stateReply(existing,true);
 }
 if(admission.reused)
  return respond({code:"PERSISTENCE_PENDING",
    message:"This request is being saved. Retry using the same submission."},
    503,{"Retry-After":"10"});
 const payload=JSON.stringify({version:1,taskId,
  acceptedAt:admission.acceptedAt,customer});
 const payloadKey="intake/"+taskId+".json";
 const payloadHash=await sha(payload);
 // Private R2 first, then durable D1 job. A failed R2 write never yields 202.
 try{
  await env.PRIVATE_ORDER_PAYLOADS.put(payloadKey,payload,{
   httpMetadata:{contentType:"application/json"},
   customMetadata:{version:"1"}
  });
 }catch{return respond({code:"PRIVATE_STORAGE_UNAVAILABLE"},503);}
 try{
  await env.ORDERS.prepare(`INSERT INTO website_order_jobs
   (task_id,idempotency_hash,state,admission_lane,created_at,
    payload_sha256,private_payload_key)
   VALUES (?,?,?,?,?,?,?)
   ON CONFLICT(task_id) DO NOTHING`).bind(
    taskId,idempotencyHash,
    admission.lane==="waiting"?"waiting":"pending",
    admission.lane,admission.acceptedAt,payloadHash,payloadKey
   ).run();
 }catch{
  // Do not release reservation on ambiguous DB writes. Retrying must
  // reconcile D1 by server-issued task ID before new submission.
  return respond({code:"RECORD_UNCONFIRMED",
    message:"Request save needs verification. Please retry the same request."},
    503,{"Retry-After":"10"});
 }
 let saved;
 try{
  saved=await env.ORDERS.prepare(
   "SELECT task_id,state,created_at FROM website_order_jobs WHERE task_id=?"
  ).bind(taskId).first();
 }catch{return respond({code:"RECORD_UNCONFIRMED"},503,{"Retry-After":"10"});}
 if(!saved)return respond({code:"RECORD_UNCONFIRMED"},503);
 await recordConnectionAuditSafely(env.ORDERS,audit,{
  sourceId:taskId,resultCode:"ACCEPTED"
 });
 if(saved.state==="pending"){
  try{await enqueueOrderTask({
   db:env.ORDERS,queue:env.ORDER_QUEUE,taskId
  });}
  catch{return respond({code:"QUEUE_UNAVAILABLE",status:"waiting",
    message:"Request safely saved. Processing is temporarily delayed.",
    requestId:taskId,acceptedAt:saved.created_at},202);}
 }
 return stateReply(saved,false);
}
