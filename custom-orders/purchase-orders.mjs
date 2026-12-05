export function reservePurchaseOrder(db, leadId, createdAt = new Date().toISOString()) {
  const number = `SBDD-${new Date(createdAt).getUTCFullYear()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  return db.prepare(`
    INSERT INTO custom_order_purchase_orders (source, source_id, purchase_order, created_at)
    VALUES ('tally-live', ?, ?, ?) ON CONFLICT(source, source_id) DO NOTHING
  `).bind(leadId, number, createdAt);
}

// Checked reservation for non-batch callers. The UNIQUE purchase_order
// database constraint is the final authority across concurrent requests.
// The legacy reservePurchaseOrder() statement remains for atomic intake batches:
// on a rare number collision that transaction fails safely (no duplicate PO).
const PO=/^SBDD-\d{4}-[A-Z0-9]{8}$/;
const SOURCE=/^[A-Za-z0-9_-]{1,100}$/;
const PO_QUERY=`SELECT source_id,purchase_order FROM custom_order_purchase_orders
 WHERE source='tally-live' AND source_id=?`;
export async function verifyPurchaseOrderOwnership(db,leadId,purchaseOrder){
 if(!db||!SOURCE.test(leadId||"")||!PO.test(purchaseOrder||""))
  throw new TypeError("Invalid purchase order lookup");
 const row=await db.prepare(PO_QUERY).bind(leadId).first();
 if(!row||row.purchase_order!==purchaseOrder)
  throw new Error("Purchase order does not belong to this customer request");
 const cross=await db.prepare(`SELECT source_id FROM custom_order_purchase_orders
 WHERE purchase_order=? AND source='tally-live'`).bind(purchaseOrder).first();
 if(!cross||cross.source_id!==leadId)
  throw new Error("Duplicate purchase order registry requires owner review");
 return true;
}
export async function getOrReservePurchaseOrder(db,leadId,createdAt=new Date().toISOString(),{
 candidateNumber=null,maxAttempts=6
}={}){
 if(!db||!SOURCE.test(leadId||"")||
    !Number.isFinite(Date.parse(createdAt))||
    !Number.isSafeInteger(maxAttempts)||maxAttempts<1||maxAttempts>12||
    (candidateNumber!==null&&!PO.test(candidateNumber)))
   throw new TypeError("Invalid purchase order reservation request");
 let existing=await db.prepare(PO_QUERY).bind(leadId).first();
 if(existing){
  await verifyPurchaseOrderOwnership(db,leadId,existing.purchase_order);
  return Object.freeze({purchaseOrder:existing.purchase_order,reused:true});
 }
 for(let i=0;i<maxAttempts;i++){
  const number=(i===0&&candidateNumber)||`SBDD-${new Date(createdAt).getUTCFullYear()}-${crypto.randomUUID().slice(0,8).toUpperCase()}`;
  try{
   await db.prepare(`INSERT INTO custom_order_purchase_orders
    (source,source_id,purchase_order,created_at)
    VALUES ('tally-live',?,?,?) ON CONFLICT(source,source_id) DO NOTHING`)
    .bind(leadId,number,createdAt).run();
  }catch(error){
   // Do not assume every DB failure is a collision. Only retry when an
   // independently read registry row shows the candidate is already assigned.
   const collision=await db.prepare(`SELECT source_id FROM custom_order_purchase_orders
    WHERE purchase_order=?`).bind(number).first();
   if(!collision||collision.source_id===leadId)throw error;
   continue;
  }
  existing=await db.prepare(PO_QUERY).bind(leadId).first();
  if(existing){
   await verifyPurchaseOrderOwnership(db,leadId,existing.purchase_order);
   return Object.freeze({purchaseOrder:existing.purchase_order,
    reused:existing.purchase_order!==number});
  }
 }
 throw new Error("Unable to reserve a unique purchase order; review required");
}
