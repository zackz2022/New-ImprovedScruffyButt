// PRIVATE STAGING: owner-only PO assignment failure alert via existing Resend.
// No public endpoint. No customer email, name, signature or form details.
// Called only by trusted server handlers; never by a browser request.
import {sha256Hex} from "./signature-records.mjs";
import {emailAddress,resend} from "./agreement-email.mjs";
const SOURCE=/^[A-Za-z0-9_-]{1,100}$/;
const PO=/^SBDD-\d{4}-[A-Z0-9]{8}$/;
const CODES=new Set(["PO_NUMBER_IN_USE","PO_ASSIGNMENT_FAILED","PO_ASSIGNMENT_UNCONFIRMED"]);
export async function notifyOwnerPurchaseOrderFailure(env,{sourceId,code,purchaseOrder=null}={}){
 if(!SOURCE.test(sourceId||"")||!CODES.has(code)||
    (purchaseOrder!==null&&!PO.test(purchaseOrder)))
  throw new TypeError("Invalid purchase order alert");
 // Dedicated OWNER mailbox. Never send a failed request to the customer.
 const to=emailAddress(env?.PO_ALERT_TO);
 const from=emailAddress(env?.RESEND_PROJECT_FROM);
 if(!env?.RESEND_API_KEY||!to||!from||to===env.RESEND_TEST_RECIPIENT)
  throw new Error("Owner PO alerts are not configured");
 const requestHash=await sha256Hex("po-alert:"+sourceId);
 const alertId=await sha256Hex(code+":"+requestHash+":"+(purchaseOrder||"none"));
 const message=code==="PO_NUMBER_IN_USE"?"PO number in use already":
  "Purchase order could not be assigned or confirmed";
 const response=await resend(env,"/emails",{
  method:"POST",
  headers:{"Content-Type":"application/json",
   "Idempotency-Key":"po-failure/"+alertId},
  body:JSON.stringify({
   from,to:[to],
   subject:"ACTION REQUIRED: Scruffy Butt purchase order error - "+code,
   text:"A customer request has been stopped for manual PO review.\n"+
    "Error: "+code+"\n"+
    "Message: "+message+"\n"+
    "Affected request reference: "+requestHash.slice(0,20)+"\n"+
    "PO number: "+(purchaseOrder||"not assigned")+"\n"+
    "Action: Open the private order admin dashboard, investigate the "+
    "existing PO registry and resolve the error before restarting processing.\n"+
    "No replacement PO was created. Existing records are preserved.\n"
  })
 });
 if(typeof response?.id!=="string"||!response.id)
  throw new Error("PO owner alert delivery was not accepted");
 return Object.freeze({notificationAccepted:true,providerMessageId:response.id,code});
}
// An alert failure must never turn a rejected PO into a successful order.
export async function notifyOwnerPurchaseOrderFailureSafely(env,details){
 try {return await notifyOwnerPurchaseOrderFailure(env,details);}
 catch {return Object.freeze({notificationAccepted:false,code:details?.code||"PO_ASSIGNMENT_FAILED"});}
}
