import assert from "node:assert/strict";
import {promoteWaitingJobs} from "./waiting-job-promotion.mjs";
const waiting=[
 {task_id:"00000000-0000-4000-8000-000000000052",
  created_at:"2026-12-05T12:00:02.000Z",state:"waiting"},
 {task_id:"00000000-0000-4000-8000-000000000051",
  created_at:"2026-12-05T12:00:01.000Z",state:"waiting"},
 {task_id:"00000000-0000-4000-8000-000000000053",
  created_at:"2026-12-05T12:00:03.000Z",state:"waiting"}
];
const db={prepare(sql){
 assert.match(sql,/state='waiting'/);
 assert.match(sql,/RETURNING task_id,created_at/);
 return {async first(){
  const row=waiting.filter(x=>x.state==="waiting")
   .sort((a,b)=>a.created_at.localeCompare(b.created_at))[0];
  if(!row)return null;
  row.state="pending";return row;
 }};
}};
const first=await promoteWaitingJobs(db,{capacity:2});
assert.deepEqual(first.map(x=>x.taskId),[
 "00000000-0000-4000-8000-000000000051",
 "00000000-0000-4000-8000-000000000052"
]);
assert.equal(waiting.filter(x=>x.state==="waiting").length,1);
const second=await promoteWaitingJobs(db,{capacity:5});
assert.equal(second.length,1);
assert.equal(waiting.filter(x=>x.state==="pending").length,3);
assert.deepEqual(await promoteWaitingJobs(db,{capacity:5}),[]);
await assert.rejects(promoteWaitingJobs(db,{capacity:51}),/Invalid promotion capacity/);
console.log("PASS: overflow jobs promoted oldest-first in bounded atomic batches without loss");
