import assert from "node:assert/strict";
import {startConnectionAudit,recordConnectionAudit,recordConnectionAuditSafely}
 from "./request-connection-audit.mjs";
const entries=[];
const db={prepare(sql){
 assert.match(sql,/INSERT INTO custom_order_request_connections/);
 return {bind(...fields){return {run:async()=>{entries.push(fields);return {meta:{changes:1}};}};}};
}};
const make=(ip)=>new Request("https://example.test/tally/live",{
 method:"POST",headers:{"CF-Connecting-IP":ip}
});
const at=1796500000125;
const one=startConnectionAudit(make("198.51.100.10"),{source:"tally-live",at});
const two=startConnectionAudit(make("203.0.113.15"),{source:"tally-live",at:at+90});
assert.notEqual(one.id,two.id);
assert.equal(one.secondBucket,two.secondBucket);
assert.equal(one.connectionIp,"198.51.100.10");
assert.equal(two.connectionIp,"203.0.113.15");
assert.equal(one.ipRole,"webhook-provider");
const [a,b]=await Promise.all([
 recordConnectionAudit(db,one,{sourceId:"submission-one",
  resultCode:"ACCEPTED",endedAt:at+200}),
 recordConnectionAudit(db,two,{sourceId:"submission-two",
  resultCode:"PO_ASSIGNMENT_UNCONFIRMED",endedAt:at+390})
]);
assert.equal(a.durationMs,200);
assert.equal(b.durationMs,300);
assert.equal(entries.length,2);
assert.notEqual(entries[0][0],entries[1][0]);
assert.equal(entries[0][6],"198.51.100.10");
assert.equal(entries[1][6],"203.0.113.15");
const spoofed=startConnectionAudit(new Request("https://example.test/tally/live",{
 headers:{"X-Forwarded-For":"10.0.0.1"}
}),{at});
assert.equal(spoofed.connectionIp,null);
assert.equal(spoofed.ipRole,"website-visitor");
const direct=startConnectionAudit(make("2001:db8::5"),
 {source:"website-direct",at});
assert.equal(direct.ipRole,"website-visitor");
assert.equal(direct.connectionIp,"2001:db8::5");
assert.equal(await recordConnectionAuditSafely(null,one,{
 sourceId:"submission-one",resultCode:"ACCEPTED"
}),null);
console.log("Concurrent per-request audit, 1s buckets, trusted IP and fail-isolation passed");
