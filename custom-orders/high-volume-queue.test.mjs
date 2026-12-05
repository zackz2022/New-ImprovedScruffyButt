import assert from "node:assert/strict";
import {enqueueOrderTask,consumeOrderBatch,BackpressureError} from "./high-volume-queue.mjs";
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const map=new Map();
function mockDb(){
 return {prepare(sql){
  let args=[];
  const x={bind(...a){args=a;return x;},
   async first(){
    if(sql.includes("SELECT state,attempts"))return map.get(args[0])||null;
    if(sql.includes("SELECT state FROM"))return map.get(args[0])||null;
    throw Error("unexpected query");
   },
   async run(){
    if(sql.includes("SET state='queued'")){
     const row=map.get(args[1]);
     if(row?.state==="pending"){row.state="queued";return {meta:{changes:1}};}
     return {meta:{changes:0}};
    }
    if(sql.includes("SET state='processing'")){
     const row=map.get(args[2]);
     if(!row||!["pending","queued"].includes(row.state))
      return {meta:{changes:0}};
     Object.assign(row,{state:"processing",lease_token:args[0],attempts:row.attempts+1});
     return {meta:{changes:1}};
    }
    if(sql.includes("SET state='completed'")){
     const row=map.get(args[1]);
     if(!row||row.lease_token!==args[2])return {meta:{changes:0}};
     row.state="completed";return {meta:{changes:1}};
    }
    throw Error("unexpected write");
   }};
  return x;
 }};
}
const db=mockDb(),sent=[];
const queue={send:async body=>{sent.push(body)}};
for(let n=1;n<=30;n++)map.set(id(n),{state:"pending",attempts:0});
const submissions=await Promise.all(Array.from({length:30},(_,i)=>
 enqueueOrderTask({db,queue,taskId:id(i+1)})));
assert.equal(submissions.length,30);
assert.equal(sent.length,30);
assert.equal(new Set(sent.map(x=>x.taskId)).size,30);
assert.equal((await enqueueOrderTask({db,queue,taskId:id(1)})).reused,true);
assert.equal(sent.length,30);
const messages=sent.map(body=>({
 body,ack(){this.done="ack"},retry(){this.done="retry"}
}));
await consumeOrderBatch({messages},{ORDERS:db},async()=>{});
assert.equal(messages.every(m=>m.done==="ack"),true);
assert.equal([...map.values()].every(r=>r.state==="completed"),true);
const bad={body:{schema:"bad",taskId:id(500)},ack(){this.done=true}};
await consumeOrderBatch({messages:[bad]},{ORDERS:db},async()=>{throw Error("must not run")});
assert.equal(bad.done,true);
map.set(id(50),{state:"pending",attempts:0});
const failureQueue={send:async()=>{throw Error("capacity")}};
await assert.rejects(enqueueOrderTask({db,queue:failureQueue,taskId:id(50)}),
 error=>error instanceof BackpressureError && error.code==="ORDER_BACKPRESSURE");
assert.equal(map.get(id(50)).state,"pending");
console.log("30 concurrent orders, isolated acknowledgements, duplicate enqueue and queue backpressure passed");
