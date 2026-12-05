import assert from "node:assert/strict";
import {getOrReservePurchaseOrder,verifyPurchaseOrderOwnership,purchaseOrderConflictResponse,PurchaseOrderInUseError} from "./purchase-orders.mjs";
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
console.log("Unique PO reservation, duplicate collision rejection, request ownership, idempotent replay passed");
