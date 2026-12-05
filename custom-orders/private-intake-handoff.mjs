// PRIVATE STAGING: idempotent, verified handoff from queued intake to owner review.
// Completing this Queue task does NOT mean the customer project, invoice or
// payment is completed. No customer emails, purchases or PayPal calls occur.
// The source JSON is never passed through Queue messages.
const TASK_ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HEX=/^[a-f0-9]{64}$/;
const hash=async bytes=>Array.from(new Uint8Array(
 await crypto.subtle.digest("SHA-256",bytes)),
 b=>b.toString(16).padStart(2,"0")).join("");

export async function handoffPrivateIntakeTask({taskId,db,env,leaseToken}){
 if(!TASK_ID.test(taskId||"")||typeof leaseToken!=="string"||
    !db?.prepare||!env?.PRIVATE_ORDER_PAYLOADS?.get||
    !env?.PRIVATE_ORDER_PAYLOADS?.put||!env?.PRIVATE_ORDER_PAYLOADS?.head)
  throw new TypeError("Private intake handoff dependencies required");
 const job=await db.prepare(`SELECT state,lease_token,payload_sha256,
    private_payload_key FROM website_order_jobs WHERE task_id=?`)
   .bind(taskId).first();
 if(!job||job.state!=="processing"||job.lease_token!==leaseToken||
    !HEX.test(job.payload_sha256||"")||
    job.private_payload_key!==`intake/${taskId}.json`)
  throw new Error("Private job lease or payload reference invalid");
 const source=await env.PRIVATE_ORDER_PAYLOADS.get(job.private_payload_key);
 if(!source)throw new Error("Private source payload missing");
 const bytes=await source.arrayBuffer();
 if(bytes.byteLength<2||bytes.byteLength>16384||
    await hash(bytes)!==job.payload_sha256)
  throw new Error("Private source payload integrity mismatch");
 let payload;
 try{payload=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));}
 catch{throw new Error("Private source payload corrupt");}
 if(payload?.version!==1||payload.taskId!==taskId||
    !payload.customer||typeof payload.customer.email!=="string"||
    typeof payload.customer.projectDescription!=="string")
  throw new Error("Private source payload schema mismatch");
 // Review manifest contains no customer PII; original stays private in R2.
 // Deterministic key makes retries safe, including after a Worker restart.
 const key=`intake-review/${taskId}.json`;
 const record=JSON.stringify({version:1,taskId,
   sourceKey:job.private_payload_key,sourceSha256:job.payload_sha256,
   status:"pending-owner-review"});
 const recordBytes=new TextEncoder().encode(record);
 const expectedHash=await hash(recordBytes);
 const old=await env.PRIVATE_ORDER_PAYLOADS.head(key);
 if(old){
  if(old.customMetadata?.sha256!==expectedHash||
     old.size!==recordBytes.byteLength)
   throw new Error("Existing intake review manifest conflict");
 }else{
  await env.PRIVATE_ORDER_PAYLOADS.put(key,recordBytes,{
   httpMetadata:{contentType:"application/json"},
   customMetadata:{sha256:expectedHash,kind:"intake-owner-review"}
  });
 }
 const verified=await env.PRIVATE_ORDER_PAYLOADS.head(key);
 if(!verified||verified.size!==recordBytes.byteLength||
    verified.customMetadata?.sha256!==expectedHash)
  throw new Error("Private intake review handoff not verified");
 return {taskId,status:"pending-owner-review",reviewManifestKey:key};
}
