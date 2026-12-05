// First-party request UI helper for the future verified submit endpoint.
// Caller must use this after actual server response; do NOT preemptively claim
// an order was accepted. Standalone module is safe on static Pages.
export async function showSubmissionResponse(response,element){
 if(!element||typeof element.textContent!=="string")
  throw new TypeError("Submission feedback element required");
 if(response?.status===429){
  let payload=null;
  try{payload=await response.clone().json()}catch{}
  const busy=payload?.code==="SUBMISSION_RATE_LIMIT";
  element.textContent=busy?
   "Error submitting. Try again in a minute.":
   "Submission is temporarily limited. Try again in a minute.";
  element.hidden=false;
  return false;
 }
 if(!response?.ok){
  element.textContent="Request could not be submitted. Please try again.";
  element.hidden=false;
  return false;
 }
 // Only the future secure endpoint may return verified success.
 element.textContent="";
 element.hidden=true;
 return true;
}
