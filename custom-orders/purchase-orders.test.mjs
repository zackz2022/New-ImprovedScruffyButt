import assert from "node:assert/strict";
import {getOrReservePurchaseOrder,verifyPurchaseOrderOwnership} from "./purchase-orders.mjs";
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
const generated=await getOrReservePurchaseOrder(db,"two","2026-12-05T14:00:00Z",{
 candidateNumber:"SBDD-2026-ABCDEF12"
});
assert.notEqual(generated.purchaseOrder,"SBDD-2026-ABCDEF12");
assert.equal(byLead.get("two"),generated.purchaseOrder);
assert.equal(byPo.get(generated.purchaseOrder),"two");
assert.equal(await verifyPurchaseOrderOwnership(db,"two",generated.purchaseOrder),true);
const repeated=await getOrReservePurchaseOrder(db,"two");
assert.equal(repeated.purchaseOrder,generated.purchaseOrder);
assert.equal(byLead.size,2);
assert.equal(byPo.size,2);
const conflictDb={prepare(sql){
 const q={bind(){return q;},async first(){return null;},async run(){throw new Error("database unavailable")}};
 return q;
}};
await assert.rejects(getOrReservePurchaseOrder(conflictDb,"three"),/database unavailable/);
console.log("Unique PO reservation, duplicate collision retry, request ownership, idempotent replay passed");
