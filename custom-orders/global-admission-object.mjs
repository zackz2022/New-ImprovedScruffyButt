// Private global website admission Durable Object. Bind one named instance
// across ALL first-party requests. It never stores customer PII or raw IP.
import {admitWebsiteSubmission,submissionRateLimitResponse}
 from "./submission-admission.mjs";
const HEX=/^[a-f0-9]{64}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const headers={"Content-Type":"application/json","Cache-Control":"no-store"};
export class ScruffyAdmission {
 constructor(ctx,env){this.ctx=ctx;this.env=env;}
 async fetch(request){
  if(request.method!=="POST"||
     new URL(request.url).pathname!=="/admit")
   return new Response(null,{status:404});
  if(!this.env.INTAKE_INTERNAL_SECRET||
    request.headers.get("X-Internal-Authorization")!==
      this.env.INTAKE_INTERNAL_SECRET)
   return new Response(null,{status:403});
  let body;
  try{body=await request.json();}catch{
   return new Response(null,{status:400});
  }
  if(!UUID.test(body?.submissionId||"")||
     !HEX.test(body?.projectHash||"")||
     !HEX.test(body?.idempotencyHash||""))
   return new Response(null,{status:422});
  try{
   const result=await admitWebsiteSubmission(this.ctx.storage,{
    submissionId:body.submissionId,
    projectHash:body.projectHash,
    idempotencyHash:body.idempotencyHash
   });
   return new Response(JSON.stringify(result),{status:200,headers});
  }catch(error){
   if(error?.code==="SUBMISSION_RATE_LIMIT")
    return submissionRateLimitResponse(error);
   return new Response(JSON.stringify({code:"ADMISSION_UNAVAILABLE"}),
    {status:503,headers});
  }
 }
}
