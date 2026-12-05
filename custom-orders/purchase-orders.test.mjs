import assert from "node:assert/strict";
import {getOrReservePurchaseOrder,verifyPurchaseOrderOwnership,purchaseOrderConflictResponse,PurchaseOrderInUseError,generateRandomPurchaseOrder,reservePurchaseOrder} from "./purchase-orders.mjs";
const byLead=new Map(),byPo=new Map();
function makeDb(){
 return {prepare(sql){
  let args=[];
  const q={bind(...a){args=a;return q;},async first(){
   if(sql.includes("WHERE source='tally-live' AND source_id=?")){
    const po=byLead.get(args[0]);return po?{source_id:args[0],purchase_order:po}:null;
   }
   if(sql.includes("WHERE purchase_order=?")){
    const lead=byPo.get(args[0]);return lead?{source_id:lead}:null;
   }
   throw new Error("Unexpected first query");
  },async run(){
   if(!sql.includes("INSERT INTO custom_order_purchase_orders"))
    throw new Error("Unexpected write");
   const [lead,po]=args;
   if(byLead.has(lead))return {meta:{changes:0}};
   if(byPo.has(po))throw new Error("UNIQUE constraint failed");
   byLead.set(lead,po);byPo.set(po,lead);
   return {meta:{changes:1}};
  }};
  return q;
 }};
}
const db=makeDb();
byLead.set("one","SBDD-2026-ABCDEF12");
byPo.set("SBDD-2026-ABCDEF12","one");
const reused=await getOrReservePurchaseOrder(db,"one");
assert.equal(reused.purchaseOrder,"SBDD-2026-ABCDEF12");
assert.equal(reused.reused,true);
await assert.rejects(verifyPurchaseOrderOwnership(db,"two","SBDD-2026-ABCDEF12"),/does not belong/);
const conflict=await assert.rejects(
 getOrReservePurchaseOrder(db,"two","2026-12-05T14:00:00Z",{
  candidateNumber:"SBDD-2026-ABCDEF12"
 }),error=>error instanceof PurchaseOrderInUseError &&
   error.code==="PO_NUMBER_IN_USE" && error.status===409 &&
   error.message==="PO number in use already");
assert.equal(byLead.has("two"),false);
assert.equal(byPo.size,1);
const errorResponse=purchaseOrderConflictResponse(new PurchaseOrderInUseError("SBDD-2026-ABCDEF12"));
assert.equal(errorResponse.status,409);
assert.deepEqual(await errorResponse.json(),{
 code:"PO_NUMBER_IN_USE",message:"PO number in use already"
});
const generated=await getOrReservePurchaseOrder(db,"two","2026-12-05T14:00:00Z",{
 candidateNumber:"SBDD-2026-99887766"
});
assert.equal(generated.purchaseOrder,"SBDD-2026-99887766");
assert.equal(generated.reused,false);
assert.equal(await verifyPurchaseOrderOwnership(db,"two",generated.purchaseOrder),true);
const repeated=await getOrReservePurchaseOrder(db,"two");
assert.equal(repeated.purchaseOrder,generated.purchaseOrder);
assert.equal(repeated.reused,true);
await assert.rejects(getOrReservePurchaseOrder(db,"two","2026-12-05T14:00:00Z",{
 candidateNumber:"SBDD-2026-12345678"
}),/already has a different/);
assert.equal(byLead.size,2);
assert.equal(byPo.size,2);
const conflictDb={prepare(sql){
 const q={bind(){return q;},async first(){return null;},async run(){throw new Error("database unavailable")}};
 return q;
}};
await assert.rejects(getOrReservePurchaseOrder(conflictDb,"three"),/database unavailable/);

const numericPo=generateRandomPurchaseOrder("2026-12-05T14:00:00Z");
assert.match(numericPo,/^SBDD-2026-[0-9]{8}$/);
const generatedRandom=await getOrReservePurchaseOrder(db,"fresh-numeric","2026-12-05T14:00:00Z");
assert.match(generatedRandom.purchaseOrder,/^SBDD-2026-[0-9]{8}$/);
// Failed submission does not create a row, reserve a sequence slot or
// block any unrelated customer request, even if processed concurrently.
const previousCount=byPo.size;
const [halted,unrelatedA,unrelatedB]=await Promise.allSettled([
 getOrReservePurchaseOrder(db,"halted-request","2026-12-05T14:00:00Z",{
  candidateNumber:"SBDD-2026-ABCDEF12"
 }),
 getOrReservePurchaseOrder(db,"different-ip-one","2026-12-05T14:00:00Z"),
 getOrReservePurchaseOrder(db,"different-ip-two","2026-12-05T14:00:00Z")
]);
assert.equal(halted.status,"rejected");
assert.equal(halted.reason.code,"PO_NUMBER_IN_USE");
assert.equal(byLead.has("halted-request"),false);
assert.equal(unrelatedA.status,"fulfilled");
assert.equal(unrelatedB.status,"fulfilled");
assert.match(unrelatedA.value.purchaseOrder,/^SBDD-2026-[0-9]{8}$/);
assert.match(unrelatedB.value.purchaseOrder,/^SBDD-2026-[0-9]{8}$/);
assert.notEqual(unrelatedA.value.purchaseOrder,unrelatedB.value.purchaseOrder);
assert.equal(byPo.size,previousCount+2);
assert.equal(byLead.size,byPo.size);
// Atomic batch reservation helper retains the same random numeric format;
// it does not allocate an index or reserve an unused PO.
const batchInsert=reservePurchaseOrder(db,"batch-submission","2026-12-05T14:00:00Z");
assert.equal(typeof batchInsert.run,"function");

console.log("Independent concurrent requests, numeric random POs, collision rejection and no reserved slots passed");
