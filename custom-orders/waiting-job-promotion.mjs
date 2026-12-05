// PRIVATE STAGING: release waiting submissions into the active job pool.
// This promotes bounded work, not browser submissions or PO allocation.
// Calls must come from a trusted scheduler with a bounded active-work limit.
export async function promoteWaitingJobs(db,{
 capacity=5,now=new Date()
}={}){
 if(!db||!Number.isSafeInteger(capacity)||capacity<1||capacity>50||
  !(now instanceof Date)||!Number.isFinite(now.getTime()))
  throw new TypeError("Invalid promotion capacity");
 const promoted=[];
 // Atomic claim per job. Multiple schedulers cannot promote the same row.
 // The 120-second guard in timestamp-priority-scheduler applies after
 // promotion; oldest waiting jobs move first to protect them from starvation.
 for(let i=0;i<capacity;i++){
  const row=await db.prepare(`
   UPDATE website_order_jobs
   SET state='pending'
   WHERE task_id=(
    SELECT task_id FROM website_order_jobs WHERE state='waiting'
    ORDER BY created_at ASC,task_id ASC LIMIT 1
   ) AND state='waiting'
   RETURNING task_id,created_at
  `).first();
  if(!row)break;
  promoted.push(Object.freeze({
   taskId:row.task_id,acceptedAt:row.created_at
  }));
 }
 return promoted;
}
