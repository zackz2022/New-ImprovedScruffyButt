// Browser-side convenience only: server-side HMAC deduplication is authoritative.
// Use this on the FUTURE secure website form after endpoint validation is live.
export function bindSingleFlightSubmission(form,sendRequest,{statusElement}={}){
 if(!form||typeof form.addEventListener!=="function"||
    typeof sendRequest!=="function")throw new TypeError("Form and sender required");
 let pending=false;
 const onSubmit=async event=>{
  event.preventDefault();
  if(pending)return;
  pending=true;
  const submitButtons=[...form.querySelectorAll('button[type="submit"],input[type="submit"]')];
  for(const btn of submitButtons)btn.disabled=true;
  if(statusElement){statusElement.hidden=false;statusElement.textContent="Submitting your request...";}
  try{
   // The sender must reuse the SAME idempotency token for any network retry.
   // Do not reset it after a timeout unless server-confirmed not persisted.
   await sendRequest(form);
  }finally{
   pending=false;
   for(const btn of submitButtons)btn.disabled=false;
  }
 };
 form.addEventListener("submit",onSubmit);
 return ()=>form.removeEventListener("submit",onSubmit);
}
