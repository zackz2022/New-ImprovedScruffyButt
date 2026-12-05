import {REQUEST_CONFIG} from "./request-config.js";
import {showSubmissionResponse} from "./submission-feedback.js";

// Direct first-party form. Disabled until the secure Worker and Turnstile
// bindings are configured in a private test environment.
// A stable key survives request retries within this page, never across
// genuinely new projects. The server remains the authority for duplicates.
const form=document.getElementById("direct-request-form");
const status=document.getElementById("submission-feedback");
const submit=form?.querySelector('button[type="submit"]');
const gate=document.getElementById("request-config-status");
let busy=false;
let retryKey=null;
if(form&&status&&submit){
 const configured=REQUEST_CONFIG.enabled===true&&
  typeof REQUEST_CONFIG.turnstileSiteKey==="string"&&
  /^[a-zA-Z0-9_-]{15,100}$/.test(REQUEST_CONFIG.turnstileSiteKey)&&
  REQUEST_CONFIG.endpoint==="/api/custom-orders";
 submit.disabled=!configured;
 if(configured){
  const captcha=document.getElementById("turnstile-challenge");
  captcha.dataset.sitekey=REQUEST_CONFIG.turnstileSiteKey;
  captcha.dataset.action="custom_order";
  const script=document.createElement("script");
  script.src="https://challenges.cloudflare.com/turnstile/v0/api.js";
  script.async=true;script.defer=true;
  document.head.append(script);
  if(gate)gate.textContent="Secure customer requests are available.";
 } else if(gate){
  gate.textContent="Online submission is being prepared. You can still plan your project or contact us by email.";
 }
 const inputs=["clientName","email","serviceSelection","projectDescription",
  "customizations","requestedDeliveryDate"];
 for(const name of inputs){
  form.elements.namedItem(name)?.addEventListener("input",()=>{retryKey=null;});
 }
 form.addEventListener("submit",async event=>{
  event.preventDefault();
  if(!configured||busy||!form.reportValidity())return;
  const token=form.querySelector('input[name="cf-turnstile-response"]')?.value;
  if(!token){
   status.hidden=false;
   status.textContent="Complete the security verification before submitting.";
   return;
  }
  busy=true;submit.disabled=true;
  status.hidden=false;
  status.textContent="Submitting your request securely...";
  retryKey ||= crypto.randomUUID();
  const payload=Object.fromEntries(inputs.map(name=>
   [name,String(form.elements.namedItem(name)?.value||"").trim()]));
  payload.turnstileToken=token;
  try{
   const res=await fetch(REQUEST_CONFIG.endpoint,{
    method:"POST",credentials:"same-origin",
    headers:{"Content-Type":"application/json",
     "Idempotency-Key":retryKey},
    body:JSON.stringify(payload)
   });
   const detail=await res.clone().json().catch(()=>({}));
   if(res.status===202&&detail?.requestId&&
      ["waiting","processing"].includes(detail.status)){
    status.textContent=detail.duplicate?
     "Your request is already on file. "+(detail.message||""):
     detail.message||"Your request has been saved.";
    status.hidden=false;
    // A successful canonical request now owns this retry key.
    form.reset();retryKey=null;
   } else {
    await showSubmissionResponse(res,status);
    if(res.status===503&&detail?.code==="PERSISTENCE_PENDING")
     status.textContent="Your request is being verified. Please retry without changing the form.";
    if(res.status===202)
     status.textContent="Request saving is in progress. Please do not resubmit a new project.";
   }
  }catch{
   status.hidden=false;
   status.textContent="Connection interrupted. Your details are still here. Please retry when available.";
  }finally{
   busy=false;submit.disabled=!configured;
   // Turnstile tokens are single-use, including failed attempts.
   if(window.turnstile?.reset)window.turnstile.reset();
  }
 });
}
