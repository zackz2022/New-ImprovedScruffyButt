import assert from "node:assert/strict";
import {evaluateProjectRetention,RETENTION_POLICY_V1} from "./retention-policy.mjs";
const date=new Date("2026-12-05T12:00:00Z");
const base={lastActivityAt:"2026-10-21T12:00:00Z"};
assert.equal(RETENTION_POLICY_V1.incompleteDays,45);
assert.equal(RETENTION_POLICY_V1.destructiveAutomation,false);
const incomplete=evaluateProjectRetention({...base,status:"incomplete"},date);
assert.equal(incomplete.action,"review-incomplete-for-closure");
assert.equal(incomplete.eligibleForDeletion,false);
assert.equal(evaluateProjectRetention({
 status:"incomplete",lastActivityAt:"2026-12-01T12:00:00Z"
},date).action,"keep-incomplete");
const active=evaluateProjectRetention({
 status:"active",lastActivityAt:"2024-12-04T12:00:00Z"
},date);
assert.equal(active.action,"review-inactive-active-project");
assert.equal(active.eligibleForDeletion,false);
const completed=evaluateProjectRetention({
 status:"completed",completedAt:"2026-12-04T12:00:00Z",
 lastActivityAt:"2026-12-04T12:00:00Z"
},date);
assert.equal(completed.action,"archive-final-master");
assert.equal(completed.eligibleForDeletion,false);
assert.equal(evaluateProjectRetention({
 status:"completed",completedAt:"2026-12-04T12:00:00Z",
 lastActivityAt:"2026-12-04T12:00:00Z",legalHold:true
},date).action,"preserve-legal-hold");
assert.throws(()=>evaluateProjectRetention({status:"incomplete",lastActivityAt:"not-date"},date));
console.log("Retention classification produces review/archival only; no automatic deletion");
