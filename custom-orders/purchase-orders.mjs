// One PO per request, independent of IP address and other requests.
// No sequence/counter is maintained: failed attempts consume no PO slot.
export function generateRandomPurchaseOrder(createdAt=new Date().toISOString()){
 const year=new Date(createdAt).getUTCFullYear();
 if(!Number.isFinite(year)||year<2000||year>9999)
  throw new TypeError("Invalid PO creation date");
 // Eight cryptographically random decimal digits, unbiased rejection sample.
 // The UNIQUE purchase_order constraint handles the rare collision.
 let digits="";
 while(digits.length<8){
  const random=crypto.getRandomValues(new Uint8Array(16));
  for(const n of random){
   if(n<250){
    digits+=String(n%10);
    if(digits.length===8)break;
   }
  }
 }
 return `SBDD-${year}-${digits}`;
}
export function reservePurchaseOrder(db, leadId, createdAt = new Date().toISOString()) {
  const number = generateRandomPurchaseOrder(createdAt);
  return db.prepare(`
    INSERT INTO custom_order_purchase_orders (source, source_id, purchase_order, created_at)
    VALUES ('tally-live', ?, ?, ?) ON CONFLICT(source, source_id) DO NOTHING
  `).bind(leadId, number, createdAt);
}

// Checked reservation for non-batch callers. A duplicate number is REJECTED,
// never silently replaced. The UNIQUE database constraint protects races.
// The legacy reservePurchaseOrder() statement stays for atomic intake batches:
// a collision fails that batch (no duplicate PO).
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
export class PurchaseOrderInUseError extends Error {
 constructor(number){
  super("PO number in use already");
  this.name="PurchaseOrderInUseError";
  this.code="PO_NUMBER_IN_USE";
  this.status=409;
  this.purchaseOrder=number;
 }
}
export function purchaseOrderConflictResponse(error){
 if(error?.code!=="PO_NUMBER_IN_USE")throw error;
 return new Response(JSON.stringify({
  code:"PO_NUMBER_IN_USE",message:"PO number in use already"
 }),{status:409,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
}
export async function getOrReservePurchaseOrder(db,leadId,createdAt=new Date().toISOString(),{
 candidateNumber=null
}={}){
 if(!db||!SOURCE.test(leadId||"")||
    !Number.isFinite(Date.parse(createdAt))||
    (candidateNumber!==null&&!PO.test(candidateNumber)))
   throw new TypeError("Invalid purchase order reservation request");
 const existing=await db.prepare(PO_QUERY).bind(leadId).first();
 if(existing){
  await verifyPurchaseOrderOwnership(db,leadId,existing.purchase_order);
  // An attempt to assign a different number to this same request is not a
  // permissible duplicate creation or a silent overwrite.
  if(candidateNumber!==null&&candidateNumber!==existing.purchase_order)
   throw new Error("This request already has a different purchase order");
  return Object.freeze({purchaseOrder:existing.purchase_order,reused:true});
 }
 const number=candidateNumber||generateRandomPurchaseOrder(createdAt);
 // Early check for a helpful error. The UNIQUE DB index is still the
 // authoritative protection if two requests race after this read.
 const occupied=await db.prepare(`SELECT source_id FROM custom_order_purchase_orders
  WHERE purchase_order=?`).bind(number).first();
 if(occupied&&occupied.source_id!==leadId)
  throw new PurchaseOrderInUseError(number);
 try{
  await db.prepare(`INSERT INTO custom_order_purchase_orders
   (source,source_id,purchase_order,created_at)
   VALUES ('tally-live',?,?,?) ON CONFLICT(source,source_id) DO NOTHING`)
   .bind(leadId,number,createdAt).run();
 }catch(error){
  const collision=await db.prepare(`SELECT source_id FROM custom_order_purchase_orders
   WHERE purchase_order=?`).bind(number).first();
  if(collision&&collision.source_id!==leadId)
   throw new PurchaseOrderInUseError(number);
  throw error;
 }
 const saved=await db.prepare(PO_QUERY).bind(leadId).first();
 if(!saved)throw new Error("Purchase order was not filed");
 if(saved.purchase_order!==number)
  throw new Error("Concurrent request has already assigned a different purchase order");
 await verifyPurchaseOrderOwnership(db,leadId,number);
 return Object.freeze({purchaseOrder:number,reused:false});
}
