import assert from "node:assert/strict";
import {notifyOwnerPurchaseOrderFailure,
 notifyOwnerPurchaseOrderFailureSafely} from "./purchase-order-alerts.mjs";
const env={RESEND_API_KEY:"fictional-test-not-live",
 RESEND_PROJECT_FROM:"forms@example.test",PO_ALERT_TO:"owner@example.test",
 RESEND_TEST_RECIPIENT:"sandbox@resend.app"};
const originalFetch=globalThis.fetch;
const observed=[];
globalThis.fetch=async (url,options)=>{
 observed.push({url,options,body:JSON.parse(options.body)});
 return {ok:true,json:async()=>({id:"fictional-provider-id"})};
};
try{
 const a=await notifyOwnerPurchaseOrderFailure(env,{
  sourceId:"fictional-request-001",code:"PO_NUMBER_IN_USE",
  purchaseOrder:"SBDD-2026-ABCDEF12"
 });
 assert.equal(a.notificationAccepted,true);
 assert.equal(observed.length,1);
 assert.deepEqual(observed[0].body.to,["owner@example.test"]);
 assert.match(observed[0].body.subject,/PO_NUMBER_IN_USE/);
 assert.match(observed[0].body.text,/PO number in use already/);
 assert.match(observed[0].body.text,/Request ID \(private owner lookup\): fictional-request-001/);
 assert.match(observed[0].options.headers["Idempotency-Key"],/^po-failure\//);
 await notifyOwnerPurchaseOrderFailure(env,{
  sourceId:"fictional-request-001",code:"PO_ASSIGNMENT_UNCONFIRMED"
 });
 assert.match(observed[1].body.text,/not assigned/);
 await assert.rejects(notifyOwnerPurchaseOrderFailure({
  ...env,PO_ALERT_TO:undefined
 },{sourceId:"fictional-request-001",code:"PO_NUMBER_IN_USE"}),/not configured/);
 const safe=await notifyOwnerPurchaseOrderFailureSafely({...env,RESEND_API_KEY:null},{
  sourceId:"fictional-request-001",code:"PO_ASSIGNMENT_FAILED"
 });
 assert.equal(safe.notificationAccepted,false);
 assert.equal(observed.length,2);
 globalThis.fetch=async()=>{throw new Error("network offline")};
 assert.deepEqual(await notifyOwnerPurchaseOrderFailureSafely(env,{
  sourceId:"fictional-request-001",code:"PO_ASSIGNMENT_FAILED"
 }),{notificationAccepted:false,code:"PO_ASSIGNMENT_FAILED"});
 console.log("PO owner alert success, privacy, deduplication key, offline failure passed");
}finally{globalThis.fetch=originalFetch;}
