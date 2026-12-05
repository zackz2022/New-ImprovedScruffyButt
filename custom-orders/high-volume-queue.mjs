// PRIVATE STAGING - durable bounded queue boundary for direct website orders.
// NO public HTTP route, client-chosen source ID, payment, or email execution.
// The authenticated first-party ingress must persist a validated private payload
// before scheduling its opaque identifier. Queue messages contain no customer data.
const ID=/^[a-f0-9-]{36}$/i;
const STATES=new Set(["waiting","pending","queued","processing","completed","failed"]);
export class BackpressureError extends Error {
 constructor(message="Order intake is temporarily at capacity"){
  super(message);this.name="BackpressureError";this.code="ORDER_BACKPRESSURE";this.status=503;
 }
}
function validId(id){if(!ID.test(id||""))throw new TypeError("Invalid order task ID");}
export async function enqueueOrderTask({db,queue,taskId,now=new Date().toISOString()}){
 validId(taskId);
 if(!db||!queue||typeof queue.send!=="function"||
    !Number.isFinite(Date.parse(now)))throw new TypeError("Invalid durable queue dependencies");
 // The ingress owns task creation and authoritative payload persistence.
 // This check ensures we never queue a browser-supplied unpersisted job.
 const row=await db.prepare(`SELECT state FROM website_order_jobs
  WHERE task_id=?`).bind(taskId).first();
 if(!row||!STATES.has(row.state))throw new Error("Task not durably registered");
 if(row.state==="completed"||row.state==="processing"||row.state==="queued"||row.state==="waiting")
  return {taskId,status:row.state,reused:true};
 if(row.state==="failed")throw new Error("Failed job requires owner review");
 // Message send precedes setting queued. A process crash after send can
 // produce duplicates; downstream idempotency safely deduplicates them.
 try{await queue.send({schema:"sbdd-order-job-v1",taskId});}
 catch{throw new BackpressureError("Order queue unavailable; retry same task ID");}
 await db.prepare(`UPDATE website_order_jobs
  SET state='queued',queued_at=? WHERE task_id=? AND state='pending'`)
   .bind(now,taskId).run();
 return {taskId,status:"queued",reused:false};
}
// Run only from a trusted, separately deployed queue consumer. The handler
// validates the stored, server-approved job and must be idempotent for taskId.
// All other customers are independent: no global lock or single-IP queue.
export async function consumeOrderBatch(batch,env,processPrivateTask){
 if(!env?.ORDERS||!batch||!Array.isArray(batch.messages)||
    typeof processPrivateTask!=="function")throw new TypeError("Private consumer required");
 // Bounded batch processing. Cloudflare consumer max_concurrency is capped
 // separately to protect DB, PDF rendering, Resend and PayPal.
 for(const message of batch.messages){
  const taskId=message?.body?.taskId;
  if(message?.body?.schema!=="sbdd-order-job-v1"||!ID.test(taskId||"")){
   message.ack(); // invalid message never reaches external side effects
   continue;
  }
  const db=env.ORDERS;
  try{
   const row=await db.prepare(`SELECT state,attempts FROM website_order_jobs
     WHERE task_id=?`).bind(taskId).first();
   if(!row){message.retry();continue;}
   if(row.state==="completed"||row.state==="failed"){
    message.ack();continue;
   }
   if(row.state==="waiting"){message.retry({delaySeconds:30});continue;}
   const token=crypto.randomUUID();
   // Lease expires to allow retry after a terminated consumer. Completing
   // work still needs provider idempotency keys at every side-effect boundary.
   const until=new Date(Date.now()+120000).toISOString();
   const claim=await db.prepare(`UPDATE website_order_jobs
      SET state='processing',lease_token=?,lease_until=?,
       attempts=attempts+1
      WHERE task_id=? AND (state IN ('pending','queued')
       OR (state='processing' AND lease_until<?))`)
      .bind(token,until,taskId,new Date().toISOString()).run();
   if(claim?.meta?.changes!==1){message.retry({delaySeconds:10});continue;}
   // Never pass a PDF, price, customer-supplied order status, or credit card
   // details through the Queue message. Load them securely by task ID.
   await processPrivateTask({taskId,db,env,leaseToken:token});
   const complete=await db.prepare(`UPDATE website_order_jobs
      SET state='completed',completed_at=?,lease_token=NULL,lease_until=NULL
      WHERE task_id=? AND state='processing' AND lease_token=?`)
      .bind(new Date().toISOString(),taskId,token).run();
   if(complete?.meta?.changes!==1)throw new Error("Order lease expired before completion");
   message.ack();
  }catch{
   // Do not acknowledge transient failures: Cloudflare retries with backoff,
   // then moves to configured DLQ for owner review.
   message.retry({delaySeconds:30});
  }
 }
}
