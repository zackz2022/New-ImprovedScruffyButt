// PREVIEW ONLY. Classification/scheduling only: NO automatic deletion.
// A legal hold or dispute prevents any deletion until a human review.
// "Active for two years" is a review deadline, not a forced project closure.
const DAY=86_400_000;
const VALID=new Set(["incomplete","active","completed","legal-hold"]);
function date(value,label){
 const d=Date.parse(value??"");
 if(!Number.isFinite(d))throw new TypeError("Invalid "+label);
 return d;
}
export const RETENTION_POLICY_V1=Object.freeze({
 incompleteDays:45,
 activeReviewYears:2,
 completedArchive:"indefinite-subject-to-law-and-reviewed-policy",
 destructiveAutomation:false
});
export function evaluateProjectRetention(record,now=new Date()){
 if(!(now instanceof Date)||!Number.isFinite(now.getTime())||
    !record||!VALID.has(record.status))throw new TypeError("Invalid retention input");
 const changed=date(record.lastActivityAt,"last activity");
 const today=now.getTime();
 if(record.status==="legal-hold"||record.legalHold===true)
   return {action:"preserve-legal-hold",eligibleForDeletion:false};
 if(record.status==="completed"){
   const completed=date(record.completedAt,"completed date");
   return {action:"archive-final-master",archiveSince:new Date(completed).toISOString(),
     eligibleForDeletion:false,retention:"indefinite-pending-legal-policy-review"};
 }
 if(record.status==="incomplete"){
   const deadline=changed+45*DAY;
   return {action:today>=deadline?"review-incomplete-for-closure":"keep-incomplete",
     reviewAt:new Date(deadline).toISOString(),eligibleForDeletion:false};
 }
 const deadline=new Date(changed);
 deadline.setUTCFullYear(deadline.getUTCFullYear()+2);
 return {action:today>=deadline.getTime()?"review-inactive-active-project":"keep-active",
   reviewAt:deadline.toISOString(),eligibleForDeletion:false};
}
