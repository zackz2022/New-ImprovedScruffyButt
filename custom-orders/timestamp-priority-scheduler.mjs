// Private D1 scheduler: timestamp priority, with anti-starvation.
// Claimed in ONE atomic SQL UPDATE..RETURNING so concurrent consumers
// cannot take the same eligible job. No external HTTP or payment calls here.
// Incoming Cloudflare Queue messages are wake signals only; do not rely
// on the FIFO message order to satisfy newest-first priority.
const ID=/^[a-f0-9-]{36}$/i;
export const OLDEST_JOB_GUARD_SECONDS=120;
export async function claimTimestampPriorityJob(db,{
 now=new Date(),leaseToken=crypto.randomUUID(),leaseMs=120000
}={}){
 if(!db||!(now instanceof Date)||!Number.isFinite(now.getTime())||
    !ID.test(leaseToken)||!Number.isSafeInteger(leaseMs)||
    leaseMs<1000||leaseMs>300000)
  throw new TypeError("Invalid timestamp priority claim");
 const current=now.toISOString();
 const agedCutoff=new Date(now.getTime()-OLDEST_JOB_GUARD_SECONDS*1000).toISOString();
 const leaseUntil=new Date(now.getTime()+leaseMs).toISOString();
 // An accepted task's created_at is server-issued and immutable.
 // Priority: >120s waiting jobs oldest first, otherwise newest first.
 // Preexisting processing leases are not stolen; a separate recovery
 // process must confirm safe replay of expired jobs.
 const row=await db.prepare(`
 UPDATE website_order_jobs SET state='processing',
  lease_token=?,lease_until=?,attempts=attempts+1
 WHERE task_id=(
   SELECT task_id FROM website_order_jobs
   WHERE state IN ('pending','queued')
   ORDER BY
     CASE WHEN created_at<=? THEN 0 ELSE 1 END ASC,
     CASE WHEN created_at<=? THEN created_at END ASC,
     CASE WHEN created_at>? THEN created_at END DESC,
     task_id ASC
   LIMIT 1
 )
 AND state IN ('pending','queued')
 RETURNING task_id,created_at,state,attempts,lease_token,lease_until
 `).bind(leaseToken,leaseUntil,agedCutoff,agedCutoff,agedCutoff).first();
 return row?Object.freeze({
  taskId:row.task_id,acceptedAt:row.created_at,leaseToken,
  leaseUntil:row.lease_until,attempts:row.attempts
 }):null;
}
