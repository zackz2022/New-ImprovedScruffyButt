// Dedicated first-party Cloudflare Worker for website order intake.
// Route this Worker only to the protected same-origin /api/custom-orders path.
// Deploy in an ISOLATED test environment first; it fails closed by default.
import {handleDirectSubmission} from "./direct-website-intake.mjs";
export {ScruffyAdmission} from "./global-admission-object.mjs";
const SECURITY={
 "Cache-Control":"no-store",
 "X-Content-Type-Options":"nosniff",
 "Referrer-Policy":"no-referrer",
 "X-Robots-Tag":"noindex, nofollow"
};
export default {
 async fetch(request,env){
  const url=new URL(request.url);
  if(url.pathname!=="/api/custom-orders")
   return new Response("Not found",{status:404,headers:SECURITY});
  if(request.method==="OPTIONS")
   return new Response(null,{status:405,
    headers:{...SECURITY,Allow:"POST"}});
  try{
   const result=await handleDirectSubmission(request,env);
   const headers=new Headers(result.headers);
   for(const [name,value] of Object.entries(SECURITY))headers.set(name,value);
   return new Response(result.body,{status:result.status,headers});
  }catch{
   return new Response(JSON.stringify({code:"SUBMISSION_UNAVAILABLE",
     message:"Submission service is temporarily unavailable."}),{
    status:503,headers:{...SECURITY,"Content-Type":"application/json"}});
  }
 }
};
