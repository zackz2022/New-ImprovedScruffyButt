import {initialsLabels,parseReleaseChoices,releaseConsent,releaseSignedCopy,templateSpecs} from "./release-intake-templates.mjs";
import {dryCheckoutHtml,dryCheckoutAssets} from "./private-checkout-check-assets.mjs";
import {priceCheckout} from "../pricing.js";
import reviewCatalog from "../checkout-catalog-browser.mjs";
import {reviewReasons} from "../custom-orders/pricing-review.mjs";
import { makeSandboxOwnerArchive, ownerArchiveHash, restoreSandboxOwnerArchive } from "./sandbox-owner-archive.mjs";
import { cleanIntakeName, intakeConsent, intakePacket, renderIntakePdf } from "./sandbox-intake-pdfs.mjs";
import { buildCopyrightTransferDraft, prepareInitialAgreementDrafts } from "./native-agreement-drafts.mjs";
import { buildCopyrightPreviewPdf, renderCopyrightSignaturePreview } from "./copyright-signature-preview.mjs";
import { renderCopyrightSigningPage } from "./copyright-signing-page.mjs";
import { buildSandboxDeliveryArchive, sandboxDeliveryGraphic } from "./sandbox-delivery-archive.mjs";
import signingPdfLibrary from "./vendor/pdf-lib.worker.mjs";
import { buildSandboxPaidRecords } from "./sandbox-paid-records.mjs";
import { matchPayPalInvoiceAmounts, paypalUsdCents as nativeCents, verifyNativePaidInvoice } from "./native-payment-proof.mjs";

// Native project webhook receiver security helpers. No legacy lead references.
// Event notification is not payment evidence; settlement requires an independent
// authenticated PayPal sandbox invoice lookup tied to a registered PO and amount.
const providerResponse=(status)=>new Response(null,{status,headers:{
  "Cache-Control":"no-store","X-Content-Type-Options":"nosniff","X-Robots-Tag":"noindex,nofollow",
  ...(status===405?{"Allow":"POST"}:{})
}});
const paymentInvoiceId=/^INV2-[A-Z0-9-]{8,60}$/;
async function providerJson(request,max=131072){
  if(!request.headers.get("Content-Type")?.toLowerCase().startsWith("application/json"))return null;
  const b=await request.arrayBuffer();
  if(b.byteLength===0||b.byteLength>max)return null;
  try{const obj=JSON.parse(new TextDecoder().decode(b));return obj&&typeof obj==="object"&&!Array.isArray(obj)?{obj,bytes:new Uint8Array(b)}:null;}
  catch{return null;}
}
async function paypalAuth(env,{forWebhook=true}={}){
  if(env.JOURNEY_PAYPAL_ENVIRONMENT!=="sandbox"||!env.JOURNEY_PAYPAL_CLIENT_ID||
    !env.JOURNEY_PAYPAL_CLIENT_SECRET||(forWebhook&&!env.JOURNEY_PAYPAL_WEBHOOK_ID))throw Error("PayPal not configured");
  const r=await fetch("https://api-m.sandbox.paypal.com/v1/oauth2/token",{
    method:"POST",headers:{"Authorization":"Basic "+btoa(env.JOURNEY_PAYPAL_CLIENT_ID+":"+env.JOURNEY_PAYPAL_CLIENT_SECRET),
      "Content-Type":"application/x-www-form-urlencoded"},body:"grant_type=client_credentials",
      signal:AbortSignal.timeout(8000),redirect:"manual"
  });
  if(!r.ok)throw Error("Token rejected");
  const j=await r.json();
  if(typeof j.access_token!=="string"||!j.access_token)throw Error("Invalid token");
  return j.access_token;
}
async function paypalSignature(request,event,env,token){
  const h=request.headers;
  const names=["auth-algo","cert-url","transmission-id","transmission-sig","transmission-time"];
  const values=Object.fromEntries(names.map(n=>[n.replaceAll("-","_"),h.get("paypal-"+n)]));
  if(Object.values(values).some(x=>typeof x!=="string"||!x||x.length>2048))return false;
  // Require a fresh, parseable transmission time, even when PayPal confirms the signature.
  const stamp=Date.parse(values.transmission_time);
  if(!Number.isFinite(stamp)||Math.abs(Date.now()-stamp)>300000)return false;
  let cert;
  try{cert=new URL(values.cert_url);}catch{return false;}
  if(cert.protocol!=="https:"||!cert.hostname.endsWith(".paypal.com")||cert.port||
    cert.username||cert.password)return false;
  const r=await fetch("https://api-m.sandbox.paypal.com/v1/notifications/verify-webhook-signature",{
    method:"POST",headers:{"Authorization":"Bearer "+token,"Content-Type":"application/json"},
    body:JSON.stringify({...values,webhook_id:env.JOURNEY_PAYPAL_WEBHOOK_ID,webhook_event:event}),
    signal:AbortSignal.timeout(8000),redirect:"error"
  });
  if(!r.ok)throw Error("PayPal verification unavailable");
  return (await r.json()).verification_status==="SUCCESS";
}
// The payment ledger is populated only from a fresh, independently fetched
// PayPal invoice matching the full invoice amount. No estimated dates or amounts.
function nativePaymentEvidence(invoice,pending){
  const proof=verifyNativePaidInvoice(invoice,{
    purchaseOrder:pending.purchase_order,invoiceId:pending.invoice_id,amountCents:pending.expected_cents
  });
  if(!proof)return null;
  const entries=[];
  for(const tx of invoice.payments.transactions){
    const paidDate=tx.payment_date_time||tx.date||tx.payment_date||"";
    const timestamp=Date.parse(paidDate);
    if(typeof paidDate!=="string"||!/^20\d{2}-\d{2}-\d{2}(?:$|T)/.test(paidDate)||
       !Number.isFinite(timestamp)||timestamp>Date.now()+300000)return null;
    const iso=new Date(timestamp).toISOString();
    if(paidDate.length===10&&iso.slice(0,10)!==paidDate)return null;
    entries.push({transactionId:tx.payment_id,
      amountCents:nativeCents(tx.amount),receivedAt:paidDate.length===10?paidDate:iso});
  }
  return {...proof,entries};
}
function paymentSettlementStatements(db,invoice,proof,verifiedAt){
  const statements=proof.entries.map(entry=>db.prepare(
    "INSERT INTO journey_verified_payment_ledger "+
    "(order_id,invoice_id,provider,transaction_id,amount_cents,currency,method_label,received_at,verified_at,verification_source) "+
    "SELECT ?,?,'paypal',?,?,'USD','PayPal',?,?,'paypal-invoice-verified' "+
    "WHERE EXISTS (SELECT 1 FROM journey_payment_invoices WHERE invoice_id=? AND settled_at IS NULL)"
  ).bind(invoice.order_id,invoice.invoice_id,entry.transactionId,entry.amountCents,
    entry.receivedAt,verifiedAt,invoice.invoice_id));
  statements.push(db.prepare(
    "UPDATE journey_payment_invoices SET settled_at=?,transaction_refs=?,verified_tip_cents=? WHERE invoice_id=? AND settled_at IS NULL"
  ).bind(verifiedAt,JSON.stringify(proof.transactionIds),proof.tipCents,invoice.invoice_id));
  return statements;
}
async function nativePayPalWebhook(request,env){
  if(request.method!=="POST")return providerResponse(405);
  if(!env.JOURNEY_DB||env.JOURNEY_PAYPAL_ENVIRONMENT!=="sandbox")return providerResponse(503);
  // Opt-in verification-only mode for one registered sandbox invoice.
  // This mode cannot mark invoices paid, issue fulfillment, or notify customers.
  if(env.JOURNEY_ENABLE_WEBHOOK_VERIFY_ONLY==="true"&&env.JOURNEY_ENABLE_WEBHOOKS!=="true"){
    const data=await providerJson(request);
    if(!data)return providerResponse(400);
    try{
      const token=await paypalAuth(env);
      if(!await paypalSignature(request,data.obj,env,token))return providerResponse(401);
      const event=data.obj;
      if(event.event_type!=="INVOICING.INVOICE.PAID")return providerResponse(200);
      const ids=[event.resource?.id,event.resource?.invoice?.id]
        .filter(x=>typeof x==="string"&&paymentInvoiceId.test(x));
      if(!ids.length||new Set(ids).size!==1||ids[0]!=="INV2-WM6W-EDVD-LFAG-V2LM"||
        !/^WH-[A-Za-z0-9-]{8,100}$/.test(event.id||""))return providerResponse(200);
      const pending=await env.JOURNEY_DB.prepare(
        "SELECT i.invoice_id,i.order_id,i.purchase_order,i.expected_cents,o.purchase_order AS official_po "+
        "FROM journey_payment_invoices i JOIN journey_orders o ON o.id=i.order_id WHERE i.invoice_id=?"
      ).bind(ids[0]).first();
      if(!pending||pending.purchase_order!=="SBDD-2026-0000008"||
        pending.purchase_order!==pending.official_po||pending.expected_cents!==106)return providerResponse(200);
      // Record only an authenticated and matched event for owner's verification.
      // Do not update journey_payment_invoices.settled_at in this test mode.
      await env.JOURNEY_DB.prepare(
        "INSERT OR IGNORE INTO journey_provider_events(provider,event_id,received_at,event_type,order_id,outcome) "+
        "VALUES('paypal',?,?,?,?, 'review')"
      ).bind(event.id,new Date().toISOString(),event.event_type,pending.order_id).run();
      return providerResponse(200);
    }catch{return providerResponse(503);}
  }
  if(env.JOURNEY_ENABLE_WEBHOOKS!=="true")return providerResponse(503);
  const data=await providerJson(request);
  if(!data)return providerResponse(400);
  try{
    const token=await paypalAuth(env);
    if(!await paypalSignature(request,data.obj,env,token))return providerResponse(401);
    const event=data.obj;
    if(["CUSTOMER.DISPUTE.CREATED","CUSTOMER.DISPUTE.UPDATED","CUSTOMER.DISPUTE.RESOLVED"].includes(event.event_type)){
      // Verify both webhook and fresh PayPal Disputes API response. Only
      // connect a dispute to our own verified, registered transaction IDs.
      const disputeId=event.resource?.dispute_id||"";
      if(!/^PP-[A-Z0-9-]{5,70}$/.test(disputeId)||
         !/^WH-[A-Za-z0-9-]{8,100}$/.test(event.id||""))return providerResponse(400);
      const dr=await fetch("https://api-m.sandbox.paypal.com/v1/customer/disputes/"+
        encodeURIComponent(disputeId),{
        headers:{"Authorization":"Bearer "+token},redirect:"error",
        signal:AbortSignal.timeout(8000)
      });
      if(!dr.ok)return providerResponse(503);
      const dispute=await dr.json();
      if(dispute.dispute_id!==disputeId||
         !["OPEN","WAITING_FOR_SELLER_RESPONSE","WAITING_FOR_BUYER_RESPONSE","UNDER_REVIEW","RESOLVED"].includes(dispute.status))
        return providerResponse(200);
      const txs=dispute.disputed_transactions;
      if(!Array.isArray(txs)||!txs.length||txs.length>10)return providerResponse(200);
      const ids=[...new Set(txs.map(t=>t?.seller_transaction_id).filter(x=>
        typeof x==="string"&&/^[A-Z0-9]{1,22}$/.test(x)))];
      if(ids.length!==txs.length)return providerResponse(200);
      const linked=[];
      for(const id of ids){
        const registered=await env.JOURNEY_DB.prepare(
          "SELECT p.order_id,p.invoice_id,o.purchase_order FROM journey_verified_payment_ledger p "+
          "JOIN journey_orders o ON p.order_id=o.id WHERE p.provider='paypal' AND p.transaction_id=?"
        ).bind(id).first();
        if(!registered)return providerResponse(200);
        linked.push(registered);
      }
      // No ambiguous cross-customer association.
      if(new Set(linked.map(x=>x.order_id)).size!==1)return providerResponse(200);
      // Resolution is never an automatic refund reversal or receipt release.
      // Owner must reconcile PayPal outcome and any actual money movement.
      await env.JOURNEY_DB.prepare(
        "INSERT OR IGNORE INTO journey_provider_events(provider,event_id,received_at,event_type,order_id,outcome) "+
        "VALUES('paypal',?,?,?,?, 'review')"
      ).bind(event.id,new Date().toISOString(),event.event_type,linked[0].order_id).run();
      return providerResponse(200);
    }
    if(!["INVOICING.INVOICE.PAID","INVOICING.INVOICE.REFUNDED"].includes(event.event_type))
      return providerResponse(200);
    const candidates=[event.resource?.id,event.resource?.invoice?.id]
      .filter(x=>typeof x==="string"&&paymentInvoiceId.test(x));
    if(!candidates.length||new Set(candidates).size!==1||
      !/^WH-[A-Za-z0-9-]{8,100}$/.test(event.id||""))return providerResponse(400);
    const id=candidates[0];
    const pending=await env.JOURNEY_DB.prepare(
      "SELECT i.invoice_id,i.order_id,i.purchase_order,i.expected_cents,i.settled_at,o.purchase_order AS official_po "+
      "FROM journey_payment_invoices i JOIN journey_orders o ON o.id=i.order_id WHERE i.invoice_id=?"
    ).bind(id).first();
    if(!pending||pending.purchase_order!==pending.official_po)return providerResponse(200);
    if(event.event_type==="INVOICING.INVOICE.PAID"&&pending.settled_at)
      return providerResponse(200);
    const r=await fetch("https://api-m.sandbox.paypal.com/v2/invoicing/invoices/"+id,{
      headers:{"Authorization":"Bearer "+token},redirect:"error",signal:AbortSignal.timeout(8000)
    });
    if(!r.ok)return providerResponse(503);
    const invoice=await r.json();
    // A verified refund notification is not itself enough to allocate the
    // refund to a specific original transaction. Hold for owner reconciliation
    // using the separately verified PayPal refund details before credits change.
    if(event.event_type==="INVOICING.INVOICE.REFUNDED"){
      const refundTotal=nativeCents(invoice?.refunds?.refund_amount);
      if(invoice?.id!==pending.invoice_id||
         invoice?.detail?.reference!==pending.purchase_order||
         !["REFUNDED","PARTIALLY_REFUNDED","MARKED_AS_REFUNDED"].includes(invoice.status)||
         !Number.isSafeInteger(refundTotal)||refundTotal<=0)return providerResponse(200);
      await env.JOURNEY_DB.prepare(
        "INSERT OR IGNORE INTO journey_provider_events(provider,event_id,received_at,event_type,order_id,outcome) "+
        "VALUES('paypal',?,?,?,?, 'review')"
      ).bind(event.id,new Date().toISOString(),event.event_type,pending.order_id).run();
      return providerResponse(200);
    }
    const proof=nativePaymentEvidence(invoice,pending);
    if(!proof)return providerResponse(200);
    const verifiedAt=new Date().toISOString();
    const statements=paymentSettlementStatements(env.JOURNEY_DB,pending,proof,verifiedAt);
    statements.push(env.JOURNEY_DB.prepare(
      "INSERT OR IGNORE INTO journey_provider_events(provider,event_id,received_at,event_type,order_id,outcome) "+
      "VALUES('paypal',?,?,?,?, 'verified')"
    ).bind(event.id,verifiedAt,event.event_type,pending.order_id));
    await env.JOURNEY_DB.batch(statements);
    return providerResponse(200);
  }catch{return providerResponse(503);}
}
const providerB64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
async function nativeResendSignature(request,bytes,secret){
  const id=request.headers.get("svix-id")||"",stamp=request.headers.get("svix-timestamp")||"",
        signatures=request.headers.get("svix-signature")||"";
  if(!/^msg_[A-Za-z0-9]+$/.test(id)||!/^\d{1,12}$/.test(stamp)||
     Math.abs(Date.now()/1000-Number(stamp))>300||!secret?.startsWith("whsec_"))return false;
  const raw=providerB64(secret.slice(6));
  const key=await crypto.subtle.importKey("raw",raw,{name:"HMAC",hash:"SHA-256"},false,["verify"]);
  const prefix=new TextEncoder().encode(id+"."+stamp+".");
  const message=new Uint8Array(prefix.length+bytes.length);
  message.set(prefix);message.set(bytes,prefix.length);
  for(const candidate of signatures.split(/\s+/)){
    if(!/^v1,[A-Za-z0-9+/]{43}=$/.test(candidate))continue;
    if(await crypto.subtle.verify("HMAC",key,providerB64(candidate.slice(3)),message))return true;
  }
  return false;
}
const resendSandboxHost="journey-sandbox.scruffybuttdigitaldesigns.com";
const resendSmokeRecipient="delivered@resend.dev";
function resendSmokeRun(env){
  const run=env.JOURNEY_RESEND_SMOKE_RUN||"";
  return /^[a-z0-9-]{1,32}$/.test(run)?run:"";
}
function resendSmokeSubject(env){
  const run=resendSmokeRun(env);
  return "Scruffy Project Journey sandbox delivery test"+(run?" ["+run+"]":"");
}
function resendSmokeEventType(env){
  const run=resendSmokeRun(env);
  return "sandbox.email.delivered"+(run?":"+run:"");
}
function resendSmokeEnabled(request,env){
  return new URL(request.url).hostname===resendSandboxHost&&
    env.JOURNEY_ENABLE_RESEND_SMOKE==="true"&&env.JOURNEY_ENABLE_PRIVATE_TEST==="true"&&
    env.JOURNEY_ENABLE_INTAKE==="false"&&env.JOURNEY_ENABLE_ASANA==="false"&&
    env.JOURNEY_ENABLE_OUTBOUND==="false"&&env.JOURNEY_ENABLE_WEBHOOKS==="false";
}
const sandboxStartProjectEvent="sandbox.start-project.email.delivered";
const sandboxInvoiceDeliveredEvent="sandbox.invoice.email.delivered";
const sandboxInvoiceSubjectPrefix="[SANDBOX TEST] Final invoice — ";
const sandboxPaidSubjectPrefix="[SANDBOX TEST] Payment verified — ";
const sandboxFixtureEmail="project-journey-test@example.invalid";
function sandboxStartProjectEnabled(env){
  return env.JOURNEY_ENABLE_START_PROJECT_SMOKE==="true"&&
    /^SBDD-\d{4}-\d{7,}$/.test(env.JOURNEY_START_PROJECT_SMOKE_PO||"");
}
function startProjectSubject(po,simulate=false){
  return (simulate?"[SANDBOX TEST] ":"")+"New project request – Start Project – "+po;
}
async function nativeResendWebhook(request,env){
  if(request.method!=="POST")return providerResponse(405);
  const smoke=resendSmokeEnabled(request,env);
  if((env.JOURNEY_ENABLE_WEBHOOKS!=="true"&&!smoke)||!env.JOURNEY_DB||
     !env.JOURNEY_RESEND_WEBHOOK_SECRET)return providerResponse(503);
  const data=await providerJson(request,262144);
  if(!data)return providerResponse(400);
  try{
    if(!await nativeResendSignature(request,data.bytes,env.JOURNEY_RESEND_WEBHOOK_SECRET))return providerResponse(401);
    const type=data.obj.type||"",id=request.headers.get("svix-id")||"";
    if(smoke){
      const event=data.obj.data;
      if(type==="email.delivered"&&sandboxCopyrightSigningEnabled(env)){
        const status=await recordCopyrightSigningDelivery(env,event,id);
        if(status)return providerResponse(status);
      }
      if(type!=="email.delivered"||!Array.isArray(event?.to)||
         event.to.length!==1||event.to[0]!==resendSmokeRecipient)return providerResponse(200);
      if(typeof event.subject==="string"&&event.subject.startsWith(sandboxPaidSubjectPrefix)){
        const po=event.subject.slice(sandboxPaidSubjectPrefix.length);
        if(!/^SBDD-20\d{2}-\d{7}$/.test(po)||!/^[a-f0-9-]{36}$/i.test(event.email_id||""))return providerResponse(200);
        const db=env.JOURNEY_DB;
        const accepted=await db.prepare(
          "SELECT e.order_id FROM journey_events e JOIN journey_orders o ON o.id=e.order_id "+
          "WHERE o.purchase_order=? AND e.event_type='sandbox-payment-notice-accepted' AND e.provider_id=?"
        ).bind(po,event.email_id).first();
        if(!accepted)return providerResponse(503);
        await db.prepare(
          "INSERT OR IGNORE INTO journey_provider_events(provider,event_id,received_at,event_type,order_id,outcome) "+
          "VALUES('resend',?,?,'sandbox.payment-verified.email.delivered',?,'verified')"
        ).bind(id,new Date().toISOString(),accepted.order_id).run();
        return providerResponse(200);
      }
      if(typeof event.subject==="string"&&event.subject.startsWith(sandboxInvoiceSubjectPrefix)){
        const po=event.subject.slice(sandboxInvoiceSubjectPrefix.length);
        const delivered=Date.parse(data.obj.created_at);
        if(!/^SBDD-20\d{2}-\d{7}$/.test(po)||!/^[a-f0-9-]{36}$/i.test(event.email_id||"")||
           !Number.isFinite(delivered)||delivered>Date.now()+300000)return providerResponse(200);
        const db=env.JOURNEY_DB;
        const delivery=await db.prepare(
          "SELECT d.order_id,d.invoice_id,d.sent_at,d.delivered_at FROM journey_invoice_delivery_evidence d "+
          "JOIN journey_payment_invoices i ON i.invoice_id=d.invoice_id AND i.order_id=d.order_id "+
          "WHERE d.resend_email_id=? AND i.purchase_order=? AND i.phase='final'"
        ).bind(event.email_id,po).first();
        if(!delivery)return providerResponse(503);
        const sent=Date.parse(delivery.sent_at);
        if(delivery.delivered_at||!Number.isFinite(sent)||delivered<sent)return providerResponse(200);
        await db.batch([
          db.prepare(
            "INSERT OR IGNORE INTO journey_provider_events(provider,event_id,received_at,event_type,order_id,outcome) "+
            "VALUES('resend',?,?,?,?,'verified')"
          ).bind(id,new Date().toISOString(),sandboxInvoiceDeliveredEvent,delivery.order_id),
          db.prepare(
            "UPDATE journey_invoice_delivery_evidence SET delivered_at=?,resend_event_id=? "+
            "WHERE invoice_id=? AND resend_email_id=? AND delivered_at IS NULL"
          ).bind(new Date(delivered).toISOString(),id,delivery.invoice_id,event.email_id)
        ]);
        return providerResponse(200);
      }
      let orderId=null,eventType=resendSmokeEventType(env);
      if(sandboxStartProjectEnabled(env)&&
         event.subject===startProjectSubject(env.JOURNEY_START_PROJECT_SMOKE_PO,true)){
        const order=await env.JOURNEY_DB.prepare(
          "SELECT id,asana_task_gid,owner_email_id FROM journey_orders WHERE purchase_order=? AND client_email=?"
        ).bind(env.JOURNEY_START_PROJECT_SMOKE_PO,sandboxFixtureEmail).first();
        if(!order?.asana_task_gid)return providerResponse(200);
        // Resend may deliver before the send response has been filed.
        if(!order.owner_email_id)return providerResponse(503);
        if(event.email_id!==order.owner_email_id)return providerResponse(200);
        orderId=order.id;
        eventType=sandboxStartProjectEvent;
      }else if(event.subject!==resendSmokeSubject(env))return providerResponse(200);
      await env.JOURNEY_DB.prepare(
        "INSERT OR IGNORE INTO journey_provider_events(provider,event_id,received_at,event_type,order_id,outcome) "+
        "VALUES('resend',?,?,?,?,'verified')"
      ).bind(id,new Date().toISOString(),eventType,orderId).run();
      return providerResponse(200);
    }
    if(!["email.delivered","email.bounced","email.failed","email.received"].includes(type))return providerResponse(200);
    // Link status events only to the provider ID stored by the outbound send.
    // Incoming replies still require separate identity and document review.
    let orderId=null;
    const emailId=data.obj.data?.email_id;
    if(type!=="email.received"&&typeof emailId==="string"&&/^[a-f0-9-]{36}$/i.test(emailId)){
      const matches=await env.JOURNEY_DB.prepare(
        "SELECT id FROM journey_orders WHERE owner_email_id=? LIMIT 2"
      ).bind(emailId).all();
      if(matches.results?.length===1)orderId=matches.results[0].id;
    }
    await env.JOURNEY_DB.prepare(
      "INSERT OR IGNORE INTO journey_provider_events(provider,event_id,received_at,event_type,order_id,outcome) "+
      "VALUES('resend',?,?,?,?,?)"
    ).bind(id,new Date().toISOString(),type,orderId,orderId===null?"review":"verified").run();
    return providerResponse(200);
  }catch{return providerResponse(503);}
}


// Preview-only native intake and client milestone API.
// Deploy as an isolated Worker only after sandbox D1 migration and secret setup.
// No Tally, production checkout, or existing Custom Orders Worker routes are changed.
const encoder = new TextEncoder();
const stages = new Set(["request","agreement","design","invoice","delivery","completed"]);
const genericAccess = "If the purchase order and email match, a secure link will arrive in your inbox.";
const limits = {name:100,email:254,service:140,description:5000,requestedDate:10};
const commonHeaders = {
  "Cache-Control":"no-store, private",
  "X-Content-Type-Options":"nosniff",
  "X-Robots-Tag":"noindex, nofollow",
  "Referrer-Policy":"no-referrer",
  "Strict-Transport-Security":"max-age=31536000; includeSubDomains",
  "Permissions-Policy":"camera=(), microphone=(), geolocation=(), payment=()",
  "Content-Security-Policy":"default-src 'none'; frame-ancestors 'none'"
};
const hex = bytes => [...bytes].map(x => x.toString(16).padStart(2,"0")).join("");
const clean = value => typeof value === "string" ? value.trim() : "";
async function sha(value) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256",encoder.encode(value))));
}
function uid() {
  return crypto.randomUUID();
}
function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
}
function response(body,status=200,request=null,env=null) {
  const origin = request?.headers.get("Origin");
  const allowed = env?.JOURNEY_ALLOWED_ORIGIN;
  const headers = {...commonHeaders,"Content-Type":"application/json; charset=utf-8","Vary":"Origin"};
  if (origin && allowed && origin===allowed) {
    headers["Access-Control-Allow-Origin"]=origin;
    headers["Access-Control-Allow-Methods"]="POST, GET, OPTIONS";
    headers["Access-Control-Allow-Headers"]="Content-Type, Authorization";
  }
  return new Response(JSON.stringify(body),{status,headers});
}
function invalid(status,request,env) {
  return response({error:"Request could not be completed."},status,request,env);
}
function emailOK(value) {
  return value.length<=254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}
function jsonOnly(request,max=8192) {
  const type=request.headers.get("Content-Type")||"";
  const size=Number(request.headers.get("Content-Length")||0);
  return type.toLowerCase().startsWith("application/json") && size<=max;
}
async function readJson(request,max=8192) {
  if (!jsonOnly(request,max)) return null;
  const text = await request.text();
  if (encoder.encode(text).length>max) return null;
  try {const value=JSON.parse(text);return value && typeof value==="object" && !Array.isArray(value)?value:null;}catch{return null;}
}
async function turnstile(token,request,env,expectedAction) {
  if (!env.TURNSTILE_SECRET || typeof token!=="string" || token.length>4096 || !token) return false;
  const form = new FormData();
  form.set("secret",env.TURNSTILE_SECRET);
  form.set("response",token);
  form.set("remoteip",request.headers.get("CF-Connecting-IP")||"");
  try {
    const result=await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify",{
      method:"POST",body:form,signal:AbortSignal.timeout(5000)
    });
    if (!result.ok) return false;
    const value=await result.json();
    if (!value.success || (expectedAction && value.action!==expectedAction)) return false;
    if (env.TURNSTILE_EXPECTED_HOSTNAME && value.hostname!==env.TURNSTILE_EXPECTED_HOSTNAME) return false;
    return true;
  } catch {return false;}
}
async function emailViaResend(env,to,subject,html,idempotencyKey,smoke=false) {
  const sandboxDelivery=smoke&&to===resendSmokeRecipient&&
    (subject===resendSmokeSubject(env)||(sandboxStartProjectEnabled(env)&&
      subject===startProjectSubject(env.JOURNEY_START_PROJECT_SMOKE_PO,true))||
      [sandboxInvoiceSubjectPrefix,sandboxPaidSubjectPrefix].some(prefix=>subject.startsWith(prefix)&&
        /^SBDD-20\d{2}-\d{7}$/.test(subject.slice(prefix.length))));
  const copyrightDelivery=smoke&&sandboxCopyrightSigningEnabled(env)&&(
    (to===env.JOURNEY_SANDBOX_COPYRIGHT_CLIENT_EMAIL&&
      [copyrightInvitationSubject,copyrightProjectDeliverySubject].some(label=>subject===label(env.JOURNEY_SANDBOX_COPYRIGHT_PO)))||
    (to===env.JOURNEY_ALLOWED_OWNER_EMAIL&&[copyrightCountersignSubject,projectDownloadVerifiedSubject]
      .some(label=>subject===label(env.JOURNEY_SANDBOX_COPYRIGHT_PO))));
  if (!env.RESEND_API_KEY || !env.RESEND_FROM || (!sandboxDelivery&&!copyrightDelivery&&env.JOURNEY_ENABLE_OUTBOUND!=="true"))
    throw Error("Email disabled");
  const resp=await fetch("https://api.resend.com/emails",{
    method:"POST",headers:{
      "Authorization":"Bearer "+env.RESEND_API_KEY,
      "Content-Type":"application/json",
      "Idempotency-Key":idempotencyKey
    },
    body:JSON.stringify({from:env.RESEND_FROM,to:[to],subject,html}),
    signal:AbortSignal.timeout(10000)
  });
  if (!resp.ok) {
    const error=Error("Email provider failed");
    error.providerStatus=resp.status;
    if(smoke){
      const details=await resp.json().catch(()=>null);
      const known=new Set(["validation_error","invalid_api_key","restricted_api_key",
        "invalid_from_address","invalid_to_address","rate_limit_exceeded","invalid_idempotent_request",
        "concurrent_idempotent_requests","missing_required_field"]);
      if(known.has(details?.name))error.providerCode=details.name;
    }
    throw error;
  }
  const body=await resp.json();
  return body.id||null;
}
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
async function limitAccess(db,request,lookup,env,seconds=60) {
  if (!env.JOURNEY_RATE_LIMIT_SALT || env.JOURNEY_RATE_LIMIT_SALT.length < 32) return false;
  const ip=request.headers.get("CF-Connecting-IP")||"unknown";
  const hash=await sha(env.JOURNEY_RATE_LIMIT_SALT+"|"+ip+"|"+lookup);
  const now=new Date();
  const until=new Date(now.getTime()+seconds*1000).toISOString();
  const time=now.toISOString();
  // The unique insert + conditional update works even if two workers race for one key.
  const inserted=await db.prepare(
    "INSERT OR IGNORE INTO journey_access_attempts (key_hash,next_allowed_at,last_requested_at) VALUES (?,?,?)"
  ).bind(hash,until,time).run();
  if (inserted.meta?.changes===1) return true;
  const updated=await db.prepare(
    "UPDATE journey_access_attempts SET next_allowed_at=?,last_requested_at=? WHERE key_hash=? AND next_allowed_at<=?"
  ).bind(until,time,hash,time).run();
  return updated.meta?.changes===1;
}
function privateAgreementReviewUrl(env,po){
  const origin=env.JOURNEY_OWNER_WORKSPACE_ORIGIN;
  if(typeof origin!=="string"||!/^https:\/\/[a-z0-9.-]+$/i.test(origin))return null;
  return origin+"/__private/agreement-forms?po="+encodeURIComponent(po);
}
async function sendOwnerNotification(env,order,simulate=false) {
  const to=simulate?resendSmokeRecipient:env.JOURNEY_OWNER_EMAIL;
  if(!to)throw Error("Owner recipient unavailable");
  const subject=startProjectSubject(order.purchase_order,simulate);
  const review=privateAgreementReviewUrl(env,order.purchase_order);
  const html=(simulate?"<p>Fictional sandbox request.</p>":"<p>A new project request was received.</p>")+
    "<p><strong>Purchase order:</strong> "+escapeHtml(order.purchase_order)+"</p>"+
    (review?'<p><a href="'+escapeHtml(review)+'">Open private agreement review</a></p>':
      "<p>Open your private Asana workspace for the next step.</p>");
  return emailViaResend(env,to,subject,html,
    "journey-owner-"+(simulate?"sandbox-":"")+order.purchase_order,simulate);
}
function asanaOrderTaskName(order){
  return (order.sandboxFixture?"[SANDBOX TEST] ":"")+"New Project | "+order.purchase_order;
}
async function createAsanaTask(env,order) {
  if (!env.ASANA_PAT || !env.ASANA_INTAKE_PROJECT_GID) throw Error("Asana disabled");
  const task={
    name:asanaOrderTaskName(order),
    notes:order.sandboxFixture?"Fictional sandbox test for PO "+order.purchase_order+
      ". Verify that retries do not create another task. No customer action.":
      "PO "+order.purchase_order+"; project started in Cloudflare. Review and sign Sections 1–3 in the private order workspace. Resend owner notice is tracked separately."
  };
  if(order.agreementDraftsPreparedAt){
    task.notes+=" Agreement drafts prepared: "+order.agreementDraftsPreparedAt+".";
    const review=privateAgreementReviewUrl(env,order.purchase_order);
    if(review)task.notes+=" Private agreement review: "+review;
  }
  if(order.sandboxFixture){
    task.workspace=env.JOURNEY_ASANA_SMOKE_WORKSPACE_GID;
    task.memberships=[{project:env.ASANA_INTAKE_PROJECT_GID,section:env.JOURNEY_ASANA_SMOKE_SECTION_GID}];
  }else if(env.JOURNEY_PRODUCTION_REQUEST==="true"){
    task.memberships=[{project:env.ASANA_INTAKE_PROJECT_GID,section:env.ASANA_PRODUCTION_REQUEST_SECTION_GID}];
    task.notes="New design request. PO "+order.purchase_order+". No payment collected. Private request details: https://"+
      productionRequestReviewHost+productionRequestReviewPath+"?po="+encodeURIComponent(order.purchase_order);
  }else task.projects=[env.ASANA_INTAKE_PROJECT_GID];
  const resp=await fetch("https://app.asana.com/api/1.0/tasks",{
    method:"POST",headers:{"Authorization":"Bearer "+env.ASANA_PAT,"Content-Type":"application/json"},
    body:JSON.stringify({data:task}),signal:AbortSignal.timeout(10000)
  });
  if(!resp.ok){
    const error=Error("Asana task creation failed");
    error.providerStatus=resp.status;
    throw error;
  }
  const body=await resp.json();
  if (!/^\d+$/.test(body.data?.gid||"")) throw Error("Asana returned invalid task");
  return body.data.gid;
}
// A previous Asana POST may have succeeded even when its response was lost.
async function reconcileAsanaTask(env,order) {
  const project=env.ASANA_INTAKE_PROJECT_GID;
  if(!/^\d+$/.test(project||""))return null;
  const url=new URL("https://app.asana.com/api/1.0/projects/"+project+"/tasks");
  return findAsanaTask(env,url,asanaOrderTaskName(order));
}
async function findAsanaTask(env,url,expected,notes,assignee){
  url.searchParams.set("limit","100");
  url.searchParams.set("opt_fields",notes===undefined?"gid,name":"gid,name,notes,assignee.gid");
  let gid=null;
  for(let page=0;page<5;page++){
    const resp=await fetch(url,{
      headers:{"Authorization":"Bearer "+env.ASANA_PAT},signal:AbortSignal.timeout(5000)
    });
    if(!resp.ok)throw Error("Asana reconciliation unavailable");
    const body=await resp.json();
    if(!Array.isArray(body.data))throw Error("Invalid Asana reconciliation response");
    for(const task of body.data){
      if(task.name!==expected||!/^\d+$/.test(task.gid||""))continue;
      if(notes!==undefined&&task.notes!==notes)throw Error("Asana task details conflict with the verified invoice");
      if(assignee!==undefined&&task.assignee?.gid!==assignee)throw Error("Asana review task is not assigned to the verified sandbox owner");
      if(gid&&gid!==task.gid)throw Error("More than one Asana task matches this PO");
      gid=task.gid;
    }
    if(!body.next_page)return gid;
    const offset=body.next_page.offset;
    if(typeof offset!=="string"||!offset||offset===url.searchParams.get("offset"))
      throw Error("Invalid Asana page");
    url.searchParams.set("offset",offset);
  }
  throw Error("Asana task review is incomplete");
}
function normalizeRequestedWork(services) {
  if(!Array.isArray(services)||!services.length||services.length>30)throw Error("Invalid services");
  const ids=new Set();
  return services.map(item=>{
    if(!item||typeof item!=="object")throw Error("Invalid service");
    const id=clean(item.id),name=clean(item.name),quantity=Number(item.quantity);
    if(!/^[a-zA-Z0-9:_-]{1,80}$/.test(id)||ids.has(id)||!name||name.length>140||
       !Number.isInteger(quantity)||quantity<1||quantity>20)throw Error("Invalid service");
    ids.add(id);
    if(!Array.isArray(item.addOns)||item.addOns.length>50)throw Error("Invalid add-ons");
    const addOns=item.addOns.map(a=>{
      if(!a||typeof a!=="object")throw Error("Invalid add-on");
      const title=clean(a.name),details=clean(a.details),count=Number(a.quantity);
      if(!title||title.length>150||details.length>300||!Number.isInteger(count)||count<1||count>100)
        throw Error("Invalid add-on");
      return {name:title,quantity:count,details};
    });
    return {id,name,quantity,addOns};
  });
}
function verifyWorkSummary(work,service,description){
  const summary=work.map(s=>s.name).join(", ").slice(0,140);
  const lines=[];
  for(const s of work){
    lines.push("Service: "+s.name+" | quantity: "+s.quantity);
    for(const a of s.addOns)lines.push("  Add-on for "+s.name+": "+a.name+" | quantity: "+a.quantity+
      (a.details?" | details: "+a.details:""));
  }
  if(service!==summary||!description.startsWith(lines.join("\n")))
    throw Error("Unmatched service summary");
}
function loadJourneyOrder(db,fingerprint){
  return db.prepare(
    "SELECT id,purchase_order,client_name,client_email,service,description,requested_date,requested_work,created_at,stage,asana_task_gid,owner_email_id FROM journey_orders WHERE submission_key=?"
  ).bind(fingerprint).first();
}
async function ensureJourneyPurchaseOrder(db,order){
  if(!order||order.purchase_order)return order;
  // Recovery after an interrupted insert uses the stored ID and creation year.
  const year=new Date(order.created_at).getUTCFullYear();
  if(!Number.isInteger(year)||year<2000||year>9999||!Number.isSafeInteger(order.id)||order.id<1)return null;
  const po="SBDD-"+year+"-"+String(order.id).padStart(7,"0");
  await db.prepare("UPDATE journey_orders SET purchase_order=? WHERE id=? AND purchase_order IS NULL")
    .bind(po,order.id).run();
  const saved=await db.prepare("SELECT purchase_order FROM journey_orders WHERE id=?").bind(order.id).first();
  return saved?.purchase_order?{...order,purchase_order:saved.purchase_order}:null;
}
async function startJourneyProject(db,order,startedAt,draftsEnabled=false){
  if(!order?.purchase_order||!stages.has(order.stage))return null;
  if(order.stage==="request"){
    await db.batch([
      db.prepare(
        "INSERT OR IGNORE INTO journey_events(event_id,order_id,event_type,happened_at) "+
        "SELECT ?,id,'project-started',? FROM journey_orders WHERE id=? AND purchase_order=? AND stage='request'"
      ).bind("project-start-"+order.purchase_order,startedAt,order.id,order.purchase_order),
      db.prepare(
        "UPDATE journey_orders SET stage='agreement',updated_at=? WHERE id=? AND purchase_order=? AND stage='request'"
      ).bind(startedAt,order.id,order.purchase_order)
    ]);
    const saved=await db.prepare("SELECT stage FROM journey_orders WHERE id=? AND purchase_order=?")
      .bind(order.id,order.purchase_order).first();
    if(!saved||!stages.has(saved.stage)||saved.stage==="request")return null;
    order={...order,stage:saved.stage};
  }
  if(draftsEnabled&&order.stage==="agreement"){
    await prepareInitialAgreementDrafts(db,order);
    const event=await db.prepare(
      "SELECT happened_at FROM journey_events WHERE order_id=? AND event_type='agreement-drafts-prepared' LIMIT 1"
    ).bind(order.id).first();
    if(event)order={...order,agreementDraftsPreparedAt:event.happened_at};
  }
  return order;
}
async function ensureJourneyAsanaTask(env,order,timestamp){
  let asanaTask=order.asana_task_gid;
  if(!env.ASANA_PAT||asanaTask)return asanaTask;
  const db=env.JOURNEY_DB;
  // A replay can reconcile an accepted attempt, but can never issue a second POST.
  const eventId="asana-init-"+order.purchase_order;
  const lock=await db.prepare("INSERT OR IGNORE INTO journey_events(event_id,order_id,event_type,happened_at) VALUES (?,?,?,?)")
    .bind(eventId,order.id,"asana-create-attempted",timestamp).run();
  try {
    let gid=lock.meta?.changes===1
      ? await createAsanaTask(env,order)
      : await reconcileAsanaTask(env,order);
    // Repair just the authorized sandbox PO after a complete Asana lookup.
    if(!gid&&lock.meta?.changes!==1&&order.sandboxFixture&&
       env.JOURNEY_ASANA_SMOKE_REPAIR_PO===order.purchase_order){
      const attempt=await db.prepare("SELECT happened_at FROM journey_events WHERE event_id=?").bind(eventId).first();
      if(attempt&&Date.parse(timestamp)-Date.parse(attempt.happened_at)>=60000){
        const repairId="asana-smoke-repair-"+order.purchase_order;
        const repair=await db.prepare(
          "INSERT OR IGNORE INTO journey_events(event_id,order_id,event_type,happened_at) VALUES (?,?,?,?)"
        ).bind(repairId,order.id,"asana-smoke-repair-attempted",timestamp).run();
        if(repair.meta?.changes===1){
          try{gid=await createAsanaTask(env,order);}
          catch(error){
            const outcome=Number.isInteger(error.providerStatus)?"HTTP "+error.providerStatus:"result uncertain";
            await db.prepare("UPDATE journey_events SET provider_id=? WHERE event_id=?").bind(outcome,repairId).run();
          }
        }
      }
    }
    if(gid){
      await db.prepare("UPDATE journey_orders SET asana_task_gid=? WHERE id=? AND asana_task_gid IS NULL")
        .bind(gid,order.id).run();
      const saved=await db.prepare("SELECT asana_task_gid FROM journey_orders WHERE id=?").bind(order.id).first();
      asanaTask=saved?.asana_task_gid;
    }
  } catch { /* Keep the attempt available for private owner review. */ }
  return asanaTask;
}

// Only new native Requests use random POs. Existing imports and other sandbox runs keep theirs.
export async function assignNativeRequestPo(db,order,draw=()=>crypto.getRandomValues(new Uint32Array(1))[0]){
  if(order?.purchase_order)return order;
  const year=new Date(order?.created_at).getUTCFullYear();
  if(!Number.isInteger(year)||year<2000||year>2099||!Number.isSafeInteger(order?.id)||order.id<1)return null;
  const bound=Math.floor(2**32/9_000_000)*9_000_000;
  for(let i=0;i<12;i++){
    const n=draw();
    if(n>=bound)continue;
    const po="SBDD-"+year+"-"+String(1_000_000+n%9_000_000);
    await db.prepare("UPDATE OR IGNORE journey_orders SET purchase_order=? WHERE id=? AND purchase_order IS NULL")
      .bind(po,order.id).run();
    const saved=await db.prepare("SELECT purchase_order FROM journey_orders WHERE id=?").bind(order.id).first();
    if(saved?.purchase_order)return {...order,purchase_order:saved.purchase_order};
  }
  return null;
}

async function privateCheckoutCheck(request,env,url){
  if(url.hostname!==resendSandboxHost||env.JOURNEY_ENABLE_PRIVATE_PRICING_CHECK!=="true"||
     env.JOURNEY_ENABLE_PRIVATE_TEST!=="true"||env.JOURNEY_ENABLE_INTAKE!=="false"||
     env.JOURNEY_ENABLE_OUTBOUND!=="false"||env.JOURNEY_PAYPAL_ENVIRONMENT!=="sandbox")
    return invalid(404,request,env);
  if(!await validOwnerAccessJwt(request,env))return invalid(403,request,env);
  if(request.method==="POST"){
    if(request.headers.get("Origin")!==url.origin)return invalid(403,request,env);
    const body=await readJson(request,15000);
    if(!body||Object.keys(body).length!==1)return invalid(400,request,env);
    try{
      const res=priceCheckout(reviewCatalog,body.items);
      return response({summary:res.summary,reviewRequired:reviewReasons(reviewCatalog,res.selections).length>0},200,request,env);
    }catch{return response({message:"Select services from the approved catalog."},400,request,env);}
  }
  if(request.method!=="GET")return invalid(405,request,env);
  const asset=url.searchParams.get("asset");
  if(asset!==null){
    if(!Object.hasOwn(dryCheckoutAssets,asset))return invalid(404,request,env);
    return new Response(dryCheckoutAssets[asset],{headers:{...commonHeaders,"Vary":"Cookie",
      "Content-Type":asset==="style"?"text/css; charset=utf-8":"text/javascript; charset=utf-8"}});
  }
  return new Response(dryCheckoutHtml,{headers:{...commonHeaders,"Vary":"Cookie","Content-Type":"text/html; charset=utf-8",
    "Content-Security-Policy":"default-src 'none';script-src 'self';style-src 'self';connect-src 'self';frame-ancestors 'none';form-action 'none'"}});
}

const requestRehearsalPath="/__private/agreement-forms";
async function sandboxWebsiteRequest(request,env,url){
  if(url.hostname!==resendSandboxHost||env.JOURNEY_ENABLE_SANDBOX_WEBSITE_REQUEST!=="true"||
     env.JOURNEY_ENABLE_PRIVATE_TEST!=="true"||env.JOURNEY_ENABLE_INTAKE!=="false"||
     env.JOURNEY_ENABLE_ASANA!=="false"||env.JOURNEY_ENABLE_OUTBOUND!=="false"||
     env.JOURNEY_PAYPAL_ENVIRONMENT!=="sandbox"||!env.JOURNEY_DB||
     !env.ASANA_PAT||![env.ASANA_INTAKE_PROJECT_GID,env.JOURNEY_ASANA_SMOKE_WORKSPACE_GID,env.JOURNEY_ASANA_SMOKE_SECTION_GID]
     .every(gid=>/^\d+$/.test(gid||""))||
     !/^[a-f\d-]{36}$/i.test(env.JOURNEY_WEBSITE_REQUEST_REHEARSAL_KEY||"")||
     !/^[a-z0-9_-]{12,100}$/i.test(env.JOURNEY_WEBSITE_REQUEST_SITEKEY||"")||
     !env.JOURNEY_WEBSITE_REQUEST_TURNSTILE_SECRET)return invalid(404,request,env);
  if(!await validOwnerAccessJwt(request,env))return invalid(403,request,env);
  const key=env.JOURNEY_WEBSITE_REQUEST_REHEARSAL_KEY;
  const scope="website-request-rehearsal:"+key;
  if(request.method==="POST"){
    if(request.headers.get("Origin")!==url.origin)return invalid(403,request,env);
    const form=await readJson(request,5500);
    if(!form||Object.keys(form).length!==2||!await sandboxOwnerFormToken(request,env,form.csrf,scope))
      return invalid(403,request,env);
    const data={
      name:"Fictional website Request rehearsal",email:sandboxFixtureEmail,
      service:"Fictional website design",
      description:"Service: Fictional website design | quantity: 1\nProject instructions: Fictional Request-to-Asana integration test. No customer action.",
      services:[{id:"sandbox-website-design",name:"Fictional website design",quantity:1,addOns:[]}],
      submissionKey:key,turnstileToken:form.turnstileToken
    };
    return intake(request,env,data);
  }
  if(request.method!=="GET")return invalid(405,request,env);
  const csrf=await sandboxOwnerFormToken(request,env,undefined,scope);
  if(!csrf)return invalid(503,request,env);
  const nonce=crypto.randomUUID().replaceAll("-","");
  return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<title>Private Request-to-Asana test</title><style>body{font:17px/1.6 system-ui;max-width:700px;margin:auto;padding:16px;'+
    'background:#18121b;color:white}a{color:#ffb8df}button{font:inherit;min-height:44px}button:focus-visible{outline:3px solid #f5d57a}</style>'+
    '<main><h1>Private Request-to-Asana test</h1><p>This sends one fictional website request to Project Journey and creates a labeled test task in Asana.</p>'+
    '<p>It does not reopen PO 25, send email, create an invoice or charge anything.</p>'+
    '<form id="test"><div id="challenge"></div><button id="submit" disabled>Submit fictional Request</button></form>'+
    '<p id="status" role="status">Waiting for the security check.</p><p id="result"></p></main>'+
    '<script nonce="'+nonce+'">const f=document.querySelector("#test"),b=document.querySelector("#submit"),s=document.querySelector("#status"),r=document.querySelector("#result");let token="",widget;'+
    'window.requestWidgetReady=()=>{widget=turnstile.render("#challenge",{sitekey:'+JSON.stringify(env.JOURNEY_WEBSITE_REQUEST_SITEKEY)+
    ',action:"request_sandbox",callback:t=>{token=t;b.disabled=false;s.textContent="Security check ready.";},'+
    '"expired-callback":()=>{token="";b.disabled=true;s.textContent="Renewing security check.";},'+
    '"error-callback":()=>{token="";b.disabled=true;s.textContent="The security check could not load. Reload and try again."}});};'+
    'f.addEventListener("submit",async e=>{e.preventDefault();if(!token)return;b.disabled=true;s.textContent="Checking Project Journey and Asana…";'+
    'try{const a=await fetch(location.pathname+location.search,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({csrf:'+
    JSON.stringify(csrf)+',turnstileToken:token})});const d=await a.json();if(!a.ok){s.textContent=d.message||"The request could not be verified. Reload and try again.";return;}'+
    'r.replaceChildren(document.createTextNode(d.purchaseOrder+" · "+(d.asanaLinked?"Asana linked":"Asana not yet linked")));'+
    'if(d.asanaLinked&&/^\\d+$/.test(d.asanaTask)){const link=document.createElement("a");link.href="https://app.asana.com/0/0/"+d.asanaTask;link.textContent="Open test task in Asana";r.append(" · ",link);}'+
    'b.textContent="Replay the same Request";s.textContent="Pass a fresh security check for the replay.";}catch{s.textContent="Reload and retry; the same request key is preserved.";}'+
    'finally{token="";b.disabled=true;if(widget!==undefined)turnstile.reset(widget);}});</script>'+
    '<script nonce="'+nonce+'" src="https://challenges.cloudflare.com/turnstile/v0/api.js?onload=requestWidgetReady&amp;render=explicit" async defer></script></html>',
    {headers:{...commonHeaders,"Content-Type":"text/html; charset=utf-8","Vary":"Cookie",
      "Content-Security-Policy":"default-src 'none';connect-src 'self' https://challenges.cloudflare.com;frame-src https://challenges.cloudflare.com;"+
      "style-src 'unsafe-inline';script-src 'nonce-"+nonce+"' https://challenges.cloudflare.com;frame-ancestors 'none';form-action 'none'"}});
}

async function intake(request,env,fixtureData) {
  const fixture=!!fixtureData;
  if ((!fixture&&env.JOURNEY_ENABLE_INTAKE!=="true") || !env.JOURNEY_DB) return invalid(503,request,env);
  const data=fixtureData??await readJson(request,16384);
  if (!data) return invalid(400,request,env);
  const name=clean(data.name), email=clean(data.email).toLowerCase();
  const service=clean(data.service), description=clean(data.description), date=clean(data.requestedDate);
  const key=clean(data.submissionKey);
  const draftsEnabled=fixture||env.JOURNEY_ENABLE_AGREEMENT_DRAFTS==="true";
  const phone=clean(data.phone)||null;
  if((data.phone!==undefined&&typeof data.phone!=="string")||
     (phone&&(!/^[+0-9().\s#xext-]{3,40}$/i.test(phone)||!/[0-9]/.test(phone)))||
     (data.ndaRequested!==undefined&&typeof data.ndaRequested!=="boolean"))return invalid(400,request,env);
  const nda=data.ndaRequested===undefined?null:(data.ndaRequested?1:0);
  let work;
  try{work=normalizeRequestedWork(data.services);verifyWorkSummary(work,service,description);}
  catch{return invalid(400,request,env);}
  if (!name||name.length>limits.name||!emailOK(email)||!service||service.length>limits.service||
      !description||description.length>limits.description||
      (date && !/^\d{4}-\d{2}-\d{2}$/.test(date))||
      !/^[a-f0-9-]{36}$/i.test(key)) return invalid(400,request,env);
  if (!(await limitAccess(env.JOURNEY_DB,request,fixture?"website-rehearsal-ip":"intake-ip",env,fixture?2:15))) return invalid(429,request,env);
  const security=fixture?{TURNSTILE_SECRET:env.JOURNEY_WEBSITE_REQUEST_TURNSTILE_SECRET,
    TURNSTILE_EXPECTED_HOSTNAME:resendSandboxHost}:env;
  if (!(await turnstile(data.turnstileToken,request,security,fixture?"request_sandbox":env.JOURNEY_PRODUCTION_REQUEST==="true"?"project_request":undefined))) return invalid(403,request,env);
  const timestamp=new Date().toISOString();
  const fingerprint=await sha((fixture?"isolated-website-rehearsal|":"")+key+"|"+email);
  const workJson=JSON.stringify(work);
  const db=env.JOURNEY_DB;
  const loadOrder=()=>loadJourneyOrder(db,fingerprint);
  const storeInputs=()=>db.prepare(
    "INSERT OR IGNORE INTO journey_request_form_inputs(order_id,phone,nda_requested) "+
    "SELECT id,?,? FROM journey_orders WHERE submission_key=? AND client_name=? AND client_email=? "+
    "AND service=? AND description=? AND requested_work=? AND COALESCE(requested_date,'')=? "+
    "AND NOT EXISTS(SELECT 1 FROM journey_agreement_drafts WHERE order_id=journey_orders.id)"
  ).bind(phone,nda,fingerprint,name,email,service,description,workJson,date);
  let order=await loadOrder();
  if (!order) {
    // Save the request and choices together before assigning a PO.
    const save=db.prepare(
      "INSERT OR IGNORE INTO journey_orders (submission_key,client_name,client_email,client_email_normalized,service,description,requested_date,created_at,updated_at,requested_work) VALUES (?,?,?,?,?,?,?,?,?,?)"
    ).bind(fingerprint,name,email,email,service,description,date||null,timestamp,timestamp,workJson);
    if(draftsEnabled)await db.batch([save,storeInputs()]);
    else await save.run();
    order=await loadOrder();
  }
  if (!order) return invalid(503,request,env);
  if (order.requested_work!==workJson || order.client_name!==name || order.client_email!==email || order.service!==service || order.description!==description || (order.requested_date||"")!==date) return invalid(409,request,env);
  if(draftsEnabled){
    const saved=await db.prepare("SELECT phone,nda_requested FROM journey_request_form_inputs WHERE order_id=?")
      .bind(order.id).first();
    if((saved?.phone??null)!==phone||(saved?.nda_requested??null)!==nda)return invalid(409,request,env);
  }
  if (!order.purchase_order) {
    order=await assignNativeRequestPo(db,order);
    if (!order?.purchase_order) return invalid(503,request,env);
  }
  order=await startJourneyProject(db,order,timestamp,draftsEnabled);
  if(!order)return invalid(503,request,env);
  // IMPORTANT: Provisioning is opt-in sandbox only. No live sending until tests pass.
  // The Asana/email sync is never assumed complete based on this response.
  const asanaTask=(fixture||env.JOURNEY_ENABLE_ASANA==="true")
    ? await ensureJourneyAsanaTask(env,fixture?{...order,sandboxFixture:true}:order,timestamp):order.asana_task_gid;
  // Start Project is actionable only when the PO's Asana task is linked in D1.
  if (!fixture && asanaTask && env.JOURNEY_ENABLE_OUTBOUND==="true" && env.RESEND_API_KEY && !order.owner_email_id) {
    const eventId="owner-email-"+order.purchase_order;
    const lock=await db.prepare("INSERT OR IGNORE INTO journey_events(event_id,order_id,event_type,happened_at) VALUES (?,?,?,?)")
      .bind(eventId,order.id,"owner-email-attempted",timestamp).run();
    if (lock.meta?.changes===1) {
      try {
        const emailId=await sendOwnerNotification(env,order);
        if (emailId) await db.prepare("UPDATE journey_orders SET owner_email_id=? WHERE id=?").bind(emailId,order.id).run();
      } catch {/* Keep attempt visible for owner reconciliation. */ }
    }
  }
  if(env.JOURNEY_PRODUCTION_REQUEST==="true"&&!asanaTask)
    return response({received:false,purchaseOrder:order.purchase_order},503,request,env);
  return response({received:true,purchaseOrder:order.purchase_order,
    ...(fixture?{asanaLinked:!!asanaTask,asanaTask:asanaTask??null}:{})},202,request,env);
}
async function requestAccess(request,env) {
  if (env.JOURNEY_ENABLE_ACCESS!=="true" || !env.JOURNEY_DB) return invalid(503,request,env);
  const data=await readJson(request,5000);
  if (!data) return invalid(400,request,env);
  const po=clean(data.purchaseOrder).toUpperCase();
  const email=clean(data.email).toLowerCase();
  if (!/^[A-Z0-9_-]{4,80}$/.test(po)||!emailOK(email)) return invalid(400,request,env);
  if (!(await limitAccess(env.JOURNEY_DB,request,"access-ip",env,15))) return response({message:genericAccess},200,request,env);
  if (!(await turnstile(data.turnstileToken,request,env))) return invalid(403,request,env);
  const allowed=await limitAccess(env.JOURNEY_DB,request,"access-"+po+"|"+email,env,120);
  if (!allowed) return response({message:genericAccess},200,request,env);
  const order=await env.JOURNEY_DB.prepare(
    "SELECT id,purchase_order FROM journey_orders WHERE purchase_order=? AND client_email_normalized=?"
  ).bind(po,email).first();
  if (order && env.RESEND_API_KEY && env.RESEND_FROM && env.JOURNEY_PUBLIC_URL &&
      env.JOURNEY_ENABLE_OUTBOUND==="true") {
    const token=randomToken();
    const hash=await sha(token);
    const now=new Date(),expires=new Date(now.getTime()+15*60*1000).toISOString();
    await env.JOURNEY_DB.prepare(
      "INSERT INTO journey_access_tokens(token_hash,order_id,expires_at,created_at) VALUES (?,?,?,?)"
    ).bind(hash,order.id,expires,now.toISOString()).run();
    const pageUrl=new URL(env.JOURNEY_PUBLIC_URL);
    if (pageUrl.protocol==="https:") {
      pageUrl.hash="access_token="+token;
      const html="<p>Use your private, time-limited link to view your Project Journey:</p><p><a href=\""+
        escapeHtml(pageUrl.href)+"\">Open Project Journey</a></p><p>Expires after 15 minutes. Don't share this link.</p>";
      try {
        await emailViaResend(env,email,"Your secure Project Journey access link",html,"journey-access-"+hash.slice(0,24));
      } catch { /* Uniform outward response, no account enumeration. */ }
    }
  }
  return response({message:genericAccess},200,request,env);
}
async function status(request,env) {
  if (env.JOURNEY_ENABLE_ACCESS!=="true" || !env.JOURNEY_DB) return invalid(503,request,env);
  const auth=request.headers.get("Authorization")||"";
  const match=/^Bearer ([A-Za-z0-9._~-]{24,2048})$/.exec(auth);
  if (!match) return invalid(401,request,env);
  const hash=await sha(match[1]);
  // Atomically consume an access link once. Replays and concurrent requests cannot both succeed.
  const consumed=await env.JOURNEY_DB.prepare(
    "UPDATE journey_access_tokens SET used_at=? WHERE token_hash=? AND used_at IS NULL AND expires_at>?"
  ).bind(new Date().toISOString(),hash,new Date().toISOString()).run();
  if (consumed.meta?.changes!==1) return invalid(401,request,env);
  const order=await env.JOURNEY_DB.prepare(
    "SELECT o.purchase_order,o.stage FROM journey_access_tokens AS t JOIN journey_orders AS o ON o.id=t.order_id WHERE t.token_hash=? AND t.used_at IS NOT NULL"
  ).bind(hash).first();
  if (!order||!stages.has(order.stage)) return invalid(401,request,env);
  return response({purchaseOrder:order.purchase_order,stage:order.stage},200,request,env);
}

const sandboxApprovalSteps=[
  ["sandbox-owner-agreement-signed","Simulate owner signature","The business reviews the agreement and signs first."],
  ["sandbox-client-agreement-signed","Simulate client signatures","The client agrees to the project terms and signs the agreement and liability acknowledgment."],
  ["sandbox-agreement-approved","Approve and move to In Design","The business gives final approval and starts the design phase."]
];
const invoiceDeliveryFixtureName="Fictional Project Journey delivery test";
const invoiceDeliveryFixtureKey="sbdd-project-journey-invoice-delivery-smoke-v1";
function sandboxInvoiceDeliveryKey(env){
  const run=env.JOURNEY_SANDBOX_INVOICE_DELIVERY_RUN;
  if(run===undefined||run==="")return invoiceDeliveryFixtureKey;
  if(!/^[a-z0-9-]{1,32}$/.test(run))throw Error("Invalid sandbox invoice delivery run");
  return invoiceDeliveryFixtureKey+":"+run;
}
const sandboxFullRehearsal=env=>env.JOURNEY_SANDBOX_INVOICE_DELIVERY_RUN?.startsWith("full-")===true;
async function sandboxApprovalFixture(env,delivery=false) {
  const fingerprint=await sha(delivery?sandboxInvoiceDeliveryKey(env):"sbdd-project-journey-asana-smoke-v1");
  const order=await loadJourneyOrder(env.JOURNEY_DB,fingerprint);
  const name=delivery?invoiceDeliveryFixtureName:"Fictional Project Journey test";
  return order?.client_email===sandboxFixtureEmail&&order.client_name===name?order:null;
}
async function sandboxSection4Status(env,po,freshProof) {
  if(!env.JOURNEY_DB||env.JOURNEY_ENABLE_PRIVATE_TEST!=="true"||
     env.JOURNEY_ENABLE_INTAKE!=="false"||env.JOURNEY_ENABLE_OUTBOUND!=="false"||
     env.JOURNEY_PAYPAL_ENVIRONMENT!=="sandbox"||!po)
    return {available:false,reason:"unavailable"};
  const order=await sandboxApprovalFixture(env,po!==env.JOURNEY_START_PROJECT_SMOKE_PO);
  if(order?.purchase_order!==po)return {available:false,reason:"unavailable"};
  const db=env.JOURNEY_DB;
  const invoice=await db.prepare(
    "SELECT invoice_id,revision,expected_cents,settled_at,verified_tip_cents,transaction_refs FROM journey_payment_invoices "+
    "WHERE order_id=? AND purchase_order=? AND phase='final' ORDER BY revision DESC LIMIT 1"
  ).bind(order.id,po).first();
  if(!invoice?.settled_at)return {available:false,reason:"awaiting-payment"};
  const delivery=await db.prepare(
    "SELECT d.resend_email_id,d.resend_event_id FROM journey_invoice_delivery_evidence d "+
    "JOIN journey_provider_events e ON e.event_id=d.resend_event_id AND e.order_id=d.order_id "+
    "WHERE d.invoice_id=? AND d.order_id=? AND e.provider='resend' "+
    "AND e.event_type=? AND e.outcome='verified' AND d.delivered_at IS NOT NULL"
  ).bind(invoice.invoice_id,order.id,sandboxInvoiceDeliveredEvent).first();
  if(!delivery)return {available:false,reason:"awaiting-delivery"};
  const hold=await db.prepare(
    "SELECT 1 FROM journey_provider_events WHERE order_id=? AND provider='paypal' AND outcome='review' "+
    "AND (event_type='INVOICING.INVOICE.REFUNDED' OR event_type LIKE 'CUSTOMER.DISPUTE.%') "+
    "UNION ALL SELECT 1 FROM journey_verified_payment_adjustments WHERE order_id=? AND invoice_id=? LIMIT 1"
  ).bind(order.id,order.id,invoice.invoice_id).first();
  if(hold)return {available:false,reason:"payment-review"};
  const {results:payments}=await db.prepare(
    "SELECT transaction_id,amount_cents FROM journey_verified_payment_ledger WHERE order_id=? "+
    "AND invoice_id=? AND provider='paypal' AND currency='USD' AND verification_source='paypal-invoice-verified' "+
    "ORDER BY transaction_id"
  ).bind(order.id,invoice.invoice_id).all();
  const gross=payments.reduce((total,payment)=>total+payment.amount_cents,0);
  if(!payments.length||gross-invoice.verified_tip_cents!==invoice.expected_cents)
    return {available:false,reason:"awaiting-payment"};
  const transactionIds=payments.map(payment=>payment.transaction_id);
  let registered;
  try{registered=JSON.parse(invoice.transaction_refs||"null");}catch{}
  if(!Array.isArray(registered)||JSON.stringify(registered.sort())!==JSON.stringify(transactionIds))
    return {available:false,reason:"payment-review"};

  // Seal the independently authenticated provider evidence, without relying on clocks shared by providers.
  const digest=await sha(JSON.stringify([
    "sandbox-section-4-evidence-v1",po,invoice.revision,invoice.invoice_id,"USD",
    invoice.expected_cents,invoice.verified_tip_cents,delivery.resend_email_id,delivery.resend_event_id,
    payments.map(payment=>[payment.transaction_id,payment.amount_cents])
  ]));
  const evidenceId="sandbox-section-4-evidence-v1-"+invoice.invoice_id;
  if(freshProof){
    const amounts=new Map(freshProof.entries.map(entry=>[entry.transactionId,entry.amountCents]));
    if(freshProof.invoiceId!==invoice.invoice_id||freshProof.purchaseOrder!==po||
       freshProof.tipCents!==invoice.verified_tip_cents||amounts.size!==payments.length||
       payments.some(payment=>amounts.get(payment.transaction_id)!==payment.amount_cents))
      return {available:false,reason:"payment-review"};
    await db.prepare(
      "INSERT OR IGNORE INTO journey_events(event_id,order_id,event_type,provider_id,happened_at) "+
      "VALUES (?,?,'sandbox-section-4-evidence-sealed',?,?)"
    ).bind(evidenceId,order.id,digest,new Date().toISOString()).run();
  }
  const evidence=await db.prepare("SELECT provider_id FROM journey_events WHERE event_id=? AND order_id=? AND event_type='sandbox-section-4-evidence-sealed'")
    .bind(evidenceId,order.id).first();
  if(evidence?.provider_id!==digest)return {available:false,reason:"evidence-review"};
  return {available:true,reason:"available",invoice,evidenceHash:digest};
}

function sandboxAsanaPaidHandoff(db,orderId,invoice){
  return db.prepare(
    "SELECT a.asana_task_gid FROM sandbox_paypal_asana_links a JOIN journey_orders o "+
    "ON o.purchase_order=a.purchase_order AND o.asana_task_gid=a.asana_task_gid "+
    "WHERE o.id=? AND a.paypal_final_invoice_id=? AND a.final_balance_expected_cents=? "+
    "AND a.final_status='verified_paid'"
  ).bind(orderId,invoice.invoice_id,invoice.expected_cents).first();
}

async function syncSandboxCopyrightReviewToAsana(env,order,invoice){
  const db=env.JOURNEY_DB, po=order.purchase_order, project=env.ASANA_INTAKE_PROJECT_GID;
  const assignee=env.JOURNEY_SANDBOX_ASANA_REVIEW_OWNER_GID;
  if(!env.ASANA_PAT||![project,env.JOURNEY_ASANA_SMOKE_WORKSPACE_GID,env.JOURNEY_ASANA_SMOKE_SECTION_GID,assignee]
     .every(gid=>/^\d+$/.test(gid||"")))return false;
  if(await sandboxAsanaPaidHandoff(db,order.id,invoice))return true;

  const now=new Date().toISOString(), sandboxOrder={...order,sandboxFixture:true};
  const parent=await ensureJourneyAsanaTask(env,sandboxOrder,now);
  if(!/^\d+$/.test(parent||""))return false;
  const base="https://app.asana.com/api/1.0/tasks/";
  const headers={"Authorization":"Bearer "+env.ASANA_PAT,"Content-Type":"application/json"};
  const parentResponse=await fetch(base+parent+"?opt_fields=gid,name,memberships.project.gid",{
    headers,signal:AbortSignal.timeout(5000)
  });
  if(!parentResponse.ok)return false;
  const parentTask=(await parentResponse.json()).data;
  if(parentTask?.gid!==parent||parentTask.name!==asanaOrderTaskName(sandboxOrder)||
     !parentTask.memberships?.some(membership=>membership.project?.gid===project))return false;

  const path=base+parent+"/subtasks";
  const title="[SANDBOX TEST] Review copyright transfer | "+po;
  const notes="Verified final invoice "+invoice.invoice_id+" for "+po+
    ". Review the draft privately before client signing. https://"+resendSandboxHost+
    "/__private/agreement-form?kind=section_4&po="+encodeURIComponent(po);
  let review=await findAsanaTask(env,new URL(path),title,notes,assignee);
  if(!review){
    const attempt="sandbox-copyright-review-asana-"+po+"-v"+invoice.revision;
    const claim=await db.prepare(
      "INSERT OR IGNORE INTO journey_events(event_id,order_id,event_type,happened_at) VALUES (?,?,'sandbox-copyright-review-asana-attempt',?)"
    ).bind(attempt,order.id,now).run();
    if(claim.meta?.changes!==1)return false;
    // After a timeout, later runs only reconcile the task that may already exist.
    const created=await fetch(path,{
      method:"POST",headers,body:JSON.stringify({data:{name:title,notes,assignee}}),signal:AbortSignal.timeout(10000)
    });
    if(!created.ok){
      if([400,401,403,404,422,429].includes(created.status)){
        await db.prepare("DELETE FROM journey_events WHERE event_id=? AND order_id=?").bind(attempt,order.id).run();
      }
      return false;
    }
    const createdTask=(await created.json()).data;
    review=await findAsanaTask(env,new URL(path),title,notes,assignee);
    if(!review||review!==createdTask?.gid)return false;
  }

  const current=await sandboxSection4Status(env,po);
  if(!current.available||current.invoice.invoice_id!==invoice.invoice_id)return false;
  await db.prepare(
    "INSERT INTO sandbox_paypal_asana_links(purchase_order,asana_task_gid,asana_project_gid,project_total_cents,"+
      "deposit_expected_cents,final_balance_expected_cents,paypal_final_invoice_id,final_status,created_at,updated_at) "+
      "VALUES (?,?,?,?,0,?,?,'verified_paid',?,?) ON CONFLICT(purchase_order) DO UPDATE SET "+
      "paypal_final_invoice_id=excluded.paypal_final_invoice_id,final_status='verified_paid',updated_at=excluded.updated_at "+
      "WHERE asana_task_gid=excluded.asana_task_gid AND asana_project_gid=excluded.asana_project_gid "+
      "AND final_balance_expected_cents=excluded.final_balance_expected_cents "+
      "AND (paypal_final_invoice_id IS NULL OR paypal_final_invoice_id=excluded.paypal_final_invoice_id)"
  ).bind(po,parent,project,invoice.expected_cents,invoice.expected_cents,invoice.invoice_id,now,now).run();
  return !!await sandboxAsanaPaidHandoff(db,order.id,invoice);
}

async function ownerCreateSandboxDeliveryFixture(request,env,url) {
  if(!resendSmokeEnabled(request,env)||env.JOURNEY_PAYPAL_ENVIRONMENT!=="sandbox"||
     !env.JOURNEY_DB)return invalid(404,request,env);
  const db=env.JOURNEY_DB;
  const fixtureKey=sandboxInvoiceDeliveryKey(env);
  const full=sandboxFullRehearsal(env);
  const scope="invoice-delivery-fixture:"+fixtureKey;
  const existing=await sandboxApprovalFixture(env,true);
  if(request.method==="GET"){
    const csrf=await sandboxOwnerFormToken(request,env,undefined,scope);
    if(!csrf)return invalid(503,request,env);
    return response({purchaseOrder:existing?.purchase_order||null,ready:existing?.stage==="invoice",...(full?{full:true}:{}),csrf},200,request,env);
  }
  if(request.method!=="POST")return providerResponse(405);
  if(request.headers.get("Origin")!==url.origin)return invalid(403,request,env);
  const form=await readJson(request,200);
  if(!form||Object.keys(form).length!==1||!await sandboxOwnerFormToken(request,env,form.csrf,scope))
    return invalid(403,request,env);
  let sourceDraft;
  if(!full){
    const source=await sandboxApprovalFixture(env);
    if(!source?.purchase_order)return invalid(409,request,env);
    sourceDraft=await db.prepare(
      "SELECT snapshot_json FROM journey_sandbox_invoice_reviews WHERE order_id=? AND purchase_order=?"
    ).bind(source.id,source.purchase_order).first();
    if(!sourceDraft)return invalid(409,request,env);
  }
  const now=new Date().toISOString();
  const fingerprint=await sha(fixtureKey);
  await db.prepare(
    "INSERT OR IGNORE INTO journey_orders(submission_key,client_name,client_email,client_email_normalized,"+
    "service,description,created_at,updated_at,requested_work) VALUES(?,?,?,?,?,?,?,?,?)"
  ).bind(fingerprint,invoiceDeliveryFixtureName,sandboxFixtureEmail,sandboxFixtureEmail,
    full?"Fictional website design":"Sandbox final invoice delivery",
    full?"Fictional request to rehearse Project Journey from Stage 1.":"Rehearsal using the previously approved fictional invoice scope.",
    now,now,"[]").run();
  const order=await ensureJourneyPurchaseOrder(db,await sandboxApprovalFixture(env,true));
  if(!order?.purchase_order)return invalid(503,request,env);
  if(full)return response({purchaseOrder:order.purchase_order,ready:order.stage==="invoice",full:true},200,request,env);
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO journey_sandbox_invoice_reviews(order_id,purchase_order,snapshot_json,created_at) VALUES(?,?,?,?)")
      .bind(order.id,order.purchase_order,sourceDraft.snapshot_json,now),
    db.prepare("UPDATE journey_orders SET stage='invoice',updated_at=? WHERE id=? AND stage='request'")
      .bind(now,order.id)
  ]);
  return response({purchaseOrder:order.purchase_order,ready:true},200,request,env);
}
async function sandboxMilestones(db,orderId) {
  const {results}=await db.prepare(
    "SELECT event_type,MIN(happened_at) AS happened_at FROM journey_events WHERE order_id=? "+
    "AND event_type IN ('project-started','agreement-drafts-prepared',?,?,?) GROUP BY event_type"
  ).bind(orderId,...sandboxApprovalSteps.map(([event])=>event)).all();
  return new Map((results||[]).map(row=>[row.event_type,row.happened_at]));
}
async function ownerSandboxApproval(request,env,url) {
  if(!env.JOURNEY_DB||env.JOURNEY_ENABLE_AGREEMENT_DRAFTS!=="true"||
     env.JOURNEY_ENABLE_OUTBOUND!=="false"||env.JOURNEY_ENABLE_ASANA!=="false"||
     env.JOURNEY_ENABLE_WEBHOOKS!=="false")return invalid(404,request,env);
  const full=url.searchParams.get("run")==="delivery";
  if(full&&(!sandboxFullRehearsal(env)||!resendSmokeEnabled(request,env)))return invalid(404,request,env);
  const scope=full?"agreement-approval:"+sandboxInvoiceDeliveryKey(env):"agreement-approval";
  const db=env.JOURNEY_DB;
  const order=await sandboxApprovalFixture(env,full);
  const allowedStages=full?["request","agreement","design","invoice"]:["agreement","design"];
  if(!order?.purchase_order||!allowedStages.includes(order.stage))return invalid(404,request,env);
  const {draft_count}=await db.prepare(
    "SELECT COUNT(DISTINCT template_id) AS draft_count FROM journey_agreement_drafts "+
    "WHERE order_id=? AND revision=1 AND template_id IN ('customer-agreement','liability-acknowledgment')"
  ).bind(order.id).first();
  const milestones=await sandboxMilestones(db,order.id);
  const startNeeded=full&&(order.stage==="request"||
    (order.stage==="agreement"&&(draft_count!==2||!milestones.has("agreement-drafts-prepared"))));
  const next=sandboxApprovalSteps.find(([event])=>!milestones.has(event));
  if(request.method==="POST"){
    if(request.headers.get("Origin")!==url.origin)return invalid(403,request,env);
    const form=await readJson(request,400);
    if(!form||!await sandboxOwnerFormToken(request,env,form.csrf,scope))
      return invalid(403,request,env);
    if(full&&form.step==="start-agreement"){
      if(!startNeeded)return response({stage:order.stage},200,request,env);
      const started=await startJourneyProject(db,order,new Date().toISOString(),true);
      return started?response({stage:started.stage},200,request,env):invalid(409,request,env);
    }
    const step=sandboxApprovalSteps.find(([event])=>event===form.step);
    if(!step)return invalid(400,request,env);
    if(milestones.has(step[0]))return response({stage:order.stage},200,request,env);
    if(draft_count!==2||!milestones.has("agreement-drafts-prepared")||step!==next||order.stage!=="agreement")
      return invalid(409,request,env);
    const now=new Date().toISOString();
    const statements=[db.prepare(
      "INSERT OR IGNORE INTO journey_events(event_id,order_id,event_type,happened_at) VALUES(?,?,?,?)"
    ).bind(step[0]+"-"+order.purchase_order,order.id,step[0],now)];
    if(step===sandboxApprovalSteps.at(-1))statements.push(db.prepare(
      "UPDATE journey_orders SET stage='design',updated_at=? WHERE id=? AND stage='agreement'"
    ).bind(now,order.id));
    await db.batch(statements);
    return response({stage:step===sandboxApprovalSteps.at(-1)?"design":"agreement"},200,request,env);
  }
  if(request.method!=="GET")return providerResponse(405);
  const csrf=await sandboxOwnerFormToken(request,env,undefined,scope);
  if(!csrf)return invalid(503,request,env);
  return response({purchaseOrder:order.purchase_order,stage:order.stage,
    steps:sandboxApprovalSteps.map(([event,label])=>({label,done:milestones.has(event)})),
    next:startNeeded?{step:"start-agreement",label:"Start agreement review"}:
      next&&draft_count===2&&milestones.has("agreement-drafts-prepared")&&order.stage==="agreement"?
      {step:next[0],label:next[1]}:null,csrf},200,request,env);
}

async function ownerSandboxInvoiceReview(request,env,url) {
  if(!env.JOURNEY_DB||env.JOURNEY_ENABLE_OUTBOUND!=="false"||
     env.JOURNEY_ENABLE_ASANA!=="false"||env.JOURNEY_ENABLE_WEBHOOKS!=="false"||
     env.JOURNEY_ENABLE_INVOICE_DRAFTS!=="false")return invalid(404,request,env);
  const full=url.searchParams.get("run")==="delivery";
  if(full&&(!sandboxFullRehearsal(env)||!resendSmokeEnabled(request,env)))return invalid(404,request,env);
  const scope=full?"invoice-review:"+sandboxInvoiceDeliveryKey(env):"invoice-review";
  const db=env.JOURNEY_DB;
  const order=await sandboxApprovalFixture(env,full);
  if(!order?.purchase_order)return invalid(404,request,env);
  const milestones=await sandboxMilestones(db,order.id);
  const saved=await db.prepare(
    "SELECT snapshot_json FROM journey_sandbox_invoice_reviews WHERE order_id=? AND purchase_order=?"
  ).bind(order.id,order.purchase_order).first();
  const ready=order.stage==="design"&&sandboxApprovalSteps.every(([event])=>milestones.has(event));
  // These amounts are rehearsal data. The real quote and PayPal tables stay untouched.
  const lines=[
    {name:"Agreed website design",kind:"Agreed scope",quantity:1,unitCents:85000},
    {name:"Additional design revision — 1 hour",kind:"Approved extra work",quantity:1,unitCents:6500}
  ];
  const snapshot={currency:"USD",lines,totalCents:lines.reduce((sum,line)=>sum+line.quantity*line.unitCents,0),
    excluded:["Extra page requested after approval — awaiting agreement"]};
  if(request.method==="POST"){
    if(request.headers.get("Origin")!==url.origin)return invalid(403,request,env);
    const input=await readJson(request,200);
    if(!input||Object.keys(input).length!==1||
       !await sandboxOwnerFormToken(request,env,input.csrf,scope))
      return invalid(403,request,env);
    if(saved&&order.stage==="invoice")return response({stage:"invoice"},200,request,env);
    if(!ready||saved)return invalid(409,request,env);
    const now=new Date().toISOString();
    const results=await db.batch([
      db.prepare(
        "INSERT OR IGNORE INTO journey_sandbox_invoice_reviews(order_id,purchase_order,snapshot_json,created_at) "+
        "SELECT id,purchase_order,?,? FROM journey_orders WHERE id=? AND purchase_order=? AND stage='design'"
      ).bind(JSON.stringify(snapshot),now,order.id,order.purchase_order),
      db.prepare(
        "UPDATE journey_orders SET stage='invoice',updated_at=? WHERE id=? AND stage='design' "+
        "AND EXISTS (SELECT 1 FROM journey_sandbox_invoice_reviews WHERE order_id=journey_orders.id AND purchase_order=journey_orders.purchase_order)"
      ).bind(now,order.id)
    ]);
    if(results[1]?.meta?.changes!==1){
      const stage=await db.prepare("SELECT stage FROM journey_orders WHERE id=?").bind(order.id).first();
      if(stage?.stage!=="invoice")return invalid(409,request,env);
    }
    return response({stage:"invoice"},200,request,env);
  }
  if(request.method!=="GET")return providerResponse(405);
  const csrf=await sandboxOwnerFormToken(request,env,undefined,scope);
  if(!csrf)return invalid(503,request,env);
  return response({purchaseOrder:order.purchase_order,stage:order.stage,ready:ready&&!saved,
    draft:saved?JSON.parse(saved.snapshot_json):ready?snapshot:null,saved:!!saved,csrf},200,request,env);
}

const sandboxInvoicingUrl="https://api-m.sandbox.paypal.com/v2/invoicing/invoices";
class SandboxPayPalError extends Error {
  constructor(checkpoint,providerStatus,providerCode){
    super(checkpoint);
    this.checkpoint=checkpoint;
    this.providerStatus=providerStatus;
    this.providerCode=providerCode;
  }
}
async function sandboxPayPalFailure(checkpoint,reply) {
  const body=await reply.json().catch(()=>null);
  const code=[body?.details?.[0]?.issue,body?.name,body?.error]
    .find(value=>typeof value==="string"&&/^[A-Z0-9_-]{2,80}$/i.test(value));
  return new SandboxPayPalError(checkpoint,reply.status,code);
}
async function sandboxPayPalRequest(url,options,checkpoint) {
  let reply;
  try{reply=await fetch(url,{...options,redirect:"manual",signal:AbortSignal.timeout(12000)});}
  catch(error){
    const code=error?.name==="TimeoutError"||error?.name==="AbortError"?"TIMEOUT":"NETWORK_ERROR";
    throw new SandboxPayPalError(checkpoint,undefined,code);
  }
  if(!reply.ok)throw await sandboxPayPalFailure(checkpoint,reply);
  return reply;
}
async function sandboxPayPalJson(reply,checkpoint) {
  const data=await reply.json().catch(()=>null);
  if(!data||typeof data!=="object"||Array.isArray(data))
    throw new SandboxPayPalError(checkpoint,reply.status,"INVALID_RESPONSE");
  return data;
}
function sandboxPayerLink(value) {
  try{
    const url=new URL(value);
    return ["https://www.sandbox.paypal.com","https://sandbox.paypal.com"].includes(url.origin)&&
      (url.pathname.startsWith("/invoice/p/")||url.pathname.startsWith("/invoice/view/"))&&
      !url.username&&!url.password?url.href:null;
  }catch{return null;}
}
async function sandboxProviderInvoice(invoiceId,headers,order,expectedCents) {
  const checkpoint="reading invoice details";
  const reply=await sandboxPayPalRequest(sandboxInvoicingUrl+"/"+invoiceId,{headers},checkpoint);
  const invoice=await sandboxPayPalJson(reply,checkpoint);
  if(invoice.id!==invoiceId||invoice.detail?.reference!==order.purchase_order)
    throw new SandboxPayPalError("matching the invoice to the PO");
  if(!matchPayPalInvoiceAmounts(invoice,expectedCents))
    throw new SandboxPayPalError("matching the invoice total");
  if(invoice.primary_recipients?.length!==1||
     invoice.primary_recipients[0]?.billing_info?.email_address!==sandboxFixtureEmail)
    throw new SandboxPayPalError("matching the fictional recipient");
  return invoice;
}
async function recoverSandboxProviderInvoice(headers,order,expectedCents,invoiceNumber=null) {
  let count,invoices;
  try{
    const checkpoint=invoiceNumber?"searching by the Sandbox invoice number":"searching by purchase order";
    const criteria=invoiceNumber?{invoice_number:invoiceNumber}:{reference:order.purchase_order};
    const reply=await sandboxPayPalRequest("https://api-m.sandbox.paypal.com/v2/invoicing/search-invoices?page_size=2&total_required=true",{
      method:"POST",headers,body:JSON.stringify(criteria)
    },checkpoint);
    const result=await sandboxPayPalJson(reply,checkpoint);
    count=result.total_items;
    invoices=result.items;
    if(!Number.isInteger(count))
      throw new SandboxPayPalError(checkpoint,reply.status,"MISSING_RESULT_COUNT");
  }catch(error){
    if(!(error instanceof SandboxPayPalError))throw error;
    // PayPal also exposes a separate list endpoint. Use a summary only when
    // it explicitly matches the PO, then verify the full invoice below.
    const checkpoint="listing Sandbox invoices";
    const reply=await sandboxPayPalRequest(sandboxInvoicingUrl+"?page=1&page_size=100&total_required=true",{headers},checkpoint);
    const listed=await sandboxPayPalJson(reply,checkpoint);
    if(!Array.isArray(listed.items)||!Number.isInteger(listed.total_items))
      throw new SandboxPayPalError(checkpoint,reply.status,"INVALID_INVOICE_LIST");
    const number=item=>item?.detail?.invoice_number??item?.invoice_number;
    invoices=listed.items.filter(item=>invoiceNumber?number(item)===invoiceNumber:
      item?.detail?.reference===order.purchase_order);
    count=invoices.length;
    if(count===0&&(listed.total_items!==listed.items.length||
       listed.items.some(item=>typeof (invoiceNumber?number(item):item?.detail?.reference)!=="string")))throw error;
  }
  if(count===0&&(invoices===undefined||(Array.isArray(invoices)&&invoices.length===0)))
    return {status:"not-found"};
  if(count!==1||!Array.isArray(invoices)||invoices.length!==1||!paymentInvoiceId.test(invoices[0]?.id||""))
    return {status:"review-required"};
  const invoice=await sandboxProviderInvoice(invoices[0].id,headers,order,expectedCents);
  if(invoiceNumber&&invoice.detail?.invoice_number!==invoiceNumber)return {status:"review-required"};
  if(!["DRAFT","SENT","UNPAID","PAID","PARTIALLY_PAID","PAYMENT_PENDING"].includes(invoice.status))
    return {status:"review-required"};
  return {status:"recovered",invoice};
}
function sandboxCreatedInvoiceId(reply,body) {
  if(paymentInvoiceId.test(body?.id||""))return body.id;
  const links=Array.isArray(body?.links)?body.links.filter(link=>link?.rel==="self").map(link=>link.href):[];
  for(const value of [reply.headers.get("Location"),body?.href,...links]){
    if(typeof value!=="string")continue;
    try{
      const link=new URL(value,sandboxInvoicingUrl);
      if(!["https://api-m.sandbox.paypal.com","https://api.sandbox.paypal.com"].includes(link.origin))continue;
      const id=link.pathname.split("/").filter(Boolean).at(-1);
      if(paymentInvoiceId.test(id||""))return id;
    }catch{}
  }
  return null;
}
async function registerSandboxProviderInvoice(db,order,invoice,expectedCents) {
  await db.prepare(
    "INSERT OR IGNORE INTO journey_payment_invoices(invoice_id,order_id,purchase_order,revision,phase,expected_cents,created_at) "+
    "VALUES(?,?,?,1,'final',?,?)"
  ).bind(invoice.id,order.id,order.purchase_order,expectedCents,new Date().toISOString()).run();
  const payment=await db.prepare(
    "SELECT invoice_id,order_id,purchase_order,expected_cents,settled_at FROM journey_payment_invoices "+
    "WHERE order_id=? AND purchase_order=? AND revision=1 AND phase='final'"
  ).bind(order.id,order.purchase_order).first();
  if(payment?.invoice_id!==invoice.id||payment.expected_cents!==expectedCents)
    throw Error("PayPal invoice registration conflict");
  return payment;
}
async function sandboxInvoiceDelivery(env,order,payment,invoice,link) {
  const db=env.JOURNEY_DB;
  const existing=await db.prepare(
    "SELECT delivered_at FROM journey_invoice_delivery_evidence WHERE order_id=? AND invoice_id=?"
  ).bind(order.id,payment.invoice_id).first();
  if(existing)return existing.delivered_at?"delivered":"delivery-pending";
  if(!["SENT","UNPAID"].includes(invoice.status)||payment.settled_at)
    return "prepayment-delivery-unavailable";
  const sentAt=new Date().toISOString();
  const eventId="sandbox-invoice-notice-"+payment.invoice_id;
  const claim=await db.prepare(
    "INSERT OR IGNORE INTO journey_events(event_id,order_id,event_type,happened_at) VALUES(?,?,?,?)"
  ).bind(eventId,order.id,"sandbox-invoice-notice-attempt",sentAt).run();
  if(claim.meta?.changes!==1)return "delivery-review-required";
  const emailId=await emailViaResend(env,resendSmokeRecipient,sandboxInvoiceSubjectPrefix+order.purchase_order,
    "<p>Fictional final invoice for "+escapeHtml(order.purchase_order)+".</p>"+
    '<p><a href="'+escapeHtml(link)+'">Open PayPal Sandbox invoice</a></p>',
    eventId,true);
  if(typeof emailId!=="string"||!/^[a-f0-9-]{36}$/i.test(emailId))
    throw new SandboxPayPalError("recording the Resend test invoice message");
  await db.prepare(
    "INSERT INTO journey_invoice_delivery_evidence(invoice_id,order_id,resend_email_id,sent_at,sandbox_payer_url) "+
    "VALUES(?,?,?,?,?)"
  ).bind(payment.invoice_id,order.id,emailId,sentAt,link).run();
  return "delivery-pending";
}

async function sendSandboxPaymentNotice(env,order,invoice){
  const db=env.JOURNEY_DB, po=order.purchase_order;
  const attempt="sandbox-paid-notice-"+invoice.invoice_id;
  const accepted=attempt+"-accepted";
  if(await db.prepare("SELECT 1 FROM journey_events WHERE event_id=? AND order_id=?").bind(accepted,order.id).first())
    return true;
  const now=new Date().toISOString();
  const claim=await db.prepare(
    "INSERT OR IGNORE INTO journey_events(event_id,order_id,event_type,happened_at) VALUES (?,?,'sandbox-payment-notice-attempt',?)"
  ).bind(attempt,order.id,now).run();
  if(claim.meta?.changes!==1)return false;
  const emailId=await emailViaResend(env,resendSmokeRecipient,sandboxPaidSubjectPrefix+po,
    "<p>The full final payment was verified for fictional PO "+escapeHtml(po)+".</p>",attempt,true);
  if(!/^[a-f0-9-]{36}$/i.test(emailId||""))return false;
  await db.prepare(
    "INSERT INTO journey_events(event_id,order_id,event_type,provider_id,happened_at) VALUES (?,?,'sandbox-payment-notice-accepted',?,?)"
  ).bind(accepted,order.id,emailId,now).run();
  return true;
}
async function ownerSandboxPayPalTest(request,env,url) {
  if(!env.JOURNEY_DB||env.JOURNEY_PAYPAL_ENVIRONMENT!=="sandbox"||
     env.JOURNEY_ENABLE_OUTBOUND!=="false"||env.JOURNEY_ENABLE_WEBHOOKS!=="false"||
     env.JOURNEY_ENABLE_INVOICE_DRAFTS!=="false")return invalid(404,request,env);
  const deliveryRun=url.searchParams.get("run")==="delivery";
  if(deliveryRun&&!resendSmokeEnabled(request,env))return invalid(404,request,env);
  const scope=deliveryRun?"paypal-test:"+sandboxInvoiceDeliveryKey(env):"paypal-test";
  const db=env.JOURNEY_DB,order=await sandboxApprovalFixture(env,deliveryRun);
  if(order?.stage!=="invoice")return invalid(409,request,env);
  const review=await db.prepare(
    "SELECT snapshot_json,created_at FROM journey_sandbox_invoice_reviews WHERE order_id=? AND purchase_order=?"
  ).bind(order.id,order.purchase_order).first();
  if(!review)return invalid(409,request,env);
  const snapshot=JSON.parse(review.snapshot_json),po=order.purchase_order;
  let payment=await db.prepare(
    "SELECT invoice_id,order_id,purchase_order,expected_cents,settled_at FROM journey_payment_invoices "+
    "WHERE order_id=? AND purchase_order=? AND revision=1 AND phase='final'"
  ).bind(order.id,po).first();
  if(payment&&(payment.expected_cents!==snapshot.totalCents||!paymentInvoiceId.test(payment.invoice_id)))
    return invalid(409,request,env);
  const actionId="sandbox-paypal-create-"+po;
  const retryId="sandbox-paypal-retry-"+po;
  if(request.method==="GET"){
    const attempt=await db.prepare("SELECT 1 FROM journey_events WHERE event_id=?").bind(actionId).first();
    const csrf=await sandboxOwnerFormToken(request,env,undefined,scope);
    if(!csrf)return invalid(503,request,env);
    const delivery=deliveryRun&&payment?await db.prepare(
      "SELECT delivered_at FROM journey_invoice_delivery_evidence WHERE order_id=? AND invoice_id=?"
    ).bind(order.id,payment.invoice_id).first():null;
    return response({csrf,invoiceId:payment?.invoice_id||null,verified:!!payment?.settled_at,
      reviewRequired:!!attempt&&!payment,...(deliveryRun?{delivered:!!delivery?.delivered_at}: {})},200,request,env);
  }
  if(request.method!=="POST")return providerResponse(405);
  if(request.headers.get("Origin")!==url.origin)return invalid(403,request,env);
  const input=await readJson(request,300);
  if(!input||Object.keys(input).length!==2||!["publish","verify","recover","retry"].includes(input.action)||
     !await sandboxOwnerFormToken(request,env,input.csrf,scope))
    return invalid(403,request,env);
  if(input.action==="verify"&&!payment)return invalid(409,request,env);
  if(deliveryRun&&input.action==="verify"){
    const delivery=await db.prepare(
      "SELECT delivered_at FROM journey_invoice_delivery_evidence WHERE order_id=? AND invoice_id=?"
    ).bind(order.id,payment.invoice_id).first();
    if(!delivery?.delivered_at)return response({status:"delivery-pending"},200,request,env);
  }
  let token;
  try{token=await paypalAuth(env);}catch{throw new SandboxPayPalError("authenticating to PayPal Sandbox");}
  const headers={"Authorization":"Bearer "+token,"Content-Type":"application/json"};
  if(input.action==="recover"||input.action==="retry"){
    if(payment)return response({status:"recovered",invoiceId:payment.invoice_id},200,request,env);
    const attempt=await db.prepare("SELECT happened_at FROM journey_events WHERE event_id=?").bind(actionId).first();
    if(!attempt)return invalid(409,request,env);
    const retried=await db.prepare("SELECT 1 FROM journey_events WHERE event_id=?").bind(retryId).first();
    let match=await recoverSandboxProviderInvoice(headers,order,snapshot.totalCents,retried?"SBX-"+po:null);
    if(retried&&match.status==="not-found")
      match=await recoverSandboxProviderInvoice(headers,order,snapshot.totalCents);
    if(match.status==="recovered"){
      try{payment=await registerSandboxProviderInvoice(db,order,match.invoice,snapshot.totalCents);}
      catch{throw new SandboxPayPalError("saving the matching invoice to Cloudflare");}
      return response({status:"recovered",invoiceId:payment.invoice_id},200,request,env);
    }
    if(match.status!=="not-found")return response({status:match.status},200,request,env);
    if(retried)return response({status:"retry-exhausted"},200,request,env);
    const elapsed=Date.now()-Date.parse(attempt.happened_at);
    const retryAvailable=Number.isFinite(elapsed)&&elapsed>=60000;
    if(input.action==="recover"||!retryAvailable)
      return response({status:"not-found",retryAvailable},200,request,env);
  }
  if(!payment){
    const approvedQuote={quoteId:"sandbox-review-"+po,purchaseOrder:po,approvalStatus:"approved",
      ownerApprovedAt:review.created_at,revision:1,phase:"final",currency:snapshot.currency,
      expectedCents:snapshot.totalCents,lines:snapshot.lines};
    const draft=paypalDraftFromApprovedQuote({order,approvedQuote});
    const now=new Date().toISOString();
    // Let PayPal set today's invoice date. A UTC date can be tomorrow for the seller.
    const retrying=input.action==="retry";
    if(retrying)draft.payload.detail.invoice_number="SBX-"+po;
    // An initial attempt and a single retry are claimed separately. A retry
    // reaches this point only after an authenticated provider lookup was empty.
    const claim=await db.prepare(
      "INSERT OR IGNORE INTO journey_events(event_id,order_id,event_type,happened_at) VALUES(?,?,?,?)"
    ).bind(retrying?retryId:actionId,order.id,retrying?"sandbox-paypal-retry-attempt":"sandbox-paypal-create-attempt",now).run();
    if(claim.meta?.changes!==1)return response({status:"review-required"},409,request,env);
    const created=await sandboxPayPalRequest(sandboxInvoicingUrl,{method:"POST",
      headers:{...headers,"PayPal-Request-Id":(retrying?"sbd-retry-":"sbd-final-")+po},
      body:JSON.stringify(draft.payload)
    },"creating the invoice draft");
    if(created.status!==201)throw await sandboxPayPalFailure("creating the invoice draft",created);
    const body=await created.json().catch(()=>null);
    const invoiceId=sandboxCreatedInvoiceId(created,body);
    let invoice;
    if(invoiceId)invoice=await sandboxProviderInvoice(invoiceId,headers,order,draft.expectedCents);
    else {
      const found=await recoverSandboxProviderInvoice(headers,order,draft.expectedCents,retrying?"SBX-"+po:null);
      if(found.status!=="recovered")throw new SandboxPayPalError("reading the newly assigned invoice ID");
      invoice=found.invoice;
    }
    if(invoice.status!=="DRAFT")throw Error("Expected a PayPal draft");
    try{payment=await registerSandboxProviderInvoice(db,order,invoice,draft.expectedCents);}
    catch{throw new SandboxPayPalError("saving the new test invoice to Cloudflare");}
    if(retrying)return response({status:"recovered",invoiceId:payment.invoice_id},200,request,env);
  }
  let invoice=await sandboxProviderInvoice(payment.invoice_id,headers,order,payment.expected_cents);
  if(input.action==="publish"){
    let publishedLink;
    if(invoice.status==="DRAFT"){
      const issueDate=invoice.detail?.invoice_date;
      const issueDay=typeof issueDate==="string"&&/^[0-9]{4}-[0-9]{2}-[0-9]{2}(?:$|T)/.test(issueDate)?issueDate.slice(0,10):null;
      if(issueDate!==undefined&&(!issueDay||issueDay>new Date().toISOString().slice(0,10)))
        throw new SandboxPayPalError("checking the invoice date",undefined,issueDay?"FUTURE_INVOICE_DATE":"INVALID_INVOICE_DATE");
      const published=await sandboxPayPalRequest(sandboxInvoicingUrl+"/"+payment.invoice_id+"/send",{
        method:"POST",headers,body:JSON.stringify({send_to_invoicer:false,send_to_recipient:false})
      },"preparing the payment link");
      const body=await published.json().catch(()=>null);
      publishedLink=sandboxPayerLink(body?.href)||sandboxPayerLink(published.headers.get("Location"));
      invoice=await sandboxProviderInvoice(payment.invoice_id,headers,order,payment.expected_cents);
    }
    let link=sandboxPayerLink(invoice.detail?.metadata?.recipient_view_url)||publishedLink;
    if(!link&&deliveryRun){
      const evidence=await db.prepare(
        "SELECT sandbox_payer_url FROM journey_invoice_delivery_evidence WHERE order_id=? AND invoice_id=?"
      ).bind(order.id,payment.invoice_id).first();
      link=sandboxPayerLink(evidence?.sandbox_payer_url);
    }
    if(!link||!["SENT","UNPAID","PAID","PARTIALLY_PAID","PAYMENT_PENDING"].includes(invoice.status)){
      const providerStatus=["DRAFT","SCHEDULED","SENT","UNPAID","CANCELLED","REFUNDED"].includes(invoice.status)?invoice.status:null;
      const issueDate=invoice.detail?.invoice_date;
      const invoiceDate=typeof issueDate==="string"&&/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(issueDate)?issueDate.slice(0,10):null;
      return response({invoiceId:payment.invoice_id,status:"awaiting-paypal",providerStatus,invoiceDate},202,request,env);
    }
    if(deliveryRun){
      const delivery=await sandboxInvoiceDelivery(env,order,payment,invoice,link);
      if(delivery!=="delivered")return response({status:delivery,invoiceId:payment.invoice_id},200,request,env);
    }
    return response({invoiceId:payment.invoice_id,link,status:"published"},200,request,env);
  }
  const proof=nativePaymentEvidence(invoice,payment);
  if(!proof){
    const providerStatus=["DRAFT","SENT","UNPAID","PAYMENT_PENDING","PARTIALLY_PAID","PAID","MARKED_AS_PAID",
      "SCHEDULED","CANCELLED","REFUNDED","PARTIALLY_REFUNDED","MARKED_AS_REFUNDED"].includes(invoice.status)?
      invoice.status:null;
    return response({status:"awaiting-payment",providerStatus},200,request,env);
  }
  if(!payment.settled_at){
    const verifiedAt=new Date().toISOString();
    await db.batch(paymentSettlementStatements(db,payment,proof,verifiedAt));
  }
  const asanaEnabled=deliveryRun&&env.JOURNEY_ENABLE_SANDBOX_COPYRIGHT_ASANA_HANDOFF==="true";
  const noticeEnabled=deliveryRun&&env.JOURNEY_ENABLE_SANDBOX_PAYMENT_VERIFIED_NOTICE==="true";
  let asanaHandoff;
  let paymentNotice;
  if(deliveryRun){
    if(asanaEnabled)asanaHandoff="pending";
    if(noticeEnabled)paymentNotice="pending";
    try{
      const release=await sandboxSection4Status(env,po,proof);
      if(release.available){
        const [asana,notice]=await Promise.allSettled([
          asanaEnabled&&syncSandboxCopyrightReviewToAsana(env,order,release.invoice),
          noticeEnabled&&sendSandboxPaymentNotice(env,order,release.invoice)
        ]);
        if(asana.status==="fulfilled"&&asana.value)asanaHandoff="confirmed";
        if(notice.status==="fulfilled"&&notice.value)paymentNotice="accepted";
      }
    }catch { /* Keep settlement intact so owner verification can reconcile the handoff later. */ }
  }
  return response({status:"payment-verified",invoiceId:payment.invoice_id,
    ...(asanaHandoff?{asanaHandoff}:{}),...(paymentNotice?{paymentNotice}:{})},200,request,env);
}

async function sandboxTrackingLookup(request,env,url) {
  if(url.hostname!==resendSandboxHost || env.JOURNEY_ENABLE_PRIVATE_TEST!=="true" ||
     env.JOURNEY_ENABLE_ASANA_SMOKE!=="true" || env.JOURNEY_ENABLE_INTAKE!=="false" ||
     !env.JOURNEY_DB)return invalid(404,request,env);
  const input=await readJson(request,200);
  const purchaseOrder=clean(input?.purchaseOrder).toUpperCase();
  if(!input||Object.keys(input).length!==1||!/^SBDD-20\d{2}-\d{7}$/.test(purchaseOrder))
    return invalid(400,request,env);
  // Existing POs contain sequential IDs. This endpoint only reads the known fictional order.
  let order=await sandboxApprovalFixture(env);
  if(order?.purchase_order!==purchaseOrder)order=await sandboxApprovalFixture(env,true);
  if(order?.purchase_order!==purchaseOrder||!stages.has(order.stage))
    return invalid(404,request,env);
  const milestones=await sandboxMilestones(env.JOURNEY_DB,order.id);
  const invoiceReview=await env.JOURNEY_DB.prepare(
    "SELECT created_at FROM journey_sandbox_invoice_reviews WHERE order_id=? AND purchase_order=?"
  ).bind(order.id,purchaseOrder).first();
  const closeout=sandboxCopyrightSigningEnabled(env)&&purchaseOrder===env.JOURNEY_SANDBOX_COPYRIGHT_PO?
    await env.JOURNEY_DB.prepare("SELECT c.notice_delivered_at,c.confirmed_at,d.opened_at FROM journey_sandbox_project_closeout c "+
      "LEFT JOIN journey_sandbox_delivery_download_evidence d ON d.order_id=c.order_id AND d.revision=c.revision "+
      "WHERE c.order_id=? AND c.notice_id IS NOT NULL ORDER BY c.revision DESC LIMIT 1").bind(order.id).first():null;
  return response({purchaseOrder,displayName:order.client_name,stage:order.stage,
    tasks:[
      {stage:"request",title:"Request received",detail:"The project request is on file and has a purchase order number.",completedAt:order.created_at},
      {stage:"agreement",title:"Agreement review started",detail:"Review the proposed work and included hours before design starts.",completedAt:milestones.get("project-started")||null},
      {stage:"agreement",title:"Prepare agreement drafts",detail:"Prepare the project agreement and liability acknowledgment for owner review.",completedAt:milestones.get("agreement-drafts-prepared")||null},
      ...sandboxApprovalSteps.map(([event,title,detail])=>({stage:"agreement",title,detail,completedAt:milestones.get(event)||null})),
      ...(invoiceReview?[{stage:"invoice",title:"Invoice review draft saved",
        detail:"The agreed work and approved extras are listed for invoice review.",completedAt:invoiceReview.created_at}]:[]),
      ...(closeout?[{stage:"delivery",title:"Delivery notice",detail:"The final files are available for download.",completedAt:closeout.notice_delivered_at},
        {stage:"delivery",title:"Download verified",detail:"The client confirmed they opened the protected package.",completedAt:closeout.opened_at},
        {stage:"completed",title:"Delivery confirmed",detail:"The owner confirmed delivery.",completedAt:closeout.confirmed_at}]:[])
    ]},200,request,env);
}

export async function sandboxTrackingPreview(request,env,assets) {
  const url=new URL(request.url);
  if(url.hostname!==resendSandboxHost||env.JOURNEY_ENABLE_PRIVATE_TEST!=="true"||
     env.JOURNEY_ENABLE_ASANA_SMOKE!=="true"||env.JOURNEY_ENABLE_INTAKE!=="false")
    return invalid(404,request,env);
  if(!await validOwnerAccessJwt(request,env))return invalid(403,request,env);
  if(url.pathname==="/__private/project-tracking/delivery-fixture"){
    try{return await ownerCreateSandboxDeliveryFixture(request,env,url);}
    catch{return invalid(503,request,env);}
  }
  if(url.pathname==="/__private/project-tracking/approval"){
    try {return await ownerSandboxApproval(request,env,url);}
    catch {return invalid(503,request,env);}
  }
  if(url.pathname==="/__private/project-tracking/invoice-review"){
    try {return await ownerSandboxInvoiceReview(request,env,url);}
    catch {return invalid(503,request,env);}
  }
  if(url.pathname==="/__private/project-tracking/paypal-test"){
    try {return await ownerSandboxPayPalTest(request,env,url);}
    catch(error){
      if(!(error instanceof SandboxPayPalError))return invalid(503,request,env);
      return response({status:"provider-check-failed",checkpoint:error.checkpoint,
        providerStatus:error.providerStatus,providerCode:error.providerCode},502,request,env);
    }
  }
  if(url.pathname==="/__private/project-tracking/section-4-status"){
    if(request.method!=="GET")return providerResponse(405);
    try{
      const deliveryRun=url.searchParams.get("run")==="delivery";
      const po=deliveryRun&&env.JOURNEY_DB?(await sandboxApprovalFixture(env,true))?.purchase_order:
        env.JOURNEY_START_PROJECT_SMOKE_PO;
      const {available,reason}=await sandboxSection4Status(env,po);
      const status={available,reason};
      return response(deliveryRun?{...status,purchaseOrder:po||null}:status,200,request,env);
    }catch{return invalid(503,request,env);}
  }
  if(url.pathname==="/__private/project-tracking/lookup"){
    if(request.method!=="POST")return providerResponse(405);
    if(request.headers.get("Origin")!==url.origin)return invalid(403,request,env);
    try {return await sandboxTrackingLookup(request,env,url);}
    catch {return invalid(503,request,env);}
  }
  if(request.method!=="GET")return providerResponse(405);
  const asset=assets.get(url.pathname);
  if(!asset)return invalid(404,request,env);
  return new Response(asset.body,{headers:{...commonHeaders,
    "Content-Type":asset.type,
    "Content-Security-Policy":"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    "Vary":"Cookie"
  }});
}

const accessJwkCache={until:0,keys:[]};
function jwtBytes(piece) {
  if (typeof piece!=="string"||!/^[A-Za-z0-9_-]+$/.test(piece)||piece.length>12000) throw Error("Invalid JWT encoding");
  const base64=piece.replace(/-/g,"+").replace(/_/g,"/");
  const binary=atob(base64.padEnd(Math.ceil(base64.length/4)*4,"="));
  return Uint8Array.from(binary,c=>c.charCodeAt(0));
}
function jwtJson(piece) {
  return JSON.parse(new TextDecoder().decode(jwtBytes(piece)));
}
async function validOwnerAccessJwt(request,env) {
  return validJourneyAccessJwt(request,env,env.JOURNEY_ACCESS_AUD,
    [env.JOURNEY_ALLOWED_OWNER_EMAIL,env.JOURNEY_SECOND_OWNER_EMAIL]);
}
async function validJourneyAccessJwt(request,env,audience,allowedEmails) {
  const token=request.headers.get("Cf-Access-Jwt-Assertion")||"";
  if (!audience||!env.JOURNEY_ACCESS_ISS||!allowedEmails.some(Boolean)||
      token.length<100||token.length>12000) return false;
  const parts=token.split(".");
  if(parts.length!==3)return false;
  try {
    const header=jwtJson(parts[0]),payload=jwtJson(parts[1]);
    if(header.alg!=="RS256"||typeof header.kid!=="string"||header.kid.length>200)return false;
    const now=Math.floor(Date.now()/1000);
    if(!Number.isInteger(payload.exp)||payload.exp<=now||
       (payload.nbf!==undefined && (!Number.isInteger(payload.nbf)||payload.nbf>now))||
       (payload.iat!==undefined && (!Number.isInteger(payload.iat)||payload.iat>now+60)))return false;
    if(payload.iss!==env.JOURNEY_ACCESS_ISS||
       !(Array.isArray(payload.aud)?payload.aud.includes(audience):payload.aud===audience)||
       typeof payload.email!=="string"||!allowedEmails.filter(Boolean).some(email=>email.toLowerCase()===payload.email.toLowerCase()))return false;
    const issuer=new URL(env.JOURNEY_ACCESS_ISS);
    if(issuer.protocol!=="https:"||issuer.pathname!=="/"||issuer.search||issuer.hash)return false;
    if(Date.now()>accessJwkCache.until){
      const certs=await fetch(issuer.origin+"/cdn-cgi/access/certs",{signal:AbortSignal.timeout(5000)});
      if(!certs.ok)return false;
      const keys=(await certs.json()).keys;
      if(!Array.isArray(keys))return false;
      accessJwkCache.keys=keys;
      accessJwkCache.until=Date.now()+60*1000;
    }
    const key=accessJwkCache.keys.find(x=>x.kid===header.kid&&x.kty==="RSA");
    if(!key)return false;
    const cryptoKey=await crypto.subtle.importKey("jwk",key,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
    return crypto.subtle.verify("RSASSA-PKCS1-v1_5",cryptoKey,jwtBytes(parts[2]),encoder.encode(parts[0]+"."+parts[1]));
  }catch{return false;}
}
async function sandboxOwnerFormToken(request,env,token,scope="resend"){
  if(!env.JOURNEY_RATE_LIMIT_SALT||env.JOURNEY_RATE_LIMIT_SALT.length<32)return false;
  const now=Math.floor(Date.now()/1000);
  const match=token===undefined?null:/^(\d{10})\.([a-f0-9]{64})$/.exec(token||"");
  if(token!==undefined&&!match)return false;
  const expiry=match?Number(match[1]):now+600;
  if(expiry<now||expiry>now+600)return false;
  const session=await sha(request.headers.get("Cf-Access-Jwt-Assertion")||"");
  const message=encoder.encode("sbdd-"+scope+"-sandbox-test-v1|"+session+"|"+expiry);
  const key=await crypto.subtle.importKey("raw",encoder.encode(env.JOURNEY_RATE_LIMIT_SALT),
    {name:"HMAC",hash:"SHA-256"},false,["sign","verify"]);
  if(match)return crypto.subtle.verify("HMAC",key,
    Uint8Array.from(match[2].match(/../g),pair=>Number.parseInt(pair,16)),message);
  return expiry+"."+hex(new Uint8Array(await crypto.subtle.sign("HMAC",key,message)));
}
async function ownerResendSmoke(request,env){
  if(!resendSmokeEnabled(request,env)||!env.JOURNEY_DB||
     !env.JOURNEY_RESEND_WEBHOOK_SECRET||!env.RESEND_API_KEY||!env.RESEND_FROM)
    return invalid(404,request,env);
  if(!(await validOwnerAccessJwt(request,env)))
    return response({error:"Cloudflare Access could not verify the owner session."},403,request,env);
  if(request.method==="POST"){
    const origin=request.headers.get("Origin"),site=request.headers.get("Sec-Fetch-Site");
    if((origin&&origin!=="null"&&origin!==new URL(request.url).origin)||
       (site&&site!=="same-origin"))
      return response({error:"Open the private sandbox page directly and run the test there."},403,request,env);
    const contentType=request.headers.get("Content-Type")?.split(";")[0];
    if(contentType!=="application/x-www-form-urlencoded"||
       Number(request.headers.get("Content-Length"))>1024)return invalid(400,request,env);
    const body=await request.text().catch(()=>"");
    if(body.length>1024||!await sandboxOwnerFormToken(request,env,new URLSearchParams(body).get("csrf")))
      return response({error:"The test form expired. Reload the private sandbox page and try again."},403,request,env);
    try{
      const date=new Date().toISOString().slice(0,10);
      const run=resendSmokeRun(env);
      const id=await emailViaResend(env,resendSmokeRecipient,resendSmokeSubject(env),
        "<p>Fictional sandbox event. No customer information.</p>",
        "journey-resend-smoke-"+(run?run+"-":"")+date,true);
      if(typeof id!=="string"||!id)
        return response({error:"Resend accepted the request but returned no test email ID."},503,request,env);
      return Response.redirect(new URL("/__private/resend-smoke?accepted=1",request.url),303);
    }catch(error){
      return response({error:error.providerStatus?"Resend rejected the simulated delivery.":
        "The sandbox Worker could not complete the request to Resend.",
        providerStatus:error.providerStatus,providerCode:error.providerCode},503,request,env);
    }
  }
  if(request.method!=="GET")return invalid(405,request,env);
  const csrf=await sandboxOwnerFormToken(request,env);
  if(!csrf)return invalid(503,request,env);
  const today=new Date().toISOString().slice(0,10);
  const delivered=await env.JOURNEY_DB.prepare(
    "SELECT 1 FROM journey_provider_events WHERE provider='resend' AND event_type=? "+
    "AND outcome='verified' AND received_at>=? LIMIT 1"
  ).bind(resendSmokeEventType(env),today+"T00:00:00.000Z").first();
  const accepted=new URL(request.url).searchParams.get("accepted")==="1";
  const status=delivered?"Signed delivery callback verified today.":
    accepted?"Resend accepted the test. Reload to check for the signed delivery callback.":"Ready for a simulated delivery.";
  const html="<!doctype html><html lang='en'><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'>"+
    "<title>Resend sandbox callback test</title><h1>Resend sandbox callback test</h1><p>"+status+"</p>"+
    "<p>Uses delivered@resend.dev and contains no customer information.</p>"+
    "<form method='post'><input type='hidden' name='csrf' value='"+csrf+"'>"+
    "<button type='submit'>Run simulated delivery</button></form></html>";
  return new Response(html,{headers:{...commonHeaders,"Content-Type":"text/html; charset=utf-8",
    "Referrer-Policy":"same-origin",
    "Content-Security-Policy":"default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"}});
}
async function sendSandboxStartProjectNotice(request,env,order){
  if(!resendSmokeEnabled(request,env)||!sandboxStartProjectEnabled(env)||
     order?.purchase_order!==env.JOURNEY_START_PROJECT_SMOKE_PO||
     order.client_email!==sandboxFixtureEmail||order.stage!=="agreement"||!/^\d+$/.test(order.asana_task_gid||""))
    return response({error:"Cloudflare must link the sandbox PO to Asana before the notice can send."},409,request,env);
  if(order.owner_email_id)return null;
  const db=env.JOURNEY_DB;
  const key="sandbox-owner-email-"+order.purchase_order;
  const timestamp=new Date().toISOString();
  const attempt=await db.prepare(
    "INSERT OR IGNORE INTO journey_events(event_id,order_id,event_type,happened_at) VALUES (?,?,?,?)"
  ).bind(key,order.id,"sandbox-owner-email-attempted",timestamp).run();
  if(attempt.meta?.changes!==1){
    const prior=await db.prepare("SELECT happened_at FROM journey_events WHERE event_id=?").bind(key).first();
    if(!prior||Date.now()-Date.parse(prior.happened_at)>600000)
      return response({error:"This sandbox send attempt needs owner review."},409,request,env);
  }
  try{
    const id=await sendOwnerNotification(env,order,true);
    if(typeof id!=="string"||!id)return invalid(503,request,env);
    await db.prepare(
      "UPDATE journey_orders SET owner_email_id=? WHERE id=? AND asana_task_gid=? AND owner_email_id IS NULL"
    ).bind(id,order.id,order.asana_task_gid).run();
    const saved=await db.prepare("SELECT owner_email_id FROM journey_orders WHERE id=?").bind(order.id).first();
    return saved?.owner_email_id===id?null:invalid(503,request,env);
  }catch(error){
    return response({error:"The simulated Start Project notice could not be confirmed.",
      providerStatus:error.providerStatus,providerCode:error.providerCode},503,request,env);
  }
}
async function ownerAsanaSmoke(request,env){
  const url=new URL(request.url);
  if(url.hostname!==resendSandboxHost||env.JOURNEY_ENABLE_ASANA_SMOKE!=="true"||
     env.JOURNEY_ENABLE_PRIVATE_TEST!=="true"||env.JOURNEY_ENABLE_INTAKE!=="false"||
     env.JOURNEY_ENABLE_ASANA!=="false"||env.JOURNEY_ENABLE_OUTBOUND!=="false"||
     env.JOURNEY_ENABLE_WEBHOOKS!=="false"||!env.JOURNEY_DB||!env.ASANA_PAT||
     !/^\d+$/.test(env.ASANA_INTAKE_PROJECT_GID||"")||
     !/^\d+$/.test(env.JOURNEY_ASANA_SMOKE_WORKSPACE_GID||"")||
     !/^\d+$/.test(env.JOURNEY_ASANA_SMOKE_SECTION_GID||""))return invalid(404,request,env);
  if(!(await validOwnerAccessJwt(request,env)))return invalid(403,request,env);
  const db=env.JOURNEY_DB,fingerprint=await sha("sbdd-project-journey-asana-smoke-v1");
  if(request.method==="POST"){
    const origin=request.headers.get("Origin"),site=request.headers.get("Sec-Fetch-Site");
    if((origin&&origin!=="null"&&origin!==url.origin)||(site&&site!=="same-origin"))return invalid(403,request,env);
    if(request.headers.get("Content-Type")?.split(";")[0]!=="application/x-www-form-urlencoded"||
       Number(request.headers.get("Content-Length"))>1024)return invalid(400,request,env);
    const body=await request.text().catch(()=>"");
    const form=new URLSearchParams(body);
    if(body.length>1024||!await sandboxOwnerFormToken(request,env,form.get("csrf"),"asana"))
      return invalid(403,request,env);
    try{
      const timestamp=new Date().toISOString();
      await db.prepare(
        "INSERT OR IGNORE INTO journey_orders (submission_key,client_name,client_email,client_email_normalized,service,description,created_at,updated_at,requested_work) VALUES (?,?,?,?,?,?,?,?,?)"
      ).bind(fingerprint,"Fictional Project Journey test",sandboxFixtureEmail,sandboxFixtureEmail,
        "Sandbox task creation","Fictional order for Cloudflare-to-Asana verification.",timestamp,timestamp,"[]").run();
      const confirmed=await ensureJourneyPurchaseOrder(db,await loadJourneyOrder(db,fingerprint));
      const order=await startJourneyProject(db,confirmed,timestamp,
        env.JOURNEY_ENABLE_AGREEMENT_DRAFTS==="true");
      if(!order)return invalid(503,request,env);
      const asanaTask=await ensureJourneyAsanaTask(env,{...order,sandboxFixture:true},timestamp);
      if(asanaTask&&sandboxStartProjectEnabled(env)){
        const notice=await sendSandboxStartProjectNotice(request,env,{...order,asana_task_gid:asanaTask});
        if(notice)return notice;
      }
      return Response.redirect(new URL("/__private/asana-smoke",request.url),303);
    }catch{
      return response({error:"The sandbox Asana test could not finish. No customer email was sent."},503,request,env);
    }
  }
  if(request.method!=="GET")return invalid(405,request,env);
  const csrf=await sandboxOwnerFormToken(request,env,undefined,"asana");
  if(!csrf)return invalid(503,request,env);
  const saved=await loadJourneyOrder(db,fingerprint);
  const linked=saved?.purchase_order&&/^\d+$/.test(saved.asana_task_gid||"");
  const repair=saved?.purchase_order&&!linked?await db.prepare(
    "SELECT provider_id FROM journey_events WHERE event_id=?"
  ).bind("asana-smoke-repair-"+saved.purchase_order).first():null;
  const status=linked?"Asana task linked to "+escapeHtml(saved.purchase_order)+".":
    repair?.provider_id?"Asana retry result: "+escapeHtml(repair.provider_id)+". No further task creation was scheduled.":
    saved?.purchase_order?"Cloudflare assigned "+escapeHtml(saved.purchase_order)+
      ". Run the test again to check the same PO in Asana.":"Ready to create one fictional order and test task.";
  const testNotice=linked&&sandboxStartProjectEnabled(env)&&resendSmokeEnabled(request,env)&&
    saved.purchase_order===env.JOURNEY_START_PROJECT_SMOKE_PO&&saved.client_email===sandboxFixtureEmail;
  const delivered=testNotice&&saved.owner_email_id?await db.prepare(
    "SELECT 1 FROM journey_provider_events WHERE provider='resend' AND event_type=? AND order_id=? AND outcome='verified' LIMIT 1"
  ).bind(sandboxStartProjectEvent,saved.id).first():null;
  const agreementDrafts=linked&&env.JOURNEY_ENABLE_AGREEMENT_DRAFTS==="true"?await db.prepare(
    "SELECT template_id FROM journey_agreement_drafts WHERE order_id=? AND revision=1 ORDER BY template_id"
  ).bind(saved.id).all():null;
  const draftIds=(agreementDrafts?.results||[]).map(row=>row.template_id);
  let notice="";
  if(testNotice){
    notice="<h2>Simulated Start Project notice</h2><p>"+
      (delivered?"Signed Start Project delivery verified for this PO.":
        saved.owner_email_id?"Resend accepted the notice. Reload to check for its signed callback.":
        "The sandbox run sends this simulated notice automatically after Asana is linked.")+"</p>";
  }
  const html="<!doctype html><html lang='en'><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'>"+
    "<title>Asana sandbox handoff test</title><h1>Asana sandbox handoff test</h1><p>"+status+"</p>"+
    "<p>The sandbox uses fictional data. It starts the project at Agreement and issues no invoice.</p>"+
    "<form method='post'><input type='hidden' name='csrf' value='"+csrf+"'>"+
    "<button type='submit'>"+(agreementDrafts&&!draftIds.length?"Prepare private agreement drafts":
      testNotice&&!saved.owner_email_id?"Run sandbox Start Project flow":
      linked?"Check that retry reuses the same task":"Run Asana handoff test")+"</button></form>"+notice+
    (draftIds.length?"<h2>Private agreement drafts</h2><p>"+draftIds.map(escapeHtml).join(", ")+
      "</p><p>Prepared from the confirmed request. Awaiting owner review.</p>"+
      '<p><a href="/__private/agreement-forms?po='+encodeURIComponent(saved.purchase_order)+
      '">Open private agreement review</a></p>':"")+
    '<p><a href="/__private/project-tracking/">Track Your Project</a></p></html>';
  return new Response(html,{headers:{...commonHeaders,"Content-Type":"text/html; charset=utf-8",
    "Referrer-Policy":"same-origin",
    "Content-Security-Policy":"default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"}});
}
function ownerCheckPage(details,status=200){
  const authenticated=details.authenticated===true;
  const accessible=details.projectAccessible===true;
  const allowed=new Set(["connected","asana-token-rejected","asana-token-forbidden","asana-auth-provider-error","asana-network-error","asana-network-error-auth","asana-network-error-project","asana-timeout-auth","asana-timeout-project","asana-project-permission","asana-project-provider-error","missing-configuration"]);
  const reason=allowed.has(details.check)?details.check:"unknown";
  const explanation={
    "connected":"Asana authentication and project access passed.",
    "asana-token-rejected":"The saved Asana credential was rejected. Replace ASANA_PAT in this preview Worker.",
    "asana-token-forbidden":"Asana denied access with the saved credential.",
    "asana-auth-provider-error":"Asana authentication returned a provider error.",
    "asana-network-error":"The Worker could not reach Asana.",
    "asana-network-error-auth":"The Worker failed before receiving a response from Asana identity verification.",
    "asana-network-error-project":"The Worker reached Asana identity verification but failed to check the project.",
    "asana-timeout-auth":"Asana identity verification timed out.",
    "asana-timeout-project":"Asana project verification timed out.",
    "asana-project-permission":"Asana authenticated but could not access the configured project.",
    "asana-project-provider-error":"Asana returned an error while checking the project.",
    "missing-configuration":"The Worker's Asana connection is missing a required setting."
  }[reason]||"Unable to determine the issue.";
  const html='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Private Asana Test</title><style>body{font:18px/1.5 system-ui,sans-serif;max-width:600px;margin:30px auto;padding:16px;color:#242029;background:#fff}h1{font-size:1.5rem}dt{font-weight:700;margin-top:14px}dd{margin:0;overflow-wrap:anywhere}.tag{font-weight:700;color:#8a2358}p{overflow-wrap:anywhere}</style></head><body><h1>Scruffy Butt | Private Asana Test</h1><p class="tag">Diagnostic v2</p><dl><dt>Asana authenticated</dt><dd>'+(authenticated?'YES':'NO')+'</dd><dt>Asana project accessible</dt><dd>'+(accessible?'YES':'NO')+'</dd><dt>Diagnostic</dt><dd>'+reason+'</dd></dl><p>'+explanation+'</p><p>No customer requests, emails, or payments were triggered.</p></body></html>';
  return new Response(html,{status,headers:{...commonHeaders,"Content-Type":"text/html; charset=utf-8","Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'","Vary":"Cookie"}});
}
async function asanaPrivateHealth(env,request){
  if(env.JOURNEY_ENABLE_PRIVATE_TEST!=="true")return invalid(404,request,env);
  if(!(await validOwnerAccessJwt(request,env)))return invalid(403,request,env);
  if(!env.ASANA_PAT||!/^[0-9]{10,30}$/.test(env.ASANA_INTAKE_PROJECT_GID||""))
    return ownerCheckPage({authenticated:false,projectAccessible:false,check:"missing-configuration"},503);
  const headers={"Authorization":"Bearer "+env.ASANA_PAT,"Accept":"application/json"};
  let stage="auth";
  try{
    const auth=await fetch("https://app.asana.com/api/1.0/users/me",{headers,redirect:"follow",signal:AbortSignal.timeout(10000)});
    if(!auth.ok)return ownerCheckPage({authenticated:false,projectAccessible:false,check:auth.status===401?"asana-token-rejected":auth.status===403?"asana-token-forbidden":"asana-auth-provider-error"});
    stage="project";
    const project=await fetch("https://app.asana.com/api/1.0/projects/"+env.ASANA_INTAKE_PROJECT_GID,
      {headers,redirect:"follow",signal:AbortSignal.timeout(10000)});
    return ownerCheckPage({authenticated:true,projectAccessible:project.ok,check:project.ok?"connected":project.status===403||project.status===404?"asana-project-permission":"asana-project-provider-error"});
  }catch(error){
    const timeout=error?.name==="TimeoutError"||error?.name==="AbortError";
    return ownerCheckPage({authenticated:stage==="project",projectAccessible:false,
      check:(timeout?"asana-timeout-":"asana-network-error-")+stage},503);
  }
}
// Private, read-only PayPal Sandbox credential test. Never exposes a token or secret.
async function paypalPrivateHealth(env,request){
  if(env.JOURNEY_ENABLE_PRIVATE_TEST!=="true")return invalid(404,request,env);
  if(!(await validOwnerAccessJwt(request,env)))return invalid(403,request,env);
  let connected=false,reason="configuration-incomplete";
  if(env.JOURNEY_PAYPAL_ENVIRONMENT==="sandbox"&&env.JOURNEY_PAYPAL_WEBHOOK_ID&&
     env.JOURNEY_PAYPAL_CLIENT_ID&&env.JOURNEY_PAYPAL_CLIENT_SECRET){
    // Distinguish malformed credential bindings from network failures. No values are logged or returned.
    const client=env.JOURNEY_PAYPAL_CLIENT_ID,secret=env.JOURNEY_PAYPAL_CLIENT_SECRET;
    if(typeof client!=="string"||typeof secret!=="string"||
      !client.length||!secret.length) reason="paypal-credential-type-error";
    else if(client!==client.trim()||secret!==secret.trim()) reason="paypal-credentials-contain-edge-whitespace";
    else if(!/^[\x21-\x7E]+$/.test(client)||!/^[\x21-\x7E]+$/.test(secret))
      reason="paypal-credential-encoding-error";
    else{
      let r,authorization;
      try { authorization="Basic "+btoa(client+":"+secret); }
      catch { reason="paypal-authorization-encoding-failed"; }
      if(authorization){
        // Cloudflare Workers can reject rebuilding a POST Request from a Request
        // whose body is already a stream. Use the same direct URL fetch as paypalAuth.
        let headers;
        try{
          headers=new Headers({
            "Authorization":authorization,
            "Content-Type":"application/x-www-form-urlencoded"
          });
        }catch{reason="paypal-authorization-header-error";}
        if(headers){
          try{
            r=await fetch("https://api-m.sandbox.paypal.com/v1/oauth2/token",{
              method:"POST",
              headers,
              body:"grant_type=client_credentials",
              redirect:"manual",
              signal:AbortSignal.timeout(8000)
            });
          }catch(error){
            const name=error?.name;
            const message=String(error?.message||"").toLowerCase();
            reason=(name==="TimeoutError"||name==="AbortError")?
              "paypal-network-timeout":
              /redirect/.test(message)?"paypal-redirect-blocked":
              /cache mode/.test(message)?"paypal-unsupported-cache-mode":
              /dns|resolve|name resolution/.test(message)?"paypal-dns-resolution-error":
              /tls|certificate|ssl/.test(message)?"paypal-tls-error":
              /network connection lost|connection reset|connect/.test(message)?"paypal-outbound-network-error":
              /invalid header|header value/.test(message)?"paypal-header-error":
              name==="TypeError"?"paypal-network-type-error-unclassified":
              "paypal-fetch-runtime-error";
          }
        }
      }
      if(r){
        if([301,302,303,307,308].includes(r.status)){
          // Only inspect destination classification. Never follow with Basic credentials.
          const location=r.headers.get("Location");
          if(!location)reason="paypal-redirect-without-location-"+r.status;
          else{
            try{
              const target=new URL(location,"https://api-m.sandbox.paypal.com");
              reason=target.hostname==="api-m.sandbox.paypal.com"?
                "paypal-redirect-same-host-"+r.status:
                target.hostname.endsWith(".paypal.com")?
                "paypal-redirect-paypal-host-"+r.status:
                "paypal-redirect-other-host-"+r.status;
            }catch{reason="paypal-redirect-invalid-location-"+r.status;}
          }
        }
        else if(r.status===401||r.status===403)reason="paypal-credentials-rejected";
        else if(!r.ok)reason="paypal-api-unavailable";
        else{
          try{
            const body=await r.json();
            connected=typeof body.access_token==="string"&&body.access_token.length>0;
            reason=connected?"authenticated":"invalid-paypal-response";
          }catch{reason="invalid-paypal-response";}
        }
      }
    }
  }
  const heading=connected?"Authentication successful":"Authentication unsuccessful";
  const detail=connected?"PayPal Sandbox credentials accepted.":reason;
  const html='<!doctype html><html lang="en"><head><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width, initial-scale=1">'+
    '<meta name="robots" content="noindex,nofollow"><title>Private PayPal Sandbox Check</title>'+
    '<style>body{font:18px/1.5 system-ui,sans-serif;max-width:650px;margin:24px auto;padding:16px;'+
    'color:#25202b;background:#fff;overflow-wrap:anywhere}h1{font-size:1.5rem;line-height:1.3}'+
    '.status{font-weight:700;margin-top:20px}.reason{font-family:ui-monospace,monospace;'+
    'padding:12px;background:#f4f2f5;border-radius:8px;overflow-wrap:anywhere}</style></head>'+
    '<body><h1>PayPal Sandbox Security Test</h1><p class="status">'+heading+'</p>'+
    '<p>Diagnostic result:</p><p class="reason">'+escapeHtml(detail)+'</p>'+
    '<p>Webhooks remain disabled. No payment or email was triggered.</p></body></html>';
  return new Response(html,{status:connected?200:503,headers:{
    ...commonHeaders,"Content-Type":"text/html; charset=utf-8","Vary":"Cookie",
    "Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'"
  }});
}
async function paypalPrivateInvoiceLookup(env,request){
  if(env.JOURNEY_ENABLE_PRIVATE_TEST!=="true"||env.JOURNEY_PAYPAL_ENVIRONMENT!=="sandbox")
    return invalid(404,request,env);
  if(!(await validOwnerAccessJwt(request,env)))return invalid(403,request,env);
  const headers={...commonHeaders,"Content-Type":"application/json; charset=utf-8",
    "Cache-Control":"no-store","Vary":"Cookie"};
  try{
    const token=await paypalAuth(env);
    const matches=[];
    for(let page=1;page<=3;page++){
      const response=await fetch("https://api-m.sandbox.paypal.com/v2/invoicing/invoices?page="+page+
        "&page_size=100&total_required=true",{
        method:"GET",headers:{"Authorization":"Bearer "+token},
        redirect:"manual",signal:AbortSignal.timeout(8000)
      });
      if(!response.ok)return new Response(JSON.stringify({status:"paypal-invoice-list-unavailable",
        http_status:response.status}),{status:502,headers});
      const listing=await response.json();
      for(const item of listing.items||[]){
        const number=String(item.detail?.invoice_number||item.invoice_number||"");
        if(number==="0003"&&/^INV2-[A-Z0-9-]{8,60}$/.test(item.id||"")){
          const details=await fetch("https://api-m.sandbox.paypal.com/v2/invoicing/invoices/"+item.id,{
            method:"GET",headers:{"Authorization":"Bearer "+token},
            redirect:"manual",signal:AbortSignal.timeout(8000)
          });
          if(details.ok){
            const invoice=await details.json();
            matches.push({invoice_id:invoice.id,invoice_number:invoice.detail?.invoice_number,
              status:invoice.status,currency:invoice.amount?.currency_code,
              amount:invoice.amount?.value,due:invoice.due_amount?.value,
              purchase_order_reference:invoice.detail?.reference||null});
          }
        }
      }
      if(page>=Number(listing.total_pages||1))break;
    }
    const safe=(v)=>escapeHtml(String(v??"Not available"));
    const entries=matches.length?matches.map(m=>
      '<section class="invoice"><h2>Invoice #'+safe(m.invoice_number)+'</h2>'+
      '<dl><dt>PayPal Invoice ID</dt><dd>'+safe(m.invoice_id)+'</dd>'+
      '<dt>Invoice amount</dt><dd>'+safe(m.currency)+' '+safe(m.amount)+'</dd>'+
      '<dt>Amount due</dt><dd>'+safe(m.currency)+' '+safe(m.due)+'</dd>'+
      '<dt>Status</dt><dd>'+safe(m.status)+'</dd>'+
      '<dt>Purchase order reference</dt><dd>'+safe(m.purchase_order_reference)+'</dd></dl></section>'
    ).join(""):'<p>No matching Invoice #0003 was found in the first three Sandbox invoice pages.</p>';
    const html='<!doctype html><html lang="en"><head><meta charset="utf-8">'+
      '<meta name="viewport" content="width=device-width, initial-scale=1">'+
      '<meta name="robots" content="noindex,nofollow"><title>PayPal Sandbox Invoice Lookup</title>'+
      '<style>*,*:before,*:after{box-sizing:border-box}body{font:17px/1.5 system-ui,sans-serif;'+
      'max-width:680px;margin:20px auto;padding:16px;color:#272431;overflow-wrap:anywhere}'+
      'h1{font-size:1.55rem;line-height:1.25}h2{font-size:1.2rem}section{border:1px solid #ddd;'+
      'border-radius:12px;padding:16px;margin-top:18px}dt{font-size:.9rem;color:#5a5260;'+
      'margin-top:12px}dd{margin:2px 0 8px;font-weight:650;overflow-wrap:anywhere;'+
      'word-break:break-word}p{overflow-wrap:anywhere}</style></head><body>'+
      '<h1>PayPal Sandbox Invoice Verification</h1><p>Lookup complete</p>'+
      entries+'<p>Read-only check. No payment has been made by this page.</p></body></html>';
    return new Response(html,{status:200,headers:{...commonHeaders,
      "Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","Vary":"Cookie",
      "Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'"
    }});
  }catch(error){
    const diagnostic=error?.name==="TimeoutError"||error?.name==="AbortError"?"timeout":
      /Token rejected/.test(String(error?.message||""))?"oauth-http-error":
      /Invalid token/.test(String(error?.message||""))?"oauth-response-error":
      error?.name==="TypeError"?"request-error":"unclassified";
    return new Response(JSON.stringify({status:"paypal-invoice-lookup-error",diagnostic}),
      {status:503,headers});
  }
}

// Pure PayPal Sandbox invoice draft builder; does not call PayPal or send email.
// Accept only a server-side, owner-approved, persisted quote snapshot.
const PO = /^SBDD-20\d{2}-\d{7}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CENTS_MAX = 999999999;

function paypalDraftFromApprovedQuote({order, approvedQuote}) {
  if (!order || !approvedQuote || approvedQuote.approvalStatus !== 'approved' ||
      !approvedQuote.ownerApprovedAt || !approvedQuote.quoteId ||
      approvedQuote.purchaseOrder !== order.purchase_order ||
      !PO.test(order.purchase_order || '') ||
      !EMAIL.test(order.client_email || '') || order.client_email.length > 254) {
    throw new Error('Missing approved quote or authoritative purchase order');
  }
  const {revision,phase,currency,expectedCents,lines} = approvedQuote;
  if (!Number.isInteger(revision) || revision < 1 || revision > 999 ||
      !['upfront','final'].includes(phase) || currency !== 'USD' ||
      !Number.isSafeInteger(expectedCents) || expectedCents <= 0 ||
      expectedCents > CENTS_MAX || !Array.isArray(lines) ||
      lines.length < 1 || lines.length > 50) {
    throw new Error('Invalid approved invoice parameters');
  }
  let sum = 0;
  const items = lines.map(line => {
    const name = String(line?.name ?? '').trim();
    const quantity = line?.quantity;
    const unitCents = line?.unitCents;
    if (!name || name.length > 200 || !Number.isInteger(quantity) ||
        quantity < 1 || quantity > 10000 || !Number.isSafeInteger(unitCents) ||
        unitCents < 1 || unitCents > CENTS_MAX) {
      throw new Error('Invalid approved invoice line');
    }
    sum += quantity * unitCents;
    if (!Number.isSafeInteger(sum) || sum > CENTS_MAX) throw new Error('Invoice total overflow');
    return {name, quantity: String(quantity),
      unit_amount: {currency_code: 'USD', value: (unitCents / 100).toFixed(2)}};
  });
  if (sum !== expectedCents) throw new Error('Approved invoice line total mismatch');
  const idempotencyKey = `${order.purchase_order}:${revision}:${phase}`;
  // PayPal manages invoice numbers; the D1 PO is a distinct reference.
  return {
    idempotencyKey,
    purchaseOrder: order.purchase_order,
    expectedCents,
    phase,
    revision,
    payload: {
      detail: {currency_code: 'USD', reference: order.purchase_order,
        note: `Scruffy Butt Digital Designs — ${phase} payment for ${order.purchase_order}`},
      primary_recipients: [{billing_info: {email_address: order.client_email}}],
      configuration: {partial_payment: {allow_partial_payment: false}},
      items
    }
  };
}

async function ownerCreateSandboxInvoiceDraft(request,env) {
  const url=new URL(request.url);
  if(request.method!=="POST")return providerResponse(405);
  if(url.hostname!=="journey-sandbox.scruffybuttdigitaldesigns.com" ||
    env.JOURNEY_ENABLE_PRIVATE_TEST!=="true" ||
    env.JOURNEY_ENABLE_INVOICE_DRAFTS!=="true" ||
    env.JOURNEY_PAYPAL_ENVIRONMENT!=="sandbox" || !env.JOURNEY_DB)
    return invalid(404,request,env);
  // Explicit same-origin request prevents an authorized browser from being used for CSRF.
  if(request.headers.get("Origin")!==url.origin ||
    request.headers.get("Sec-Fetch-Site")!=="same-origin")
    return invalid(403,request,env);
  if(!(await validOwnerAccessJwt(request,env)))return invalid(403,request,env);
  const input=await readJson(request,1024);
  if(!input || Object.keys(input).some(k=>!["purchaseOrder","revision","phase"].includes(k)))
    return invalid(400,request,env);
  const po=input.purchaseOrder,revision=input.revision,phase=input.phase;
  if(!/^SBDD-20\d{2}-\d{7}$/.test(po||"") ||
    !Number.isInteger(revision)||revision<1||revision>999||
    !["upfront","final"].includes(phase))return invalid(400,request,env);
  const db=env.JOURNEY_DB;
  try {
    const order=await db.prepare("SELECT id,purchase_order,client_email FROM journey_orders WHERE purchase_order=?")
      .bind(po).first();
    if(!order)return invalid(404,request,env);
    const quote=await db.prepare("SELECT quote_id,purchase_order,currency,expected_cents,approved_lines_json,owner_approved_at,owner_approved_by FROM journey_approved_invoice_quotes WHERE order_id=? AND revision=? AND phase=?")
      .bind(order.id,revision,phase).first();
    if(!quote || !quote.owner_approved_at || !quote.owner_approved_by ||
      quote.purchase_order!==order.purchase_order)return invalid(409,request,env);
    const approvedQuote={quoteId:quote.quote_id,purchaseOrder:quote.purchase_order,
      approvalStatus:"approved",ownerApprovedAt:quote.owner_approved_at,
      revision,phase,currency:quote.currency,expectedCents:quote.expected_cents,
      lines:JSON.parse(quote.approved_lines_json)};
    const draft=paypalDraftFromApprovedQuote({order,approvedQuote});
    const prior=await db.prepare("SELECT invoice_id FROM journey_payment_invoices WHERE order_id=? AND revision=? AND phase=?")
      .bind(order.id,revision,phase).first();
    if(prior)return response({status:"already-registered",purchaseOrder:po,invoiceId:prior.invoice_id},200,request,env);
    // Claim exactly once before external side effects. Ambiguous network failure is
    // reconciled by an owner; never auto-repeat a POST whose outcome is unknown.
    const digest=await crypto.subtle.digest("SHA-256",encoder.encode(draft.idempotencyKey));
    const requestId="sbd-"+Array.from(new Uint8Array(digest)).slice(0,15).map(x=>x.toString(16).padStart(2,"0")).join("");
    const attempt=await db.prepare(
      "INSERT OR IGNORE INTO journey_invoice_draft_attempts(order_id,revision,phase,paypal_request_id,attempted_at) VALUES(?,?,?,?,?)"
    ).bind(order.id,revision,phase,requestId,new Date().toISOString()).run();
    if(attempt.meta?.changes!==1)
      return response({status:"review-existing-attempt",purchaseOrder:po},409,request,env);
    const token=await paypalAuth(env);
    const result=await fetch("https://api-m.sandbox.paypal.com/v2/invoicing/invoices",{
      method:"POST",headers:{"Authorization":"Bearer "+token,
        "Content-Type":"application/json","PayPal-Request-Id":requestId},
      body:JSON.stringify(draft.payload),signal:AbortSignal.timeout(10000),redirect:"manual"
    });
    if(result.status!==201)throw Error("Invoice draft unavailable");
    let created={};
    try{created=await result.json();}catch{}
    let invoiceId=created?.id;
    if(!paymentInvoiceId.test(invoiceId||"")) {
      const location=result.headers.get("Location") || created?.href ||
        (Array.isArray(created?.links)?created.links.find(x=>x.rel==="self")?.href:null);
      if(typeof location==="string"){
        try{const u=new URL(location);if(u.hostname==="api-m.sandbox.paypal.com")
          invoiceId=u.pathname.split("/").pop();}catch{}
      }
    }
    if(!paymentInvoiceId.test(invoiceId||""))throw Error("Unrecognized PayPal invoice ID");
    // Fetch provider-owned data before attaching the invoice to a PO.
    const verify=await fetch("https://api-m.sandbox.paypal.com/v2/invoicing/invoices/"+invoiceId,{
      headers:{"Authorization":"Bearer "+token},signal:AbortSignal.timeout(8000),redirect:"manual"});
    if(!verify.ok)throw Error("Unable to independently verify draft");
    const v=await verify.json();
    const cents=nativeCents(v.amount);
    if(v.id!==invoiceId || v.detail?.reference!==po ||
      v.status!=="DRAFT" || cents!==quote.expected_cents)
      throw Error("PayPal draft does not match approved quote");
    await db.prepare(
      "INSERT INTO journey_payment_invoices(invoice_id,order_id,purchase_order,revision,phase,expected_cents,created_at) VALUES(?,?,?,?,?,?,?)"
    ).bind(invoiceId,order.id,po,revision,phase,quote.expected_cents,new Date().toISOString()).run();
    await db.prepare(
      "UPDATE journey_invoice_draft_attempts SET invoice_id=?,completed_at=?,outcome='registered' WHERE order_id=? AND revision=? AND phase=? AND invoice_id IS NULL"
    ).bind(invoiceId,new Date().toISOString(),order.id,revision,phase).run();
    return response({status:"draft-registered",purchaseOrder:po,invoiceId},201,request,env);
  }catch {
    // A failed/ambiguous attempt is intentionally not retried automatically.
    // An owner must reconcile PayPal and D1 before making any new attempt.
    return response({status:"invoice-draft-review-required"},503,request,env);
  }
}




function makeFictionalAgreementPdf() {
  const enc=new TextEncoder();
  let pdf="%PDF-1.4\n";
  const offsets=[0];
  function object(id,body){offsets[id]=enc.encode(pdf).length;pdf+=id+" 0 obj\n"+body+"\nendobj\n";}
  const text="BT /F1 14 Tf 36 760 Td (FICTIONAL SANDBOX AGREEMENT - UNSIGNED) Tj ET";
  object(1,"<< /Type /Catalog /Pages 2 0 R >>");
  object(2,"<< /Type /Pages /Count 1 /Kids [3 0 R] >>");
  object(3,"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>");
  object(4,"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  object(5,"<< /Length "+enc.encode(text).length+" >>\nstream\n"+text+"\nendstream");
  const start=enc.encode(pdf).length;
  pdf+="xref\n0 6\n0000000000 65535 f \n";
  for(let i=1;i<=5;i++)pdf+=String(offsets[i]).padStart(10,"0")+" 00000 n \n";
  pdf+="trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n"+start+"\n%%EOF\n";
  return enc.encode(pdf);
}
async function ownerCreateFictionalAgreementTest(request,env){
  const url=new URL(request.url),po="SBDD-2026-0000008",revision=99,kind="other";
  if(request.method!=="POST"||url.hostname!=="journey-sandbox.scruffybuttdigitaldesigns.com"||
     env.JOURNEY_ENABLE_SANDBOX_AGREEMENT_SMOKE!=="true"||
     env.JOURNEY_ENABLE_AGREEMENT_UPLOADS!=="false"||
     env.JOURNEY_ENABLE_INVOICE_DRAFTS!=="false"||
     env.JOURNEY_ENABLE_PRIVATE_TEST!=="true"||
     !env.JOURNEY_PRIVATE_AGREEMENTS||!env.JOURNEY_DB)return invalid(404,request,env);
  if(request.headers.get("Origin")!==url.origin||
     request.headers.get("Sec-Fetch-Site")!=="same-origin"||
     !(await validOwnerAccessJwt(request,env)))return invalid(403,request,env);
  const order=await env.JOURNEY_DB.prepare(
    "SELECT id FROM journey_orders WHERE purchase_order=?").bind(po).first();
  if(!order)return invalid(404,request,env);
  const existing=await env.JOURNEY_DB.prepare(
    "SELECT verification_state FROM journey_agreement_evidence WHERE order_id=? AND revision=? AND agreement_kind=?"
  ).bind(order.id,revision,kind).first();
  if(existing)return Response.redirect(url.origin+"/__private/invoice-review?po="+po,303);
  const bytes=makeFictionalAgreementPdf();
  const digest=await crypto.subtle.digest("SHA-256",bytes);
  const sha=Array.from(new Uint8Array(digest)).map(x=>x.toString(16).padStart(2,"0")).join("");
  const key="sandbox/"+po+"/revision-"+revision+"/"+kind+"/"+crypto.randomUUID()+".pdf";
  try{
    await env.JOURNEY_PRIVATE_AGREEMENTS.put(key,bytes,{
      httpMetadata:{contentType:"application/pdf",contentDisposition:"attachment"},
      customMetadata:{sha256:sha,purchaseOrder:po,revision:String(revision),agreementKind:kind}
    });
    const now=new Date().toISOString();
    const r=await env.JOURNEY_DB.prepare(
      "INSERT OR IGNORE INTO journey_agreement_evidence(order_id,revision,agreement_kind,document_sha256,private_document_ref,received_at,recorded_by,verification_state) VALUES(?,?,?,?,?,?,?,'received')"
    ).bind(order.id,revision,kind,sha,key,now,env.JOURNEY_ALLOWED_OWNER_EMAIL).run();
    if(r.meta?.changes!==1)return invalid(409,request,env);
    return Response.redirect(url.origin+"/__private/invoice-review?po="+po,303);
  }catch{return response({status:"sandbox-test-document-review-required"},503,request,env);}
}

function uploadError(stage,status,request,env){
  const title="Sandbox PDF upload: "+stage;
  const html='<!doctype html><html lang="en"><head><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width, initial-scale=1">'+
    '<meta name="robots" content="noindex,nofollow">'+
    '<style>body{font:18px/1.5 system-ui,sans-serif;padding:24px;max-width:600px;margin:auto;background:#18121b;color:white}h1{color:#ff8dca}a{color:#ffb8df}</style></head><body>'+
    '<h1>Scruffy Butt Sandbox Upload</h1><p>Upload did not complete.</p>'+
    '<p><strong>Diagnostic:</strong> '+title+'</p>'+
    '<p>No invoice or customer payment was created.</p>'+
    '<p><a href="/__private/invoice-review?po=SBDD-2026-0000008">Return to private test</a></p>'+
    '</body></html>';
  return new Response(html,{status,headers:{
    "Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store, private",
    "Content-Security-Policy":"default-src 'none';style-src 'unsafe-inline';frame-ancestors 'none'",
    "X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY"
  }});
}

async function ownerUploadCsrfToken(po,env,expiry=Math.floor(Date.now()/1000)+900) {
  if(!env.JOURNEY_RATE_LIMIT_SALT || !/^SBDD-20\d{2}-\d{7}$/.test(po))return "";
  const bytes=new TextEncoder();
  const key=await crypto.subtle.importKey("raw",bytes.encode(env.JOURNEY_RATE_LIMIT_SALT),
    {name:"HMAC",hash:"SHA-256"},false,["sign","verify"]);
  const signed=bytes.encode("scruffy-owner-agreement-upload-v1|"+po+"|"+expiry);
  const sig=await crypto.subtle.sign("HMAC",key,signed);
  return String(expiry)+"."+Array.from(new Uint8Array(sig)).map(x=>x.toString(16).padStart(2,"0")).join("");
}
async function verifyOwnerUploadCsrf(po,token,env) {
  if(typeof token!=="string" || !/^\d{10}\.[0-9a-f]{64}$/.test(token)||
     !env.JOURNEY_RATE_LIMIT_SALT)return false;
  const [expiryRaw,tag]=token.split(".");
  const expiry=Number(expiryRaw),now=Math.floor(Date.now()/1000);
  if(!Number.isSafeInteger(expiry)||expiry<now||expiry>now+900)return false;
  const encoder=new TextEncoder();
  const key=await crypto.subtle.importKey("raw",encoder.encode(env.JOURNEY_RATE_LIMIT_SALT),
    {name:"HMAC",hash:"SHA-256"},false,["verify"]);
  return crypto.subtle.verify("HMAC",key,
    Uint8Array.from(tag.match(/../g),pair=>parseInt(pair,16)),
    encoder.encode("scruffy-owner-agreement-upload-v1|"+po+"|"+expiryRaw));
}

async function ownerUploadAgreementEvidence(request,env) {
  const url=new URL(request.url);
  if(request.method!=="POST" ||
     url.hostname!=="journey-sandbox.scruffybuttdigitaldesigns.com" ||
     (env.JOURNEY_ENABLE_AGREEMENT_UPLOADS!=="true" && env.JOURNEY_ENABLE_SANDBOX_AGREEMENT_SMOKE!=="true") ||
     env.JOURNEY_ENABLE_PRIVATE_TEST!=="true" ||
     !env.JOURNEY_PRIVATE_AGREEMENTS || !env.JOURNEY_DB)return invalid(404,request,env);
  // Authenticate before reporting any browser-request detail.
  if(!(await validOwnerAccessJwt(request,env)))return invalid(403,request,env);
  const fetchSite=request.headers.get("Sec-Fetch-Site");
  // Reject explicit cross-site browser requests even if another security check passes.
  if(fetchSite==="cross-site")return uploadError("CROSS_SITE_REQUEST",403,request,env);
  const origin=request.headers.get("Origin");
  // Safari/Cloudflare may emit an Origin that differs from the authenticated
  // Worker page. Verify a short-lived, HMAC-signed form token before allowing it.
  const originMatches=origin===url.origin;
  const type=request.headers.get("Content-Type")||"";
  const rawSize=request.headers.get("Content-Length");
  const size=rawSize===null?null:Number(rawSize);
  // Safari and proxies can omit Content-Length for multipart POST.
  // Enforce declared size when supplied AND actual file size after parsing.
  if(!type.toLowerCase().startsWith("multipart/form-data;") ||
     (size!==null && (!Number.isFinite(size)||size<1||size>5500000)))
    return uploadError("UPLOAD_TYPE_OR_SIZE",413,request,env);
  let form;
  try{form=await request.formData();}catch{return uploadError("MULTIPART_PARSE",400,request,env);}
  const keys=["po","revision","kind","document","csrf","replacesRevision"];
  if([...form.keys()].some(k=>!keys.includes(k)) ||
     keys.some(k=>form.getAll(k).length!==1))return uploadError("FORM_FIELDS",400,request,env);
  const po=form.get("po"),revision=Number(form.get("revision")),kind=form.get("kind");
  // Signed CSRF token is mandatory even when Origin matches, and the
  // authenticated owner remains protected by Cloudflare Access.
  if(!await verifyOwnerUploadCsrf(po,form.get("csrf"),env))
    return uploadError("FORM_SECURITY_TOKEN",403,request,env);
  if(!originMatches && !(fetchSite===null || fetchSite==="same-origin"||fetchSite==="same-site"))
    return uploadError("BROWSER_ORIGIN_CHECK",403,request,env);
  const rawReplace=form.get("replacesRevision");
  const replaced=rawReplace===""?null:Number(rawReplace);
  const file=form.get("document");
  if(typeof po!=="string"||!/^SBDD-20\d{2}-\d{7}$/.test(po) ||
     !Number.isInteger(revision)||revision<1||revision>999 ||
     (replaced!==null&&(!Number.isInteger(replaced)||replaced<1||replaced>=revision)) ||
     !["sections_1_3","section_4","nda","other"].includes(kind) ||
     !(file instanceof File)||file.size<8||file.size>5000000 ||
     !/\.pdf$/i.test(file.name)||file.name.length>180 ||
     !["application/pdf","application/octet-stream",""].includes(file.type))
    return uploadError("PDF_FILE_METADATA",400,request,env);
  if(env.JOURNEY_ENABLE_SANDBOX_AGREEMENT_SMOKE==="true" && env.JOURNEY_ENABLE_AGREEMENT_UPLOADS!=="true" &&
    (po!=="SBDD-2026-0000008"||!([100,101].includes(revision))||kind!=="other"||
     (revision===101&&replaced!==100)))return uploadError("TEST_PURCHASE_ORDER",403,request,env);
  // Section 4 stays closed until final-invoice delivery and settlement are linked.
  if(kind==="section_4")return invalid(404,request,env);
  const bytes=new Uint8Array(await file.arrayBuffer());
  if(bytes[0]!==37||bytes[1]!==80||bytes[2]!==68||bytes[3]!==70||bytes[4]!==45)
    return uploadError("PDF_HEADER",400,request,env);
  const order=await env.JOURNEY_DB.prepare(
    "SELECT id FROM journey_orders WHERE purchase_order=?"
  ).bind(po).first();
  if(!order)return uploadError("PO_NOT_FOUND",404,request,env);
  if(replaced!==null){
    const latest=await env.JOURNEY_DB.prepare(
      "SELECT revision,verification_state FROM journey_agreement_evidence "+
      "WHERE order_id=? AND agreement_kind=? ORDER BY revision DESC LIMIT 1"
    ).bind(order.id,kind).first();
    const top=await env.JOURNEY_DB.prepare(
      "SELECT COALESCE(MAX(revision),0) AS max_revision FROM journey_agreement_evidence WHERE order_id=?"
    ).bind(order.id).first();
    if(!latest||Number(latest.revision)!==replaced||latest.verification_state!=="rejected"||
       Number(top?.max_revision)+1!==revision)
      return uploadError("REUPLOAD_REVISION_MISMATCH",409,request,env);
  }
  const existing=await env.JOURNEY_DB.prepare(
    "SELECT verification_state FROM journey_agreement_evidence WHERE order_id=? AND revision=? AND agreement_kind=?"
  ).bind(order.id,revision,kind).first();
  if(existing)return uploadError("DOCUMENT_ALREADY_RECEIVED",409,request,env);
  const digest=await crypto.subtle.digest("SHA-256",bytes);
  const sha256=Array.from(new Uint8Array(digest)).map(x=>x.toString(16).padStart(2,"0")).join("");
  if(env.JOURNEY_ENABLE_SANDBOX_AGREEMENT_SMOKE==="true" && env.JOURNEY_ENABLE_AGREEMENT_UPLOADS!=="true" && sha256!=="bdc3718bb1103384c0988ae0b81b2c55a44182b6d993fa8f3436b53fa61e6ef5")
    return uploadError("TEST_FILE_FINGERPRINT_MISMATCH",403,request,env);
  const objectKey="sandbox/"+po+"/revision-"+revision+"/"+kind+"/"+crypto.randomUUID()+".pdf";
  const now=new Date().toISOString();
  try{
    await env.JOURNEY_PRIVATE_AGREEMENTS.put(objectKey,bytes,{
      httpMetadata:{contentType:"application/pdf",contentDisposition:"attachment"},
      customMetadata:{sha256,purchaseOrder:po,revision:String(revision),agreementKind:kind}
    });
    const inserted=await env.JOURNEY_DB.prepare(
      "INSERT OR IGNORE INTO journey_agreement_evidence(order_id,revision,agreement_kind,document_sha256,private_document_ref,received_at,recorded_by,verification_state) VALUES(?,?,?,?,?,?,?,'received')"
    ).bind(order.id,revision,kind,sha256,objectKey,now,env.JOURNEY_ALLOWED_OWNER_EMAIL).run();
    if(inserted.meta?.changes!==1)return uploadError("DB_RECORD_CONFLICT",409,request,env);
    return Response.redirect(url.origin+"/__private/invoice-review?po="+encodeURIComponent(po),303);
  }catch{
    // Fail closed; an object without a D1 row may need private owner cleanup.
    return uploadError("R2_OR_DB_STORAGE",503,request,env);
  }
}


function agreementParams(url) {
  const po=url.searchParams.get("po"), revision=Number(url.searchParams.get("revision")),kind=url.searchParams.get("kind");
  if(!/^SBDD-20\d{2}-\d{7}$/.test(po||"") ||
     !Number.isInteger(revision)||revision<1||revision>999 ||
     !["sections_1_3","section_4","nda","other"].includes(kind))return null;
  return {po,revision,kind};
}
async function storedAgreement(request,env,params) {
  const row=await env.JOURNEY_DB.prepare(
    "SELECT e.order_id,e.document_sha256,e.private_document_ref,e.verification_state "+
    "FROM journey_agreement_evidence e JOIN journey_orders o ON o.id=e.order_id "+
    "WHERE o.purchase_order=? AND e.revision=? AND e.agreement_kind=?"
  ).bind(params.po,params.revision,params.kind).first();
  if(!row || !row.private_document_ref?.startsWith(
       "sandbox/"+params.po+"/revision-"+params.revision+"/"+params.kind+"/"))return null;
  return row;
}
async function readAndHashAgreement(env,row) {
  const obj=await env.JOURNEY_PRIVATE_AGREEMENTS.get(row.private_document_ref);
  if(!obj||obj.size>5000000||obj.size<8)return null;
  const bytes=new Uint8Array(await obj.arrayBuffer());
  const digest=await crypto.subtle.digest("SHA-256",bytes);
  const hex=Array.from(new Uint8Array(digest)).map(x=>x.toString(16).padStart(2,"0")).join("");
  if(hex!==row.document_sha256 || bytes[0]!==37 || bytes[1]!==80 ||
    bytes[2]!==68||bytes[3]!==70||bytes[4]!==45)return null;
  return bytes;
}
async function ownerAgreementDownload(request,env) {
  const url=new URL(request.url);
  if(request.method!=="GET"||url.hostname!=="journey-sandbox.scruffybuttdigitaldesigns.com"||
    env.JOURNEY_ENABLE_PRIVATE_TEST!=="true"||!env.JOURNEY_PRIVATE_AGREEMENTS||!env.JOURNEY_DB)
    return invalid(404,request,env);
  if(!(await validOwnerAccessJwt(request,env)))return invalid(403,request,env);
  const params=agreementParams(url);
  if(!params)return invalid(400,request,env);
  if(params.kind==="section_4")return invalid(404,request,env);
  const row=await storedAgreement(request,env,params);
  if(!row)return invalid(404,request,env);
  const bytes=await readAndHashAgreement(env,row);
  if(!bytes)return response({status:"document-integrity-review-required"},409,request,env);
  return new Response(bytes,{headers:{
    "Content-Type":"application/pdf",
    "Content-Disposition":(url.searchParams.get("preview")==="1"?"inline":"attachment")+
      '; filename="'+params.po+"-r"+params.revision+"-"+params.kind+'.pdf"',
    "Cache-Control":"no-store, private","X-Content-Type-Options":"nosniff",
    "X-Frame-Options":"DENY","Content-Security-Policy":"default-src 'none'; sandbox",
    "X-Robots-Tag":"noindex,nofollow","Vary":"Cookie"
  }});
}

async function reviewSecurityToken(po,env,expiry=Math.floor(Date.now()/1000)+900){
  if(!env.JOURNEY_RATE_LIMIT_SALT||!/^SBDD-20\d{2}-\d{7}$/.test(po))return "";
  const enc=new TextEncoder(),key=await crypto.subtle.importKey("raw",enc.encode(env.JOURNEY_RATE_LIMIT_SALT),
    {name:"HMAC",hash:"SHA-256"},false,["sign","verify"]);
  const sig=await crypto.subtle.sign("HMAC",key,enc.encode("scruffy-agreement-review-v1|"+po+"|"+expiry));
  return String(expiry)+"."+Array.from(new Uint8Array(sig)).map(x=>x.toString(16).padStart(2,"0")).join("");
}
async function verifyReviewSecurityToken(po,token,env){
  if(typeof token!=="string"||!/^\d{10}\.[a-f0-9]{64}$/.test(token)||!env.JOURNEY_RATE_LIMIT_SALT)return false;
  const [rawExpiry,hex]=token.split("."),expiry=Number(rawExpiry),now=Math.floor(Date.now()/1000);
  if(!Number.isSafeInteger(expiry)||expiry<now||expiry>now+900)return false;
  const enc=new TextEncoder(),key=await crypto.subtle.importKey("raw",enc.encode(env.JOURNEY_RATE_LIMIT_SALT),
    {name:"HMAC",hash:"SHA-256"},false,["verify"]);
  return crypto.subtle.verify("HMAC",key,Uint8Array.from(hex.match(/../g),x=>parseInt(x,16)),
    enc.encode("scruffy-agreement-review-v1|"+po+"|"+rawExpiry));
}

async function ownerAgreementReview(request,env) {
  const url=new URL(request.url);
  if(request.method!=="POST"||url.hostname!=="journey-sandbox.scruffybuttdigitaldesigns.com"||
    (env.JOURNEY_ENABLE_AGREEMENT_REVIEWS!=="true" && env.JOURNEY_ENABLE_SANDBOX_AGREEMENT_SMOKE!=="true")||
    env.JOURNEY_ENABLE_PRIVATE_TEST!=="true"||!env.JOURNEY_PRIVATE_AGREEMENTS||!env.JOURNEY_DB)
    return invalid(404,request,env);
  if(!(await validOwnerAccessJwt(request,env)))return invalid(403,request,env);
  const site=request.headers.get("Sec-Fetch-Site");
  if(site==="cross-site")return invalid(403,request,env);
  if(!/^application\/x-www-form-urlencoded(?:;|$)/i.test(request.headers.get("Content-Type")||""))
    return invalid(400,request,env);
  const body=await request.text();
  if(body.length>3200)return invalid(400,request,env);
  const form=new URLSearchParams(body);
  const keys=["po","revision","kind","decision","reviewNote","attest","digest","csrf"];
  if([...form.keys()].some(k=>!keys.includes(k))||keys.some(k=>form.getAll(k).length!==1))
    return invalid(400,request,env);
  const p=new URL(url.origin);
  p.searchParams.set("po",form.get("po")||"");
  p.searchParams.set("revision",form.get("revision")||"");
  p.searchParams.set("kind",form.get("kind")||"");
  const params=agreementParams(p),decision=form.get("decision"),note=(form.get("reviewNote")||"").trim();
  if(!params||!["verified","rejected"].includes(decision)||note.length<10||note.length>1000||
    form.get("attest")!=="yes"||!(/^[a-f0-9]{64}$/.test(form.get("digest")||"")))
    return invalid(400,request,env);
  if(params.kind==="section_4")return invalid(404,request,env);
  if(!await verifyReviewSecurityToken(params.po,form.get("csrf"),env))
    return invalid(403,request,env);
  if(env.JOURNEY_ENABLE_SANDBOX_AGREEMENT_SMOKE==="true" && env.JOURNEY_ENABLE_AGREEMENT_REVIEWS!=="true" &&
    (params.po!=="SBDD-2026-0000008"||params.revision!==100||params.kind!=="other"||decision!=="rejected"))
    return invalid(403,request,env);
  const row=await storedAgreement(request,env,params);
  if(!row||row.verification_state!=="received"||form.get("digest")!==row.document_sha256)
    return invalid(409,request,env);
  // Confirm that the exact file the owner reviewed still matches the D1 fingerprint.
  if(!await readAndHashAgreement(env,row))return invalid(409,request,env);
  const now=new Date().toISOString();
  const reviewer=env.JOURNEY_ALLOWED_OWNER_EMAIL;
  if(!reviewer)return invalid(503,request,env);
  // D1 batch uses a transactional commit: evidence state and audit record move together.
  const updates=await env.JOURNEY_DB.batch([
    env.JOURNEY_DB.prepare(
      "UPDATE journey_agreement_evidence SET verification_state=?,verified_at=?,verified_by=? "+
      "WHERE order_id=? AND revision=? AND agreement_kind=? AND document_sha256=? AND verification_state='received'"
    ).bind(decision,decision==="verified"?now:null,decision==="verified"?reviewer:null,
      row.order_id,params.revision,params.kind,row.document_sha256),
    env.JOURNEY_DB.prepare(
      "INSERT INTO journey_agreement_reviews(order_id,revision,agreement_kind,document_sha256,decision,reviewer,reviewed_at,review_note) "+
      "SELECT order_id,revision,agreement_kind,document_sha256,?,?,?,? FROM journey_agreement_evidence "+
      "WHERE order_id=? AND revision=? AND agreement_kind=? AND document_sha256=? AND verification_state=? "+
      "AND ((?='verified' AND verified_at=?) OR (?='rejected' AND verified_at IS NULL))"
    ).bind(decision,reviewer,now,note,row.order_id,params.revision,params.kind,
      row.document_sha256,decision,decision,now,decision)
  ]);
  if(updates[0]?.meta?.changes!==1 || updates[1]?.meta?.changes!==1)
    return response({status:"review-conflict-or-already-recorded"},409,request,env);
  return Response.redirect(url.origin+"/__private/invoice-review?po="+encodeURIComponent(params.po),303);
}


const sandboxCopyrightPdfAssets=Object.freeze({
  "preview-template":{
    key:"sandbox/templates/copyright-transfer-c23a2a52.pdf", size:1225554, type:"application/pdf",
    algorithm:"SHA-256", digest:"c23a2a52517692ff6a7018836ded7b878d3d63d3d79b1e1b694a05e356537327"
  },
  "preview-engine":{
    key:"sandbox/templates/pdf-lib-1.17.1.min.js", size:525099, type:"text/javascript; charset=utf-8",
    algorithm:"SHA-384", digest:"c1e300070ae5b40ea3591f030def49a796e593eb59421eee8290ac177270480e7759933dff5e0f8d2e4b009347363008"
  }
});
const sandboxCopyrightPdfEngineLicense=`/*
MIT License

Copyright (c) 2019 Andrew Dillon

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
`;
const copyrightClientPath="/__private/copyright-sign";
const copyrightOwnerPath="/__private/copyright-countersign";
const copyrightInvitationSubject=po=>"[SANDBOX TEST] Sign copyright agreement — "+po;
const copyrightCountersignSubject=po=>"[SANDBOX TEST] Countersign copyright agreement — "+po;
const copyrightProjectDeliverySubject=po=>"[SANDBOX TEST] Project delivery ready — "+po;
const projectDownloadVerifiedSubject=po=>"[SANDBOX TEST] Project download verified — "+po;
const copyrightEmailId=/^[a-f0-9-]{36}$/i;

function sandboxCopyrightSigningEnabled(env){
  const email=env.JOURNEY_SANDBOX_COPYRIGHT_CLIENT_EMAIL;
  return env.JOURNEY_ENABLE_SANDBOX_COPYRIGHT_SIGNING==="true"&&env.JOURNEY_ENABLE_PRIVATE_TEST==="true"&&
    env.JOURNEY_ENABLE_INTAKE==="false"&&env.JOURNEY_ENABLE_OUTBOUND==="false"&&
    env.JOURNEY_ENABLE_ASANA==="false"&&!!env.JOURNEY_SANDBOX_COPYRIGHT_CLIENT_AUD&&
    !!env.JOURNEY_SANDBOX_COPYRIGHT_OWNER_AUD&&
    env.JOURNEY_SANDBOX_COPYRIGHT_CLIENT_AUD!==env.JOURNEY_ACCESS_AUD&&
    env.JOURNEY_SANDBOX_COPYRIGHT_CLIENT_AUD!==env.JOURNEY_SANDBOX_COPYRIGHT_OWNER_AUD&&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email||"")&&
    !!env.JOURNEY_ALLOWED_OWNER_EMAIL&&env.JOURNEY_ALLOWED_OWNER_EMAIL.toLowerCase()!==email.toLowerCase();
}

function readCopyrightSignature(form){
  const name=clean(form.name);
  const strokes=form.strokes;
  if(form.consent!==true||!/^[A-Za-zÀ-ÖØ-öø-ÿ .'-]{2,100}$/.test(name)||!/[A-Za-zÀ-ÖØ-öø-ÿ]/.test(name)||
     !Array.isArray(strokes)||!strokes.length||strokes.length>48)return null;
  let count=0,ink=0;
  for(const stroke of strokes){
    if(!Array.isArray(stroke)||stroke.length<2||(count+=stroke.length)>1400)return null;
    for(const [index,point] of stroke.entries()){
      if(!Array.isArray(point)||point.length!==2||!point.every(Number.isInteger)||
         point[0]<0||point[0]>640||point[1]<0||point[1]>180)return null;
      if(index)ink+=Math.hypot(point[0]-stroke[index-1][0],point[1]-stroke[index-1][1]);
    }
  }
  return ink>=8?{name,strokes}:null;
}

function sandboxSigningUrl(role,po){
  return "https://"+resendSandboxHost+(role==="client"?copyrightClientPath:copyrightOwnerPath)+"?po="+encodeURIComponent(po);
}

async function recordCopyrightSigningDelivery(env,event,eventId){
  const po=env.JOURNEY_SANDBOX_COPYRIGHT_PO;
  const invitation=event?.subject===copyrightInvitationSubject(po);
  const ownerNotice=event?.subject===copyrightCountersignSubject(po);
  const projectDelivery=event?.subject===copyrightProjectDeliverySubject(po);
  const downloadNotice=event?.subject===projectDownloadVerifiedSubject(po);
  if(!invitation&&!ownerNotice&&!projectDelivery&&!downloadNotice)return null;
  const recipient=ownerNotice||downloadNotice?env.JOURNEY_ALLOWED_OWNER_EMAIL:env.JOURNEY_SANDBOX_COPYRIGHT_CLIENT_EMAIL;
  if(!Array.isArray(event.to)||event.to.length!==1||clean(event.to[0]).toLowerCase()!==recipient?.toLowerCase()||
     !copyrightEmailId.test(event.email_id||""))return 200;
  const table=downloadNotice?"journey_sandbox_delivery_download_evidence":
    projectDelivery?"journey_sandbox_project_closeout":"journey_sandbox_copyright_signing";
  const messageColumn=downloadNotice?"owner_notice_id":projectDelivery?"notice_id":invitation?"invite_message_id":"countersign_message_id";
  const deliveryColumn=downloadNotice?"owner_notice_delivered_at":projectDelivery?"notice_delivered_at":
    invitation?"invite_delivered_at":"countersign_delivered_at";
  const db=env.JOURNEY_DB;
  const row=await db.prepare("SELECT s.order_id,s.revision FROM "+table+" s JOIN journey_orders o "+
    "ON o.id=s.order_id WHERE o.purchase_order=? AND s."+messageColumn+"=?").bind(po,event.email_id).first();
  if(!row)return 503;
  const stamp=new Date().toISOString();
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO journey_provider_events(provider,event_id,received_at,event_type,order_id,outcome) "+
      "VALUES('resend',?,?,?,?, 'verified')").bind(eventId,stamp,downloadNotice?"sandbox.project-download-verified.email.delivered":
        projectDelivery?"sandbox.project-delivery.email.delivered":invitation?"sandbox.copyright-invite.email.delivered":
        "sandbox.copyright-countersign.email.delivered",row.order_id),
    db.prepare("UPDATE "+table+" SET "+deliveryColumn+"=COALESCE("+deliveryColumn+",?) "+
      "WHERE order_id=? AND revision=? AND "+messageColumn+"=?").bind(stamp,row.order_id,row.revision,event.email_id)
  ]);
  return 200;
}

async function copyrightSigningCopy(draft,row,env){
  const template=sandboxCopyrightPdfAssets["preview-template"];
  const stored=await env.JOURNEY_PRIVATE_AGREEMENTS?.get(template.key);
  if(stored?.size!==template.size||template.digest!==draft.templateSha256)throw Error("Signing template unavailable");
  const bytes=await stored.arrayBuffer();
  if(hex(new Uint8Array(await crypto.subtle.digest(template.algorithm,bytes)))!==draft.templateSha256)
    throw Error("Signing template mismatch");
  const signatures=["client","owner"].flatMap(role=>row?.[role+"_signature"]?[{
    role,...JSON.parse(row[role+"_signature"])
  }]:[]);
  return buildCopyrightPreviewPdf(signingPdfLibrary,bytes,draft.fields,signatures,true);
}

async function notifySandboxCopyrightCountersign(env,draft,row,orderId){
  const db=env.JOURNEY_DB, po=draft.purchaseOrder, revision=draft.revision;
  const title="[SANDBOX TEST] Countersign copyright transfer | "+po;
  const url=sandboxSigningUrl("owner",po);
  const notes="Client signature recorded on the approved sandbox agreement. Review and countersign in the private website. "+url;
  const assignee=env.JOURNEY_SANDBOX_ASANA_REVIEW_OWNER_GID;
  if(!env.ASANA_PAT||!/^\d+$/.test(assignee||"")||!/^\d+$/.test(draft.asanaTaskGid))return;
  const path="https://app.asana.com/api/1.0/tasks/"+draft.asanaTaskGid+"/subtasks";
  let task=row.countersign_task_gid||await findAsanaTask(env,new URL(path),title,notes,assignee);
  if(!task){
    const claimId="sandbox-copyright-countersign-"+po+"-"+revision;
    const claim=await db.prepare("INSERT OR IGNORE INTO journey_events(event_id,order_id,event_type,happened_at) "+
      "VALUES (?,?,'sandbox-copyright-countersign-asana-attempt',?)").bind(claimId,orderId,new Date().toISOString()).run();
    if(claim.meta?.changes!==1)return;
    const response=await fetch(path,{method:"POST",headers:{"Authorization":"Bearer "+env.ASANA_PAT,
      "Content-Type":"application/json"},body:JSON.stringify({data:{name:title,notes,assignee}}),
      signal:AbortSignal.timeout(8000)});
    if(!response.ok){
      if([400,401,403,404,422,429].includes(response.status))await db.prepare(
        "DELETE FROM journey_events WHERE event_id=? AND order_id=?").bind(claimId,orderId).run();
      return;
    }
    const id=(await response.json()).data?.gid;
    if(!/^\d+$/.test(id||""))return;
    task=id;
  }
  await db.prepare("UPDATE journey_sandbox_copyright_signing SET countersign_task_gid=? "+
    "WHERE order_id=? AND revision=? AND countersign_task_gid IS NULL").bind(task,orderId,revision).run();
  if(row.countersign_message_id)return;
  const message=await emailViaResend(env,env.JOURNEY_ALLOWED_OWNER_EMAIL,copyrightCountersignSubject(po),
    '<p>The fictional client signature was saved. <a href="'+escapeHtml(url)+'">Review and countersign the sandbox agreement</a>.</p>',
    "sandbox-copyright-owner-"+po+"-"+revision,true);
  if(copyrightEmailId.test(message||""))await db.prepare("UPDATE journey_sandbox_copyright_signing SET countersign_message_id=? "+
    "WHERE order_id=? AND revision=? AND countersign_message_id IS NULL").bind(message,orderId,revision).run();
}

async function fileSandboxCopyrightAgreement(env,draft,row,orderId,actor){
  const db=env.JOURNEY_DB, po=draft.purchaseOrder, revision=draft.revision;
  if(!row.final_ref){
    const bytes=await copyrightSigningCopy(draft,row,env);
    const digest=hex(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)));
    const ref="sandbox/"+po+"/revision-"+revision+"/section_4/"+digest+".pdf";
    await env.JOURNEY_PRIVATE_AGREEMENTS.put(ref,bytes,{httpMetadata:{contentType:"application/pdf"},
      customMetadata:{sha256:digest,purchaseOrder:po,draftSha256:row.draft_sha256}});
    if(!await readAndHashAgreement(env,{private_document_ref:ref,document_sha256:digest}))throw Error("Cannot confirm the filed PDF");
    await db.prepare("INSERT OR IGNORE INTO journey_agreement_evidence(order_id,revision,agreement_kind,document_sha256,private_document_ref,received_at,recorded_by) "+
      "VALUES(?,?,'section_4',?,?,?,?)").bind(orderId,revision,digest,ref,new Date().toISOString(),actor).run();
    const saved=await db.prepare("SELECT document_sha256,private_document_ref FROM journey_agreement_evidence "+
      "WHERE order_id=? AND revision=? AND agreement_kind='section_4'").bind(orderId,revision).first();
    if(saved?.document_sha256!==digest||saved.private_document_ref!==ref)throw Error("Existing agreement needs review");
    await db.prepare("UPDATE journey_sandbox_copyright_signing SET final_ref=?,final_sha256=? "+
      "WHERE order_id=? AND revision=? AND final_ref IS NULL AND owner_signature IS NOT NULL")
      .bind(ref,digest,orderId,revision).run();
  }
  if(row.asana_completed||!/^\d+$/.test(row.countersign_task_gid||""))return;
  const task=await fetch("https://app.asana.com/api/1.0/tasks/"+row.countersign_task_gid,{
    method:"PUT",headers:{"Authorization":"Bearer "+env.ASANA_PAT,"Content-Type":"application/json"},
    body:JSON.stringify({data:{completed:true}}),signal:AbortSignal.timeout(8000)
  });
  if(task.ok&&(await task.json()).data?.completed===true)
    await db.prepare("UPDATE journey_sandbox_copyright_signing SET asana_completed=1 "+
      "WHERE order_id=? AND revision=? AND final_ref IS NOT NULL").bind(orderId,revision).run();
}

function sandboxCloseoutRecord(db,orderId,revision){
  return db.prepare("SELECT * FROM journey_sandbox_project_closeout WHERE order_id=? AND revision=?")
    .bind(orderId,revision).first();
}
function sandboxDownloadEvidence(db,orderId,revision){
  return db.prepare("SELECT * FROM journey_sandbox_delivery_download_evidence WHERE order_id=? AND revision=?")
    .bind(orderId,revision).first();
}
async function sandboxCloseoutArchive(env,record){
  const stored=await env.JOURNEY_PRIVATE_AGREEMENTS.get(record.archive_ref);
  if(!stored||stored.size<22||stored.size>5100000)return null;
  const bytes=await stored.arrayBuffer();
  const digest=hex(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)));
  return digest===record.archive_sha256?bytes:null;
}

async function syncSandboxDeliveryTask(env,draft,orderId,closeout){
  if(closeout.delivery_task_gid)return closeout.delivery_task_gid;
  const {purchaseOrder:po,revision,asanaTaskGid:parent}=draft;
  const assignee=env.JOURNEY_SANDBOX_ASANA_REVIEW_OWNER_GID;
  if(!env.ASANA_PAT||!/^\d+$/.test(parent)||!/^\d+$/.test(assignee||""))return null;
  const path="https://app.asana.com/api/1.0/tasks/"+parent+"/subtasks";
  const title="[SANDBOX TEST] Confirm project delivery | "+po;
  const notes="The fictional client opened the encrypted delivery package. Confirm delivery and complete the project on the internal website. "+
    sandboxSigningUrl("owner",po);
  const db=env.JOURNEY_DB;
  let task=await findAsanaTask(env,new URL(path),title,notes,assignee);
  if(!task){
    const attempt="sandbox-delivery-asana-"+po+"-"+revision;
    const claim=await db.prepare("INSERT OR IGNORE INTO journey_events(event_id,order_id,event_type,happened_at) "+
      "VALUES (?,?,'sandbox-delivery-asana-attempt',?)").bind(attempt,orderId,new Date().toISOString()).run();
    if(claim.meta?.changes!==1)return null;
    const response=await fetch(path,{method:"POST",headers:{"Authorization":"Bearer "+env.ASANA_PAT,
      "Content-Type":"application/json"},body:JSON.stringify({data:{name:title,notes,assignee}}),
      signal:AbortSignal.timeout(8000)});
    if(!response.ok){
      if([400,401,403,404,422,429].includes(response.status))await db.prepare(
        "DELETE FROM journey_events WHERE event_id=? AND order_id=?").bind(attempt,orderId).run();
      return null;
    }
    const id=(await response.json()).data?.gid;
    if(!/^\d+$/.test(id||""))return null;
    task=id;
  }
  await db.prepare("UPDATE journey_sandbox_project_closeout SET delivery_task_gid=? "+
    "WHERE order_id=? AND revision=? AND delivery_task_gid IS NULL").bind(task,orderId,revision).run();
  return task;
}

async function releaseSandboxProject(env,draft,orderId,signed,closeout){
  const db=env.JOURNEY_DB, {purchaseOrder:po,revision}=draft;
  if(!closeout||!await sandboxDownloadEvidence(db,orderId,revision)){
    if(closeout?.confirmed_at)return false;
    const evidence=await db.prepare("SELECT document_sha256,private_document_ref FROM journey_agreement_evidence "+
      "WHERE order_id=? AND revision=? AND agreement_kind='section_4'").bind(orderId,revision).first();
    if(evidence?.document_sha256!==signed.final_sha256||evidence.private_document_ref!==signed.final_ref)return false;
    const agreement=await readAndHashAgreement(env,evidence);
    if(!agreement)return false;
    const artifact=sandboxDeliveryGraphic(po);
    const receiptCode=randomToken();
    const artifactSha256=hex(new Uint8Array(await crypto.subtle.digest("SHA-256",artifact)));
    const manifest=encoder.encode(JSON.stringify({purchaseOrder:po,revision,sandbox:true,files:[
      {name:"signed-copyright-agreement.pdf",sha256:signed.final_sha256},
      {name:"Graphics/sandbox-project-graphic.svg",sha256:artifactSha256}
    ]},null,2)+"\n");
    const archive=await buildSandboxDeliveryArchive([["signed-copyright-agreement.pdf",agreement],
      ["Graphics/sandbox-project-graphic.svg",artifact],["manifest.json",manifest],
      ["download-receipt.txt",encoder.encode(receiptCode+"\n")]],po);
    const digest=hex(new Uint8Array(await crypto.subtle.digest("SHA-256",archive)));
    const ref="sandbox/"+po+"/revision-"+revision+"/delivery/"+digest+".zip";
    await env.JOURNEY_PRIVATE_AGREEMENTS.put(ref,archive,{httpMetadata:{contentType:"application/zip"},
      customMetadata:{sha256:digest,purchaseOrder:po}});
    const preparedAt=new Date().toISOString();
    const record=closeout?
      db.prepare("UPDATE journey_sandbox_project_closeout SET archive_sha256=?,archive_ref=?,prepared_at=?,"+
        "notice_id=NULL,notice_delivered_at=NULL WHERE order_id=? AND revision=? AND archive_sha256=? "+
        "AND confirmed_at IS NULL AND NOT EXISTS (SELECT 1 FROM journey_sandbox_delivery_download_evidence "+
        "WHERE order_id=? AND revision=?)")
        .bind(digest,ref,preparedAt,orderId,revision,closeout.archive_sha256,orderId,revision):
      db.prepare("INSERT OR IGNORE INTO journey_sandbox_project_closeout "+
        "(order_id,revision,agreement_sha256,archive_sha256,archive_ref,prepared_at) VALUES (?,?,?,?,?,?)")
        .bind(orderId,revision,signed.final_sha256,digest,ref,preparedAt);
    await db.batch([
      record,
      db.prepare("INSERT OR IGNORE INTO journey_sandbox_delivery_download_evidence "+
        "(order_id,revision,archive_sha256,receipt_sha256,prior_archive_ref,prior_archive_sha256,prior_notice_id,prior_notice_delivered_at) "+
        "SELECT order_id,revision,archive_sha256,?,?,?,?,? "+
        "FROM journey_sandbox_project_closeout WHERE order_id=? AND revision=? AND archive_sha256=?")
        .bind(await sha(receiptCode),closeout?.archive_ref??null,closeout?.archive_sha256??null,
          closeout?.notice_id??null,closeout?.notice_delivered_at??null,orderId,revision,digest)
    ]);
    closeout=await sandboxCloseoutRecord(db,orderId,revision);
  }
  if(closeout.agreement_sha256!==signed.final_sha256||!await sandboxCloseoutArchive(env,closeout))return false;
  const transfer=await sandboxDownloadEvidence(db,orderId,revision);
  if(transfer?.archive_sha256!==closeout.archive_sha256)return false;
  if(closeout.notice_id)return true;
  const url=sandboxSigningUrl("client",po);
  const notice=await emailViaResend(env,env.JOURNEY_SANDBOX_COPYRIGHT_CLIENT_EMAIL,copyrightProjectDeliverySubject(po),
    '<p>Your fictional delivery package is available. <a href="'+escapeHtml(url)+'">Open private sandbox delivery</a>.</p>',
    "sandbox-project-delivery-encrypted-"+po+"-"+revision,true);
  if(!copyrightEmailId.test(notice||""))return false;
  const stamp=new Date().toISOString();
  await db.batch([
    db.prepare("UPDATE journey_sandbox_project_closeout SET notice_id=? WHERE order_id=? AND revision=? AND notice_id IS NULL")
      .bind(notice,orderId,revision),
    db.prepare("UPDATE journey_orders SET stage='delivery',updated_at=? WHERE id=? AND stage='invoice' "+
      "AND EXISTS (SELECT 1 FROM journey_sandbox_project_closeout WHERE order_id=? AND revision=? AND notice_id=?)")
      .bind(stamp,orderId,orderId,revision,notice)
  ]);
  return true;
}

async function notifySandboxVerifiedDownload(env,draft,orderId,closeout,transfer){
  if(!transfer?.opened_at||!await syncSandboxDeliveryTask(env,draft,orderId,closeout))return false;
  if(transfer.owner_notice_id)return true;
  const po=draft.purchaseOrder;
  const message=await emailViaResend(env,env.JOURNEY_ALLOWED_OWNER_EMAIL,projectDownloadVerifiedSubject(po),
    '<p>The fictional client opened the protected archive. <a href="'+escapeHtml(sandboxSigningUrl("owner",po))+
    '">Review and confirm delivery</a>.</p>',"sandbox-project-download-verified-"+po+"-"+draft.revision,true);
  if(!copyrightEmailId.test(message||""))return false;
  await env.JOURNEY_DB.prepare("UPDATE journey_sandbox_delivery_download_evidence SET owner_notice_id=? "+
    "WHERE order_id=? AND revision=? AND owner_notice_id IS NULL")
    .bind(message,orderId,draft.revision).run();
  return true;
}

async function confirmSandboxProjectDelivery(env,draft,orderId,closeout,actor){
  if(!closeout.notice_delivered_at||!closeout.delivery_task_gid||!await sandboxCloseoutArchive(env,closeout))return false;
  const {revision,asanaTaskGid:parent,purchaseOrder:po}=draft, db=env.JOURNEY_DB;
  const base="https://app.asana.com/api/1.0/tasks/";
  const headers={"Authorization":"Bearer "+env.ASANA_PAT,"Content-Type":"application/json"};
  const details=await fetch(base+parent+"?opt_fields=gid,name,memberships.project.gid",{headers,signal:AbortSignal.timeout(5000)});
  if(!details.ok)return false;
  const project=(await details.json()).data;
  if(project?.gid!==parent||project.name!=="[SANDBOX TEST] New Project | "+po||
     !project.memberships?.some(membership=>membership.project?.gid===env.ASANA_INTAKE_PROJECT_GID))return false;
  if(!closeout.confirmed_at){
    const stamp=new Date().toISOString();
    await db.batch([
      db.prepare("UPDATE journey_sandbox_project_closeout SET confirmed_at=?,confirmed_by=? "+
        "WHERE order_id=? AND revision=? AND confirmed_at IS NULL AND notice_delivered_at IS NOT NULL "+
        "AND EXISTS (SELECT 1 FROM journey_orders WHERE id=? AND stage='delivery')")
        .bind(stamp,actor,orderId,revision,orderId),
      db.prepare("UPDATE journey_orders SET stage='completed',updated_at=? WHERE id=? AND stage='delivery' "+
        "AND EXISTS (SELECT 1 FROM journey_sandbox_project_closeout WHERE order_id=? AND revision=? AND confirmed_at IS NOT NULL)")
        .bind(stamp,orderId,orderId,revision)
    ]);
  }
  const current=await sandboxCloseoutRecord(db,orderId,revision);
  if(!current.confirmed_at)return false;
  if(current.asana_completed)return true;
  const review=await findAsanaTask(env,new URL(base+parent+"/subtasks"),"[SANDBOX TEST] Review copyright transfer | "+po);
  for(const task of [review,closeout.delivery_task_gid,parent].filter(Boolean)){
    if(!/^\d+$/.test(task))return false;
    const response=await fetch(base+task,{method:"PUT",headers,body:JSON.stringify({data:{completed:true}}),
      signal:AbortSignal.timeout(8000)});
    if(!response.ok||(await response.json()).data?.completed!==true)return false;
  }
  await db.prepare("UPDATE journey_sandbox_project_closeout SET asana_completed=1 WHERE order_id=? AND revision=? AND confirmed_at IS NOT NULL")
    .bind(orderId,revision).run();
  return true;
}

function sandboxPaidRecords(db,orderId,revision){
  return db.prepare("SELECT invoice_id,evidence_sha256,artifacts_json,recorded_at FROM journey_sandbox_paid_financial_records "+
    "WHERE order_id=? AND revision=?").bind(orderId,revision).first();
}

async function fileSandboxPaidRecords(env,order,draft,existing){
  if(existing)return existing.invoice_id===draft.invoiceId&&existing.evidence_sha256===draft.paymentEvidenceSha256;
  const db=env.JOURNEY_DB;
  const release=await sandboxSection4Status(env,draft.purchaseOrder);
  if(!release.available||release.invoice.invoice_id!==draft.invoiceId||release.evidenceHash!==draft.paymentEvidenceSha256)return false;
  const token=await paypalAuth(env,{forWebhook:false});
  const provider=await sandboxProviderInvoice(draft.invoiceId,{Authorization:"Bearer "+token},order,release.invoice.expected_cents);
  const proof=nativePaymentEvidence(provider,{invoice_id:draft.invoiceId,purchase_order:draft.purchaseOrder,expected_cents:release.invoice.expected_cents});
  if(!proof||!(await sandboxSection4Status(env,draft.purchaseOrder,proof)).available)return false;
  const {results:ledger}=await db.prepare("SELECT transaction_id,amount_cents,received_at,verified_at FROM journey_verified_payment_ledger "+
    "WHERE provider='paypal' AND order_id=? AND invoice_id=? AND verification_source='paypal-invoice-verified' ORDER BY transaction_id")
    .bind(order.id,draft.invoiceId).all();
  if(ledger.length!==proof.entries.length||proof.entries.some(entry=>!ledger.some(tx=>tx.transaction_id===entry.transactionId&&
      tx.amount_cents===entry.amountCents&&tx.received_at===entry.receivedAt)))return false;
  const quote=await db.prepare("SELECT snapshot_json FROM journey_sandbox_invoice_reviews WHERE order_id=? AND purchase_order=?")
    .bind(order.id,draft.purchaseOrder).first();
  const snapshot=JSON.parse(quote?.snapshot_json||"null");
  if(snapshot?.totalCents!==proof.amountCents||!Array.isArray(snapshot.lines))return false;
  const {invoice,receipt}=await buildSandboxPaidRecords({provider,proof,verifiedAt:release.invoice.settled_at,lines:snapshot.lines});
  const artifacts={};
  const source=encoder.encode(JSON.stringify(provider));
  const prefix="sandbox/"+draft.purchaseOrder+"/revision-"+draft.revision+"/invoices/";
  for(const [kind,bytes,type,extension] of [
    ["paid-invoice",invoice,"application/pdf","pdf"],["receipt",receipt,"application/pdf","pdf"],
    ["paypal-source",source,"application/json","json"]
  ]){
    const digest=hex(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)));
    const ref=prefix+kind+"-"+digest+"."+extension;
    await env.JOURNEY_PRIVATE_AGREEMENTS.put(ref,bytes,{httpMetadata:{contentType:type},
      customMetadata:{sha256:digest,invoiceId:draft.invoiceId}});
    const stored=await env.JOURNEY_PRIVATE_AGREEMENTS.get(ref);
    if(stored?.size!==bytes.length||
       hex(new Uint8Array(await crypto.subtle.digest("SHA-256",await stored.arrayBuffer())))!==digest)return false;
    artifacts[kind]={ref,sha256:digest};
  }
  await db.prepare("INSERT OR IGNORE INTO journey_sandbox_paid_financial_records "+
    "(order_id,revision,invoice_id,evidence_sha256,artifacts_json,recorded_at) VALUES (?,?,?,?,?,?)")
    .bind(order.id,draft.revision,draft.invoiceId,draft.paymentEvidenceSha256,JSON.stringify(artifacts),new Date().toISOString()).run();
  return true;
}

const signedIntakeKinds=["customer-agreement","liability-acknowledgment"];
function sandboxSignedIntakeAgreements(db,orderId,revision){
  return db.prepare("SELECT * FROM journey_sandbox_signed_intake_agreements WHERE order_id=? AND revision=?")
    .bind(orderId,revision).first();
}
async function verifySandboxSignedIntakeAgreements(env,filing){
  if(!filing)return false;
  const files=await Promise.all(signedIntakeKinds.map(kind=>{
    const key=kind.replaceAll("-","_");
    return readAndHashAgreement(env,{private_document_ref:filing[key+"_ref"],document_sha256:filing[key+"_sha256"]});
  }));
  return files.every(Boolean);
}
async function fileSandboxSignedIntakeAgreements(request,env,order,draft,actor,scope){
  const problem=(message,status=400)=>response({message},status,request,env);
  if(request.headers.get("Origin")!==new URL(request.url).origin)return invalid(403,request,env);
  if(!request.headers.get("Content-Type")?.toLowerCase().startsWith("multipart/form-data;")||
     Number(request.headers.get("Content-Length")||0)>10100000)
    return problem("Choose two PDF files, up to 5 MB each.",413);
  const form=await request.formData().catch(()=>null);
  if(!form||!await sandboxOwnerFormToken(request,env,form.get("csrf"),scope))
    return invalid(403,request,env);
  if(form.get("attestation")!=="reviewed"||
     [...form.keys()].length!==4||signedIntakeKinds.some(kind=>form.getAll(kind).length!==1))
    return problem("Select both PDFs and confirm you reviewed the signatures.");
  const files=[];
  for(const kind of signedIntakeKinds){
    const document=form.get(kind);
    if(!(document instanceof File)||!document.name.toLowerCase().endsWith(".pdf")||
       document.size<8||document.size>5000000||
       !["","application/pdf","application/octet-stream"].includes(document.type))
      return problem("Choose two separate PDF files, up to 5 MB each.");
    const bytes=new Uint8Array(await document.arrayBuffer());
    if(new TextDecoder().decode(bytes.subarray(0,5))!=="%PDF-")
      return problem("One selected file is not a readable PDF.");
    try{await signingPdfLibrary.PDFDocument.load(bytes,{updateMetadata:false});}
    catch{return problem("One selected PDF is locked or cannot be read.");}
    const digest=hex(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)));
    const ref="sandbox/"+draft.purchaseOrder+"/revision-"+draft.revision+"/agreements/"+kind+"/"+digest+".pdf";
    files.push({bytes,digest,ref});
  }
  if(files[0].digest===files[1].digest)return problem("Choose a different PDF for each agreement.");
  const db=env.JOURNEY_DB;
  const matches=(saved)=>saved?.customer_agreement_sha256===files[0].digest&&
    saved?.liability_acknowledgment_sha256===files[1].digest;
  const previous=await sandboxSignedIntakeAgreements(db,order.id,draft.revision);
  if(previous)return matches(previous)?response({saved:true},200,request,env):
    problem("This PO revision already has a filed pair. Review the existing copies first.",409);
  for(const file of files){
    await env.JOURNEY_PRIVATE_AGREEMENTS.put(file.ref,file.bytes,{httpMetadata:{contentType:"application/pdf"},
      customMetadata:{sha256:file.digest,purchaseOrder:draft.purchaseOrder}});
    if(!await readAndHashAgreement(env,{private_document_ref:file.ref,document_sha256:file.digest}))
      return problem("Cloudflare could not verify the stored PDF. Please retry.",503);
  }
  await db.prepare("INSERT OR IGNORE INTO journey_sandbox_signed_intake_agreements(order_id,revision,customer_agreement_ref,"+
    "customer_agreement_sha256,liability_acknowledgment_ref,liability_acknowledgment_sha256,attested_by,attested_at) "+
    "VALUES (?,?,?,?,?,?,?,?)").bind(order.id,draft.revision,files[0].ref,files[0].digest,files[1].ref,files[1].digest,
      actor,new Date().toISOString()).run();
  return matches(await sandboxSignedIntakeAgreements(db,order.id,draft.revision))?response({saved:true},200,request,env):
    problem("A different signed pair was filed while this upload was running.",409);
}

function sandboxProjectPdf(bytes,filename,inline){
  return new Response(bytes,{headers:{...commonHeaders,"Vary":"Cookie","Content-Type":"application/pdf",
    "Content-Disposition":(inline?"inline":"attachment")+'; filename="'+filename+'"',
    "Content-Security-Policy":"default-src 'none'; sandbox; frame-ancestors 'none'"}});
}

async function sandboxCopyrightSigningAction(request,env,order,draft,draftHash,role){
  const db=env.JOURNEY_DB, po=draft.purchaseOrder, revision=draft.revision;
  const client=env.JOURNEY_SANDBOX_COPYRIGHT_CLIENT_EMAIL.toLowerCase();
  const actor=jwtJson(request.headers.get("Cf-Access-Jwt-Assertion").split(".")[1]).email.toLowerCase();
  const select=()=>db.prepare("SELECT * FROM journey_sandbox_copyright_signing WHERE order_id=? AND revision=?")
    .bind(order.id,revision).first();
  let row=await select();
  const closeout=row?.final_ref?await sandboxCloseoutRecord(db,order.id,revision):null;
  const transfer=closeout?await sandboxDownloadEvidence(db,order.id,revision):null;
  const now=new Date(), stamp=now.toISOString(), owner=role==="owner";
  const url=new URL(request.url);
  const finance=owner&&row?.final_ref?await sandboxPaidRecords(db,order.id,revision):null;
  const intake=await sandboxSignedIntakeAgreements(db,order.id,revision);
  if(row&&(row.draft_sha256!==draftHash||row.client_email!==client))return invalid(409,request,env);
  const deliveryAccess=!!closeout?.notice_id&&(!!intake||!!closeout.confirmed_at)&&
    Date.parse(closeout.prepared_at)+7*86400000>now.getTime();
  if(!owner&&!deliveryAccess&&(!row||!row.invite_message_id||row.expires_at<=stamp))return invalid(403,request,env);
  const scope="copyright-signing:"+role+":"+po+":"+draftHash;
  const format=url.searchParams.get("format");
  if(format!==null){
    if(format==="file-intake-agreements"){
      if(!owner||request.method!=="POST")return invalid(403,request,env);
      return fileSandboxSignedIntakeAgreements(request,env,order,draft,actor,scope);
    }
    if(request.method==="GET"&&owner&&intake&&signedIntakeKinds.includes(format)){
      const key=format.replaceAll("-","_");
      const bytes=await readAndHashAgreement(env,{private_document_ref:intake[key+"_ref"],document_sha256:intake[key+"_sha256"]});
      if(!bytes)return invalid(503,request,env);
      return sandboxProjectPdf(bytes,po+"-"+format+".pdf",url.searchParams.get("preview")==="1");
    }
    if(request.method==="GET"&&format==="delivery-engine"&&
       (owner||(deliveryAccess&&transfer?.archive_sha256===closeout.archive_sha256))){
      const asset=await env.JOURNEY_PRIVATE_AGREEMENTS?.get("sandbox/templates/zip-core-2.8.15-a4ead19d.mjs");
      if(!asset||asset.size>70000)return invalid(503,request,env);
      const bytes=await asset.arrayBuffer();
      const digest=hex(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)));
      if(digest!=="a4ead19d6c11c6013a6f8f19d8a8091bb0b1fe86a1d82fca2f9502f4af8d4aeb")return invalid(503,request,env);
      return new Response(bytes,{headers:{...commonHeaders,"Vary":"Cookie","Content-Type":"application/javascript; charset=utf-8"}});
    }
    if(request.method==="GET"&&owner&&finance&&["paid-invoice","receipt"].includes(format)){
      if(finance.invoice_id!==draft.invoiceId||finance.evidence_sha256!==draft.paymentEvidenceSha256)
        return invalid(409,request,env);
      const file=JSON.parse(finance.artifacts_json)[format];
      const bytes=await readAndHashAgreement(env,{private_document_ref:file.ref,document_sha256:file.sha256});
      if(!bytes)return invalid(503,request,env);
      return sandboxProjectPdf(bytes,po+"-"+format+".pdf",url.searchParams.get("preview")==="1");
    }
    if(request.method==="GET"&&format==="delivery"&&closeout?.notice_id&&transfer?.archive_sha256===closeout.archive_sha256&&(owner||deliveryAccess)){
      const archive=await sandboxCloseoutArchive(env,closeout);
      if(!archive)return invalid(503,request,env);
      if(!owner)await db.prepare("UPDATE journey_sandbox_delivery_download_evidence SET served_at=COALESCE(served_at,?) "+
        "WHERE order_id=? AND revision=? AND archive_sha256=?").bind(stamp,order.id,revision,closeout.archive_sha256).run();
      return new Response(archive,{headers:{...commonHeaders,"Vary":"Cookie","Content-Type":"application/zip",
        "Content-Disposition":'attachment; filename="'+po+'-sandbox-delivery.zip"'}});
    }
    if(request.method!=="GET"||format!=="copy")return invalid(404,request,env);
    if(url.searchParams.get("download")==="1"&&(!owner||!row?.final_ref))return invalid(404,request,env);
    let bytes;
    if(row?.final_ref)bytes=await readAndHashAgreement(env,{private_document_ref:row.final_ref,document_sha256:row.final_sha256});
    else bytes=await copyrightSigningCopy(draft,row,env);
    if(!bytes)return invalid(503,request,env);
    return sandboxProjectPdf(bytes,po+"-copyright-sandbox.pdf",url.searchParams.get("download")!=="1");
  }
  if(request.method==="POST"){
    if(request.headers.get("Origin")!==url.origin)return invalid(403,request,env);
    const form=await readJson(request,24000);
    if(!form||typeof form.csrf!=="string"||!await sandboxOwnerFormToken(request,env,form.csrf,scope))
      return invalid(403,request,env);
    const problem=(message,status=409)=>response({message},status,request,env);
    try{
      if(owner&&form.action==="invite"&&!row?.client_signature){
        if(!row||row.expires_at<=stamp){
          const expiry=new Date(now.getTime()+23*60*60*1000).toISOString();
          await db.prepare("INSERT INTO journey_sandbox_copyright_signing(order_id,revision,draft_sha256,client_email,invited_at,expires_at) "+
            "VALUES(?,?,?,?,?,?) ON CONFLICT(order_id,revision) DO UPDATE SET invited_at=excluded.invited_at,"+
            "expires_at=excluded.expires_at,invite_message_id=NULL,invite_delivered_at=NULL "+
            "WHERE client_signature IS NULL AND expires_at<=excluded.invited_at")
            .bind(order.id,revision,draftHash,client,stamp,expiry).run();
          row=await select();
        }
        if(!row.invite_message_id){
          const message=await emailViaResend(env,env.JOURNEY_SANDBOX_COPYRIGHT_CLIENT_EMAIL,copyrightInvitationSubject(po),
            '<p>Review and sign the fictional agreement. <a href="'+escapeHtml(sandboxSigningUrl("client",po))+'">Open private sandbox signing</a>.</p>',
            "sandbox-copyright-invite-"+po+"-"+revision+"-"+Date.parse(row.invited_at),true);
          if(!copyrightEmailId.test(message||""))return problem("Resend did not confirm the invitation.",503);
          await db.prepare("UPDATE journey_sandbox_copyright_signing SET invite_message_id=? "+
            "WHERE order_id=? AND revision=? AND invited_at=? AND invite_message_id IS NULL")
            .bind(message,order.id,revision,row.invited_at).run();
        }
      }else if(owner&&form.action==="release"&&row?.final_ref&&row.asana_completed){
        if(!await verifySandboxSignedIntakeAgreements(env,intake))
          return problem("File the signed Customer Agreement and signed Liability Acknowledgment before releasing delivery.");
        if(!await releaseSandboxProject(env,draft,order.id,row,closeout))
          return problem("The package release is pending. Reload and retry the delivery handoff.",503);
      }else if(!owner&&form.action==="verify-download"&&deliveryAccess&&transfer?.served_at){
        const receipt=clean(form.receipt);
        if(!/^[A-Za-z0-9_-]{43}$/.test(receipt)||await sha(receipt)!==transfer.receipt_sha256)
          return problem("Enter the receipt code inside download-receipt.txt in the unlocked ZIP.",400);
        await db.prepare("UPDATE journey_sandbox_delivery_download_evidence SET opened_at=?,opened_by=? "+
          "WHERE order_id=? AND revision=? AND archive_sha256=? AND served_at IS NOT NULL AND opened_at IS NULL")
          .bind(stamp,actor,order.id,revision,closeout.archive_sha256).run();
        await notifySandboxVerifiedDownload(env,draft,order.id,closeout,await sandboxDownloadEvidence(db,order.id,revision)).catch(()=>{});
      }else if(owner&&form.action==="retry-download-notice"&&transfer?.opened_at){
        if(!await notifySandboxVerifiedDownload(env,draft,order.id,closeout,transfer))
          return problem("Download was verified. Retry the owner notification handoff.",503);
      }else if(owner&&form.action==="confirm-delivery"&&closeout?.notice_delivered_at&&transfer?.opened_at&&transfer.owner_notice_id){
        if(!await verifySandboxSignedIntakeAgreements(env,intake))
          return problem("File the signed Customer Agreement and signed Liability Acknowledgment before completing delivery.");
        if(!await fileSandboxPaidRecords(env,order,draft,finance))
          return problem("The paid invoice and receipt need payment verification before filing.",409);
        if(!await confirmSandboxProjectDelivery(env,draft,order.id,closeout,actor))
          return problem("Reload to check the saved delivery confirmation and retry the Asana handoff.",503);
        if(sandboxOwnerArchiveEnabled(env)){
          try{if(!await fileSandboxOwnerArchive(env,order,revision))throw Error("archive not filed");}
          catch{return problem("Project is complete. Use Private owner Completed ZIP to retry archive filing without resending delivery.",503);}
        }
      }else if(owner&&form.action==="notify"&&row?.client_signature){
        await notifySandboxCopyrightCountersign(env,draft,row,order.id);
      }else if(owner&&form.action==="file"&&row?.owner_signature){
        await fileSandboxCopyrightAgreement(env,draft,row,order.id,actor);
      }else if(form.action==="sign"&&row&&(owner?row.client_signature&&row.countersign_message_id:row.invite_message_id)){
        if(row[role+"_signature"])return response({saved:true},200,request,env);
        const signature=readCopyrightSignature(form);
        if(!signature)return problem("Enter your name, confirm consent, and draw a signature.",400);
        const copy=await copyrightSigningCopy(draft,row,env);
        const record={...signature,date:new Intl.DateTimeFormat("en-CA",{timeZone:"America/Chicago",
          year:"numeric",month:"2-digit",day:"2-digit"}).format(now),signedAt:stamp,actor,
          consent:"copyright-electronic-signing-v1",copySha256:hex(new Uint8Array(await crypto.subtle.digest("SHA-256",copy)))};
        const written=await db.prepare("UPDATE journey_sandbox_copyright_signing SET "+role+"_signature=?,"+role+"_signed_at=? "+
          "WHERE order_id=? AND revision=? AND draft_sha256=? AND "+role+"_signature IS NULL "+
          (owner?"AND client_signature IS NOT NULL AND countersign_message_id IS NOT NULL":"AND expires_at>? AND invite_message_id IS NOT NULL"))
          .bind(JSON.stringify(record),stamp,order.id,revision,draftHash,...(owner?[]:[stamp])).run();
        if(written.meta?.changes!==1)return problem("The signature state changed. Reload to check the saved result.");
        row=await select();
        // Signatures are durable before provider calls. The owner page offers recovery.
        if(owner)await fileSandboxCopyrightAgreement(env,draft,row,order.id,actor).catch(()=>{});
        else await notifySandboxCopyrightCountersign(env,draft,row,order.id).catch(()=>{});
      }else return problem("The action is unavailable for this signing stage.");
      return response({saved:true},200,request,env);
    }catch{return problem("The handoff could not be confirmed. Reload to check the signing record and retry.",503);}
  }
  const state=row?.final_ref?"complete":row?.owner_signature?"filing":row?.client_signature?(owner?"clientSigned":"clientDone"):
    row?.invite_message_id&&row.expires_at>stamp?(owner?"invited":"pending"):"ready";
  let action=owner?(row?.owner_signature?(row.final_ref&&row.asana_completed?null:"file"):
    row?.client_signature?(row.countersign_message_id?"sign":"notify"):state==="invited"?null:"invite"):
    row?.client_signature?null:"sign";
  if(owner&&row?.final_ref&&row.asana_completed){
    if(!closeout?.notice_id||(!transfer&&!closeout.confirmed_at))action=intake?"release":null;
    else if(transfer?.opened_at&&!transfer.owner_notice_id)action="retry-download-notice";
    else if(closeout.notice_delivered_at&&transfer?.owner_notice_id&&!closeout.asana_completed&&intake)action="confirm-delivery";
  }
  if(!owner&&deliveryAccess&&!transfer?.opened_at)action="verify-download";
  const csrf=await sandboxOwnerFormToken(request,env,undefined,scope);
  if(!csrf)return invalid(503,request,env);
  const nonce=crypto.randomUUID().replace(/-/g,"");
  return new Response(renderCopyrightSigningPage({role,purchaseOrder:po,nonce,csrf,action,state,
    deliveryAvailable:!!transfer&&(owner?!!closeout?.notice_id:deliveryAccess),deliveryNotified:!!transfer&&!!closeout?.notice_delivered_at,
    downloadServed:!!transfer?.served_at,downloadVerified:!!transfer?.opened_at,
    intakeFiled:!!intake,
    fileHistory:owner?{revision,intakeFiledAt:intake?.attested_at,copyrightFiledAt:row?.final_ref?row.owner_signed_at:null,
      paidFiledAt:finance?.recorded_at,deliveryFiledAt:transfer&&closeout?.notice_id?closeout.prepared_at:null}:null,
    deliveredBeforeIntake:!!closeout?.notice_id&&(!intake||intake.attested_at>closeout.prepared_at),
    deliveryConfirmed:!!closeout?.confirmed_at,deliveryAsanaCompleted:!!closeout?.asana_completed,
    invitationDelivered:!!row?.invite_delivered_at,ownerNoticeDelivered:!!row?.countersign_delivered_at}),{headers:{
    ...commonHeaders,"Content-Type":"text/html; charset=utf-8","Vary":"Cookie",
    "Content-Security-Policy":"default-src 'none'; connect-src 'self'; style-src 'unsafe-inline'; script-src 'nonce-"+nonce+"' 'self'; form-action 'none'; frame-ancestors 'none'"
  }});
}

async function sandboxCopyrightReview(request,env,order,release,role=null){
  const {invoice,evidenceHash}=release;
  const db=env.JOURNEY_DB, po=order.purchase_order;
  const handoff=await sandboxAsanaPaidHandoff(db,order.id,invoice);
  const url=new URL(request.url), format=url.searchParams.get("format");
  if(!role&&format!==null){
    if(request.method!=="GET"||!handoff||!Object.hasOwn(sandboxCopyrightPdfAssets,format))return invalid(404,request,env);
    const asset=sandboxCopyrightPdfAssets[format];
    const object=await env.JOURNEY_PRIVATE_AGREEMENTS?.get(asset.key);
    if(object?.size!==asset.size)return invalid(503,request,env);
    const bytes=await object.arrayBuffer();
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest(asset.algorithm,bytes)),
      byte=>byte.toString(16).padStart(2,"0")).join("");
    if(digest!==asset.digest)return invalid(503,request,env);
    const body=format==="preview-engine"?new Blob([sandboxCopyrightPdfEngineLicense,bytes]):bytes;
    return new Response(body,{headers:{...commonHeaders,"Content-Type":asset.type,"Vary":"Cookie"}});
  }
  if(!handoff&&(role||request.method==="POST"))return invalid(409,request,env);
  const safe=value=>escapeHtml(String(value));
  const heading="Copyright Transfer Agreement";
  const signingNonce=crypto.randomUUID().replace(/-/g,"");
  let review='<p>Waiting for the Asana handoff for this final invoice.</p>';
  if(handoff){
    const row=await db.prepare(
      "SELECT snapshot_json FROM journey_sandbox_invoice_reviews WHERE order_id=? AND purchase_order=?"
    ).bind(order.id,po).first();
    const quote=JSON.parse(row?.snapshot_json||"null");
    if(!Array.isArray(quote?.lines)||quote.totalCents!==invoice.expected_cents)return invalid(409,request,env);
    const draft=buildCopyrightTransferDraft(order,invoice.revision,quote.lines);
    const labels={purchaseOrder:"Purchase order",revision:"Revision",initialRequestDate:"Initial request date",
      customerName:"Customer name",approvedServices:"Approved services",addons:"Approved add-ons"};
    const fields=Object.entries(labels).map(([key,label])=>{
      const value=draft.values[key];
      return '<dt>'+safe(label)+'</dt><dd>'+safe((Array.isArray(value)?value.join(", "):value)||"—")+'</dd>';
    }).join("");
    const values=draft.values;
    const pdfFields={purchase_order:po,revision:values.revision,customer_name:values.customerName,
      request_date:values.initialRequestDate,requested_services:[...values.approvedServices,...values.addons].join(" · ")};
    const draftRecord={schema:"sandbox-copyright-draft-v1",purchaseOrder:po,revision:invoice.revision,
      invoiceId:invoice.invoice_id,paymentEvidenceSha256:evidenceHash,asanaTaskGid:handoff.asana_task_gid,
      templateSha256:sandboxCopyrightPdfAssets["preview-template"].digest,fields:pdfFields};
    const snapshot=JSON.stringify(draftRecord);
    const draftHash=await sha(snapshot);
    // The previous approval can be superseded only when the PDF layout is the sole change.
    const previousLayoutHash=await sha(JSON.stringify({...draftRecord,
      templateSha256:"ef7e30720688559d37132971ebb68928e9fccd57ae0631c55091deb7eba975e0"}));
    const scope="copyright-draft-approval:"+po+":"+draftHash;
    const getApproval=()=>db.prepare("SELECT draft_sha256 FROM journey_sandbox_copyright_approval_versions WHERE order_id=? AND revision=?")
      .bind(order.id,invoice.revision).first();
    const earlierApproval=await db.prepare("SELECT draft_sha256 FROM journey_sandbox_copyright_approvals WHERE order_id=? AND revision=?")
      .bind(order.id,invoice.revision).first();
    const incompatibleApproval=earlierApproval&&earlierApproval.draft_sha256!==previousLayoutHash;
    if(role){
      if(incompatibleApproval||(await getApproval())?.draft_sha256!==draftHash)return invalid(404,request,env);
      return sandboxCopyrightSigningAction(request,env,order,draftRecord,draftHash,role);
    }
    if(request.method==="POST"){
      if(request.headers.get("Origin")!==url.origin)return invalid(403,request,env);
      const form=await readJson(request,512);
      if(!form||Object.keys(form).length!==2||form.decision!=="approve"||typeof form.csrf!=="string")
        return invalid(400,request,env);
      if(!await sandboxOwnerFormToken(request,env,form.csrf,scope))return invalid(403,request,env);
      if(incompatibleApproval)return invalid(409,request,env);
      // The caller has already verified this exact Access assertion.
      const owner=jwtJson(request.headers.get("Cf-Access-Jwt-Assertion").split(".")[1]).email.toLowerCase();
      await db.prepare(
        "INSERT OR IGNORE INTO journey_sandbox_copyright_approval_versions(order_id,revision,invoice_id,draft_sha256,draft_json,approved_by,approved_at) "+
        "SELECT ?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM journey_sandbox_invoice_reviews "+
        "WHERE order_id=? AND purchase_order=? AND snapshot_json=?) AND NOT EXISTS ("+
        "SELECT 1 FROM journey_sandbox_copyright_approvals WHERE order_id=? AND revision=? AND draft_sha256<>?)"
      ).bind(order.id,invoice.revision,invoice.invoice_id,draftHash,snapshot,owner,new Date().toISOString(),
        order.id,po,row.snapshot_json,order.id,invoice.revision,previousLayoutHash).run();
      if((await getApproval())?.draft_sha256!==draftHash)return invalid(409,request,env);
      return response({approved:true,revision:invoice.revision},200,request,env);
    }
    const approval=await getApproval();
    let approvalMarkup;
    if(incompatibleApproval||(approval&&approval.draft_sha256!==draftHash)){
      approvalMarkup="<p>This draft differs from the approved copy. A new revision is required before continuing.</p>";
    }else if(approval){
      approvalMarkup="<p>Owner approval recorded for revision "+safe(invoice.revision)+". The client signature is pending.</p>";
      if(sandboxCopyrightSigningEnabled(env)&&po===env.JOURNEY_SANDBOX_COPYRIGHT_PO)
        approvalMarkup="<p>Owner approval recorded for revision "+safe(invoice.revision)+'.</p><p><a href="'+
          safe(sandboxSigningUrl("owner",po))+'">Open sandbox signing workflow</a></p>';
    }else{
      const csrf=await sandboxOwnerFormToken(request,env,undefined,scope);
      if(!csrf)return invalid(503,request,env);
      approvalMarkup='<button type="button" id="copyright-draft-approve" data-csrf="'+safe(csrf)+'">'+
        'Approve sandbox draft for client signing</button><p id="copyright-approval-status" role="status"></p>';
      if(earlierApproval)approvalMarkup="<p>The fillable fields were realigned. Review and approve the corrected PDF to continue.</p>"+approvalMarkup;
    }
    review='<h2>Draft for owner review</h2><dl>'+fields+'</dl>'+
      '<p>Confirm the covered work, rights holder, rights granted and excluded assets before approving a signing copy.</p>'+
      '<p>Signing and filing require the approved copyright transfer document.</p>'+
      approvalMarkup+
      renderCopyrightSignaturePreview(signingNonce,{
        purchaseOrder:po, templateUrl:"/__private/agreement-form?kind=section_4&po="+encodeURIComponent(po)+"&format=preview-template",
        fields:pdfFields
      });
  }
  return new Response('<!doctype html><html lang="en"><head><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width, initial-scale=1"><title>'+heading+'</title>'+
    '<style>body{font:17px/1.6 system-ui,sans-serif;max-width:760px;margin:auto;padding:22px;background:#18121b;color:#fff}h1,a{color:#ffb8df}dt{font-weight:700;margin-top:.75rem}dd{margin:0;overflow-wrap:anywhere}fieldset{margin:1rem 0;min-width:0}canvas{display:block;width:100%;height:160px;background:#fff;touch-action:none;margin-bottom:1rem}button,input{min-height:44px;font:inherit;margin:.35rem}[data-pdf-view],[data-pdf-download]{background:#ffe2f2;color:#301528;border-radius:.35rem;padding:.6rem .8rem;margin-inline-end:.5rem;text-decoration:none}</style></head><body><main>'+
    '<p><a href="/__private/agreement-forms?po='+encodeURIComponent(po)+'">All Agreement Forms</a></p>'+
    '<h1>'+heading+'</h1>'+review+'</main></body></html>',{headers:{...commonHeaders,
    "Content-Type":"text/html; charset=utf-8","Vary":"Cookie",
    "Content-Security-Policy":"default-src 'none';connect-src 'self';style-src 'unsafe-inline';script-src 'nonce-"+signingNonce+"';frame-ancestors 'none'"}});
}

async function sandboxIntakeSigning(request,env,url,po,owner,order){
  // Use the same distinct Access applications as the sandbox copyright signers.
  // This rehearsal does not backdate evidence or change stages, invoices, or Section 4.
  if(env.JOURNEY_ENABLE_SANDBOX_INTAKE_PDFS!=="true"||env.JOURNEY_ENABLE_PRIVATE_TEST!=="true"||env.JOURNEY_ENABLE_INTAKE!=="false"||
     env.JOURNEY_ENABLE_OUTBOUND!=="false"||env.JOURNEY_PAYPAL_ENVIRONMENT!=="sandbox"||
     !env.JOURNEY_PRIVATE_AGREEMENTS)return invalid(404,request,env);
  const fixture=await sandboxApprovalFixture(env,true);
  if(!fixture||fixture.id!==order.id)return invalid(404,request,env);
  const db=env.JOURNEY_DB,role=owner?"owner":"client";
  const ownerEmail=env.JOURNEY_ALLOWED_OWNER_EMAIL?.toLowerCase();
  const clientEmail=env.JOURNEY_SANDBOX_COPYRIGHT_CLIENT_EMAIL?.toLowerCase();
  if(!ownerEmail||!clientEmail||ownerEmail===clientEmail)return invalid(403,request,env);
  const actor=owner?ownerEmail:clientEmail;
  const {results:drafts}=await db.prepare(
    "SELECT template_id,revision,values_json FROM journey_agreement_drafts WHERE order_id=? AND revision=1 AND "+
    "template_id IN ('customer-agreement','liability-acknowledgment') ORDER BY template_id"
  ).bind(order.id).all();
  const packet=intakePacket(po,drafts||[],fixture.description);
  if(!packet)return invalid(404,request,env);
  const packetHash=await sha(JSON.stringify({packet,consent:intakeConsent,ownerEmail,clientEmail}));
  const scope="sandbox-intake-pdf:"+po+":"+role+":"+packetHash;
  const rows=async()=>{
    const {results}=await db.prepare("SELECT role,packet_sha256,signer_name,actor_email,signed_at "+
      "FROM journey_sandbox_intake_signatures WHERE order_id=? AND revision=1 ORDER BY role DESC").bind(order.id).all();
    return results||[];
  };
  let existing=await rows();
  const conflict=list=>list.some(s=>s.packet_sha256!==packetHash||s.actor_email!==(s.role==="owner"?ownerEmail:clientEmail));
  const error=(message,status)=>response({message},status,request,env);
  if(conflict(existing))return error("The reviewed draft changed. No earlier signatures were reused.",409);
  const ownerSigned=existing.some(s=>s.role==="owner");
  const hasSigned=existing.some(s=>s.role===role);
  const format=url.searchParams.get("format");
  const fileRows=async()=>{
    const {results}=await db.prepare("SELECT template_id,packet_sha256,document_ref AS private_document_ref,document_sha256 "+
      "FROM journey_sandbox_intake_pdfs WHERE order_id=? AND revision=1").bind(order.id).all();
    return (results||[]).filter(row=>row.packet_sha256===packetHash);
  };
  if(format!==null){
    if(request.method!=="GET"||(!owner&&!ownerSigned))return invalid(403,request,env);
    const spec=packet.specs.find(s=>s.kind===format);
    if(!spec)return invalid(404,request,env);
    const isDraft=url.searchParams.get("copy")==="draft";
    if(isDraft)return sandboxProjectPdf(await renderIntakePdf(spec,[],packetHash),po+"-draft-"+format+".pdf",true);
    if(existing.length!==2)return invalid(409,request,env);
    const filed=(await fileRows()).find(row=>row.template_id===format);
    if(!filed)return error("Signed PDF is not yet filed. Use Retry filing on the signing page.",409);
    const bytes=await readAndHashAgreement(env,filed);
    if(!bytes)return invalid(503,request,env);
    return sandboxProjectPdf(bytes,po+"-signed-"+format+".pdf",url.searchParams.get("preview")==="1");
  }
  if(request.method==="POST"){
    if(request.headers.get("Origin")!==url.origin||(!owner&&!ownerSigned))return invalid(403,request,env);
    const form=await readJson(request,1500);
    if(!form||!await sandboxOwnerFormToken(request,env,form.csrf,scope))return invalid(403,request,env);
    if(form.action==="file"){
      if(existing.length!==2)return invalid(409,request,env);
    } else {
      const name=cleanIntakeName(form.name);
      if(form.action!=="sign"||form.consent!==true||!name||Object.keys(form).length!==4)
        return error("Enter your name and affirm the sandbox consent.",400);
      await db.prepare("INSERT OR IGNORE INTO journey_sandbox_intake_signatures(order_id,revision,role,packet_sha256,"+
        "signer_name,actor_email,signed_at) SELECT ?,1,?,?,?,?,? WHERE ?='owner' OR EXISTS "+
        "(SELECT 1 FROM journey_sandbox_intake_signatures WHERE order_id=? AND revision=1 AND role='owner' AND packet_sha256=?)"
      ).bind(order.id,role,packetHash,name,actor,new Date().toISOString(),role,order.id,packetHash).run();
      existing=await rows();
      if(conflict(existing)||existing.find(s=>s.role===role)?.signer_name!==name)
        return error("A different signature is already recorded for this role.",409);
    }
    if(existing.length===2){
      for(const spec of packet.specs){
        const saved=(await fileRows()).find(row=>row.template_id===spec.kind);
        if(saved){
          if(!await readAndHashAgreement(env,saved))return error("A previously filed PDF could not be verified.",503);
          continue;
        }
        const bytes=await renderIntakePdf(spec,existing,packetHash);
        const digest=hex(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)));
        const ref="sandbox/"+po+"/intake-revision-1/"+spec.kind+"/"+digest+".pdf";
        await env.JOURNEY_PRIVATE_AGREEMENTS.put(ref,bytes,{httpMetadata:{contentType:"application/pdf"},
          customMetadata:{sha256:digest,purchaseOrder:po}});
        if(!await readAndHashAgreement(env,{private_document_ref:ref,document_sha256:digest}))
          return error("Signature saved. The PDF could not be verified; retry filing.",503);
        await db.prepare("INSERT OR IGNORE INTO journey_sandbox_intake_pdfs "+
          "(order_id,revision,template_id,packet_sha256,document_sha256,document_ref) VALUES (?,1,?,?,?,?)"
        ).bind(order.id,spec.kind,packetHash,digest,ref).run();
      }
      if((await fileRows()).length!==2)return error("Signature saved. The PDF pair is not fully filed; retry filing.",503);
    }
    return response({saved:true,filed:existing.length===2},200,request,env);
  }
  const esc=escapeHtml;
  const allowed=owner||ownerSigned;
  const filed=existing.length===2?await fileRows():[];
  const base=esc(url.pathname+"?po="+encodeURIComponent(po)+"&flow=intake");
  const documentCards=allowed?packet.specs.map(spec=>'<section><h2>'+esc(spec.title)+'</h2>'+
    spec.lines.map(line=>'<p>'+esc(line)+'</p>').join("")+
    '<p><a href="'+base+'&amp;format='+spec.kind+'&amp;copy=draft">Preview draft PDF</a></p>'+
    (filed.some(row=>row.template_id===spec.kind)?'<p><a href="'+base+'&amp;format='+spec.kind+
      '&amp;preview=1">Preview signed '+esc(spec.title)+'</a> · <a href="'+base+'&amp;format='+spec.kind+
      '">Download signed '+esc(spec.title)+'</a></p>':"")+'</section>').join(""):"";
  const status=!allowed?"The owner must sign first.":!hasSigned?"Review both documents and sign below.":
    existing.length===1?"Owner signature saved. Open the test client link using the designated test client account.":
    filed.length===2?"Both signed PDFs are filed.":"Both signatures are saved. Retry filing the PDF pair.";
  const nonce=crypto.randomUUID().replaceAll("-","");
  const csrf=await sandboxOwnerFormToken(request,env,undefined,scope);
  if(!csrf)return invalid(503,request,env);
  const form=allowed&&!hasSigned?'<form id="intake"><label>Type your name <input name="name" required maxlength="80" autocomplete="name"></label><p><label>'+
    '<input name="consent" type="checkbox" required> '+esc(intakeConsent)+'</label></p><button>Sign both sandbox documents</button></form>':
    existing.length===2&&filed.length!==2?'<form id="intake" data-file="yes"><button>Retry filing the signed PDFs</button></form>':"";
  const clientLink=owner&&ownerSigned&&existing.length===1?
    '<p><a href="'+esc(copyrightClientPath+"?po="+encodeURIComponent(po)+"&flow=intake")+'">Open designated test client link</a></p>':"";
  return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<title>Sandbox intake signatures</title><style>body{font:17px/1.55 system-ui;max-width:720px;margin:auto;padding:1rem;color:#fff;background:#18121b}'+
    'a{color:#ffb8df}a:focus-visible,input:focus-visible,button:focus-visible{outline:3px solid #f5d57a}section{margin:1em 0;padding:1em;border:1px solid #d4af37}'+
    'input:not([type=checkbox]),button{min-height:44px;font:inherit}</style><main><h1>Sandbox intake signatures</h1><p>'+esc(po)+' · Revision 1</p>'+
    '<p>This sandbox exercise does not change the project timeline, charge, or release Section 4.</p>'+
    '<p role="status" id="intake-status">'+esc(status)+'</p>'+documentCards+form+clientLink+'</main>'+
    (form?'<script nonce="'+nonce+'">const f=document.querySelector("#intake");f.addEventListener("submit",async(e)=>{e.preventDefault();'+
      'const b=f.querySelector("button"),s=document.querySelector("#intake-status");b.disabled=true;try{const p={csrf:'+JSON.stringify(csrf)+
      ',action:f.dataset.file?"file":"sign"};if(p.action==="sign"){p.name=f.elements.name.value;p.consent=f.elements.consent.checked;}' +
      'const r=await fetch(location.href,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(p)});'+
      'if(r.ok){location.reload();return;} const d=await r.json();s.textContent=d.message||"Could not save; reload to check.";}catch{s.textContent="Reload to check whether it saved."}finally{b.disabled=false;}});</script>':"")+
    '</html>',{headers:{...commonHeaders,"Content-Type":"text/html; charset=utf-8","Vary":"Cookie",
    "Content-Security-Policy":"default-src 'none';connect-src 'self';style-src 'unsafe-inline';script-src 'nonce-"+nonce+"';frame-ancestors 'none';form-action 'none'"}});
}

function sandboxOwnerArchiveEnabled(env){
  return env.JOURNEY_ENABLE_SANDBOX_OWNER_ARCHIVE==="true"&&env.JOURNEY_ENABLE_PRIVATE_TEST==="true"&&
    env.JOURNEY_ENABLE_INTAKE==="false"&&env.JOURNEY_ENABLE_OUTBOUND==="false"&&
    env.JOURNEY_PAYPAL_ENVIRONMENT==="sandbox"&&!!env.JOURNEY_PRIVATE_AGREEMENTS;
}

async function getSandboxOwnerArchiveRecord(db,orderId,revision){
  return db.prepare("SELECT * FROM journey_sandbox_owner_completed_archives WHERE order_id=? AND revision=?")
    .bind(orderId,revision).first();
}

async function readSandboxOwnerArchive(env,row,po){
  if(!row||row.archive_ref!=="sandbox/"+po+"/revision-"+row.revision+"/Completed/"+
    row.archive_sha256+".zip")return null;
  const stored=await env.JOURNEY_PRIVATE_AGREEMENTS.get(row.archive_ref);
  if(!stored||stored.size<22||stored.size>32000000)return null;
  const bytes=new Uint8Array(await stored.arrayBuffer());
  if(await ownerArchiveHash(bytes)!==row.archive_sha256)return null;
  return bytes;
}

async function fileSandboxOwnerArchive(env,order,revision){
  if(!sandboxOwnerArchiveEnabled(env)||order.purchase_order!==env.JOURNEY_SANDBOX_COPYRIGHT_PO)return null;
  const db=env.JOURNEY_DB,po=order.purchase_order;
  const current=await db.prepare("SELECT stage FROM journey_orders WHERE id=? AND purchase_order=?")
    .bind(order.id,po).first();
  const closeout=await sandboxCloseoutRecord(db,order.id,revision);
  const transfer=await sandboxDownloadEvidence(db,order.id,revision);
  if(current?.stage!=="completed"||!closeout?.confirmed_at||!closeout.asana_completed||
     !closeout.notice_delivered_at||!transfer?.served_at||!transfer?.opened_at||!transfer.owner_notice_delivered_at||
     transfer.archive_sha256!==closeout.archive_sha256)return null;
  const prior=await getSandboxOwnerArchiveRecord(db,order.id,revision);
  if(prior)return prior.completed_at===closeout.confirmed_at&&await readSandboxOwnerArchive(env,prior,po)?prior:null;
  const intake=await sandboxSignedIntakeAgreements(db,order.id,revision);
  const finance=await sandboxPaidRecords(db,order.id,revision);
  const signed=await db.prepare("SELECT final_ref,final_sha256,owner_signed_at,client_signed_at FROM journey_sandbox_copyright_signing "+
    "WHERE order_id=? AND revision=?").bind(order.id,revision).first();
  if(!intake||!finance||!signed?.owner_signed_at||!signed.client_signed_at||signed.final_sha256!==closeout.agreement_sha256)return null;
  const files=JSON.parse(finance.artifacts_json);
  const read=(ref,hash,folder)=>{
    if(typeof ref!=="string"||!ref.startsWith("sandbox/"+po+"/")||!ref.includes(folder)||!/^[a-f0-9]{64}$/.test(hash||""))
      return null;
    return readAndHashAgreement(env,{private_document_ref:ref,document_sha256:hash});
  };
  const [customerAgreement,liability,copyright,invoice,receipt,customerArchive]=await Promise.all([
    read(intake.customer_agreement_ref,intake.customer_agreement_sha256,"/agreements/"),
    read(intake.liability_acknowledgment_ref,intake.liability_acknowledgment_sha256,"/agreements/"),
    read(signed.final_ref,signed.final_sha256,"/"),
    read(files["paid-invoice"]?.ref,files["paid-invoice"]?.sha256,"/invoices/"),
    read(files.receipt?.ref,files.receipt?.sha256,"/invoices/"),
    sandboxCloseoutArchive(env,closeout)
  ]);
  if(![customerAgreement,liability,copyright,invoice,receipt,customerArchive].every(Boolean))return null;
  const evidence={purchaseOrder:po,revision,invoiceId:finance.invoice_id,customerArchiveSHA256:closeout.archive_sha256,
    downloadReceiptSHA256:transfer.receipt_sha256,deliveryNoticeDeliveredAt:closeout.notice_delivered_at,
    downloadServedAt:transfer.served_at,openedAt:transfer.opened_at,ownerNoticeDeliveredAt:transfer.owner_notice_delivered_at,
    completedAt:closeout.confirmed_at};
  const bytes=await makeSandboxOwnerArchive({po,revision,customerAgreement,liability,copyright,invoice,receipt,
    customerArchive:new Uint8Array(customerArchive),evidence});
  const hash=await ownerArchiveHash(bytes);
  const ref="sandbox/"+po+"/revision-"+revision+"/Completed/"+hash+".zip";
  const row={revision,archive_ref:ref,archive_sha256:hash};
  if(!await readSandboxOwnerArchive(env,row,po))
    await env.JOURNEY_PRIVATE_AGREEMENTS.put(ref,bytes,{onlyIf:{etagDoesNotMatch:"*"},
      httpMetadata:{contentType:"application/zip"},customMetadata:{sha256:hash,purchaseOrder:po,visibility:"private-owner"}});
  const restored=await readSandboxOwnerArchive(env,row,po);
  if(!restored)return null;
  // Read back the stored object and extract it from scratch before claiming success.
  await restoreSandboxOwnerArchive(restored,po,revision);
  const now=new Date().toISOString();
  await db.prepare("INSERT OR IGNORE INTO journey_sandbox_owner_completed_archives "+
    "(order_id,revision,archive_ref,archive_sha256,completed_at,stored_at,restore_verified_at) VALUES (?,?,?,?,?,?,?)")
    .bind(order.id,revision,ref,hash,closeout.confirmed_at,now,now).run();
  const saved=await getSandboxOwnerArchiveRecord(db,order.id,revision);
  return saved?.completed_at===closeout.confirmed_at&&await readSandboxOwnerArchive(env,saved,po)?saved:null;
}

async function sandboxOwnerArchivePage(request,env,url,order){
  if(!sandboxOwnerArchiveEnabled(env))return invalid(404,request,env);
  const db=env.JOURNEY_DB,po=order.purchase_order;
  const latest=await db.prepare("SELECT revision,confirmed_at FROM journey_sandbox_project_closeout "+
    "WHERE order_id=? AND confirmed_at IS NOT NULL AND asana_completed=1 ORDER BY revision DESC LIMIT 1")
    .bind(order.id).first();
  if(!latest)return invalid(409,request,env);
  const {revision}=latest;
  const scope="owner-completed-archive:"+po+":"+revision;
  const record=await getSandboxOwnerArchiveRecord(db,order.id,revision);
  if(url.searchParams.get("format")==="zip"){
    if(request.method!=="GET")return invalid(405,request,env);
    if(record?.completed_at!==latest.confirmed_at)return invalid(404,request,env);
    const bytes=await readSandboxOwnerArchive(env,record,po);
    if(!bytes)return invalid(503,request,env);
    return new Response(bytes,{headers:{...commonHeaders,"Vary":"Cookie","Content-Type":"application/zip",
      "Content-Disposition":'attachment; filename="'+po+'-private-owner-completed.zip"'}});
  }
  if(request.method==="POST"){
    if(request.headers.get("Origin")!==url.origin)return invalid(403,request,env);
    const form=await readJson(request,200);
    if(!form||Object.keys(form).length!==1||!await sandboxOwnerFormToken(request,env,form.csrf,scope))
      return invalid(403,request,env);
    try{
      const saved=await fileSandboxOwnerArchive(env,order,revision);
      if(!saved)return response({message:"The completed project or its filed source records could not be verified."},409,request,env);
      return response({saved:true,restoreVerifiedAt:saved.restore_verified_at},200,request,env);
    }catch{return response({message:"Could not verify the owner archive. No delivery or payment was repeated."},503,request,env);}
  }
  const nonce=crypto.randomUUID().replaceAll("-","");
  const csrf=await sandboxOwnerFormToken(request,env,undefined,scope);
  if(!csrf)return invalid(503,request,env);
  const link=escapeHtml(url.pathname+"?po="+encodeURIComponent(po)+"&flow=owner-archive&format=zip");
  return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<title>Private owner Completed ZIP</title><style>body{max-width:720px;margin:auto;padding:16px;font:17px/1.5 system-ui;background:#18121b;color:white}'+
    'a{color:#ffb8df}button{min-height:44px;font:inherit}a:focus-visible,button:focus-visible{outline:3px solid #f5d57a}</style><main>'+
    '<h1>Private owner Completed ZIP</h1><p>'+escapeHtml(po)+' · Revision '+revision+' · Sandbox</p>'+
    '<p>This is separate from the customer ZIP. Keep it in an owner-only location.</p>'+
    (record?'<p>Stored privately and verified by reopening the saved ZIP and checking the files.</p><p><a href="'+link+'">Download private owner Completed ZIP</a></p>':
      '<button type="button" id="archive">Build and verify owner archive</button><p role="status" id="archive-status"></p>'+
      '<script nonce="'+nonce+'">const b=document.querySelector("#archive"),s=document.querySelector("#archive-status");b.addEventListener("click",async()=>{'+
      'b.disabled=true;try{const r=await fetch(location.href,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({csrf:'+
      JSON.stringify(csrf)+'})});if(r.ok){location.reload();return;}const d=await r.json();s.textContent=d.message||"Could not verify the archive.";}'+
      'catch{s.textContent="Reload to check whether the archive saved."}finally{b.disabled=false;}});</script>')+
    '</main></html>',{headers:{...commonHeaders,"Vary":"Cookie","Content-Type":"text/html; charset=utf-8",
      "Content-Security-Policy":"default-src 'none';connect-src 'self';style-src 'unsafe-inline';script-src 'nonce-"+nonce+"';frame-ancestors 'none'"}});
}

async function sandboxReleaseIntake(request,env,url,po,owner,order){
  if(env.JOURNEY_ENABLE_RELEASE_INTAKE!=="true"||env.JOURNEY_RELEASE_INTAKE_PO!==po||
     env.JOURNEY_ENABLE_PRIVATE_TEST!=="true"||env.JOURNEY_ENABLE_INTAKE!=="false"||
     env.JOURNEY_ENABLE_OUTBOUND!=="false"||env.JOURNEY_PAYPAL_ENVIRONMENT!=="sandbox"||
     !env.JOURNEY_PRIVATE_AGREEMENTS||order.client_name!=="Fictional website Request rehearsal"||
     order.client_email!==sandboxFixtureEmail||order.stage!=="agreement"||!/^\d+$/.test(order.asana_task_gid||""))
    return invalid(404,request,env);
  const db=env.JOURNEY_DB,role=owner?"owner":"client";
  const ownerEmail=env.JOURNEY_ALLOWED_OWNER_EMAIL.toLowerCase(),clientEmail=env.JOURNEY_SANDBOX_COPYRIGHT_CLIENT_EMAIL.toLowerCase();
  const actor=owner?ownerEmail:clientEmail;
  const requestedAt=order.created_at,project=order.service;
  const entries=Object.entries(templateSpecs);
  const packetSha=await sha(JSON.stringify({po,revision:1,requestedAt,project,forms:templateSpecs,initialsLabels,releaseConsent,ownerEmail,clientEmail}));
  const scope="release-intake:"+po+":"+role+":"+packetSha;
  const [state,files]=await Promise.all([
    db.prepare("SELECT role,signer_name,actor_email,choices_json,signed_at,packet_sha256 FROM journey_sandbox_release_intake_signatures "+
      "WHERE order_id=? AND revision=1").bind(order.id).all(),
    db.prepare("SELECT kind,ref,sha256,packet_sha256 FROM journey_sandbox_release_intake_pdfs WHERE order_id=? AND revision=1").bind(order.id).all()
  ]);
  let rows=state.results||[];
  const stored=files.results||[];
  const mismatch=items=>items.some(row=>row.packet_sha256!==packetSha||
    (row.role&&row.actor_email!==(row.role==="owner"?ownerEmail:clientEmail)));
  if(mismatch(rows)||mismatch(stored))return invalid(409,request,env);
  const ownerSigned=rows.find(r=>r.role==="owner");
  const mySignature=rows.find(r=>r.role===role);
  const readTemplate=spec=>readAndHashAgreement(env,{private_document_ref:"sandbox/release-review/intake/"+spec.slug+"-"+spec.sha+".pdf",document_sha256:spec.sha});
  const part=url.searchParams.get("document");
  if(part!==null){
    if(request.method!=="GET"||(!owner&&!ownerSigned)||!Object.hasOwn(templateSpecs,part))return invalid(403,request,env);
    const spec=templateSpecs[part], mode=url.searchParams.get("copy")||"source";
    if(!["source","signed"].includes(mode))return invalid(404,request,env);
    const x=stored.find(x=>x.kind===part);
    if(mode==="signed"&&(rows.length!==2||stored.length!==2||!x))return invalid(409,request,env);
    const bytes=mode==="source"?await readTemplate(spec):await readAndHashAgreement(env,{private_document_ref:x.ref,document_sha256:x.sha256});
    if(!bytes)return invalid(503,request,env);
    return sandboxProjectPdf(bytes,po+"-"+mode+"-"+spec.slug+".pdf",url.searchParams.get("download")!=="1");
  }
  if(request.method==="POST"){
    if(request.headers.get("Origin")!==url.origin||(!owner&&!ownerSigned))return invalid(403,request,env);
    const body=await readJson(request,3000);
    const issue=(message,status)=>response({message},status,request,env);
    if(!body||!await sandboxOwnerFormToken(request,env,body.csrf,scope))return invalid(403,request,env);
    if(body.action==="sign"){
      const name=cleanIntakeName(body.name), choices=parseReleaseChoices(body,owner);
      if(!choices)return issue(!owner&&body.choices?.ai==="no"?
        "This request cannot proceed without AI authorization. No signature was saved.":
        "Check consent, complete each initial, and select your permissions.",422);
      if(!name)return issue("Enter a typed test signature.",400);
      // Validate packet sources immediately before saving consent.
      if(!(await Promise.all(entries.map(([,spec])=>readTemplate(spec)))).every(Boolean))
        return issue("The selected PDF versions could not be verified; no signature saved.",503);
      const serialized=JSON.stringify(choices);
      await db.prepare("INSERT OR IGNORE INTO journey_sandbox_release_intake_signatures "+
        "(order_id,revision,role,packet_sha256,signer_name,actor_email,choices_json,signed_at) "+
        "SELECT ?,1,?,?,?,?,?,? WHERE ?='owner' OR EXISTS (SELECT 1 FROM journey_sandbox_release_intake_signatures "+
        "WHERE order_id=? AND revision=1 AND role='owner' AND packet_sha256=?)")
        .bind(order.id,role,packetSha,name,actor,serialized,new Date().toISOString(),role,order.id,packetSha).run();
      const storedRows=await db.prepare("SELECT role,signer_name,actor_email,choices_json,signed_at,packet_sha256 "+
        "FROM journey_sandbox_release_intake_signatures WHERE order_id=? AND revision=1").bind(order.id).all();
      rows=storedRows.results||[];
      const current=rows.find(r=>r.role===role);
      if(mismatch(rows)||current?.signer_name!==name||current.choices_json!==serialized)
        return issue("Different choices were already saved; no earlier signature was replaced.",409);
    }else if(body.action!=="file"||rows.length!==2)return invalid(409,request,env);
    if(rows.length===2){
      try{
        for(const [kind,spec] of entries){
          const prior=stored.find(x=>x.kind===kind);
          if(prior){
            if(!await readAndHashAgreement(env,{private_document_ref:prior.ref,document_sha256:prior.sha256}))throw Error("Stored file mismatch");
            continue;
          }
          const source=await readTemplate(spec);
          if(!source)throw Error("Missing template");
          const signed=await releaseSignedCopy(source,spec,{po,revision:1,packetSha,project,requestedAt,fixtureEmail:sandboxFixtureEmail,
            owner:rows.find(x=>x.role==="owner"),client:rows.find(x=>x.role==="client")});
          const digest=hex(new Uint8Array(await crypto.subtle.digest("SHA-256",signed)));
          const ref="sandbox/"+po+"/release-intake-v1/"+spec.slug+"/"+digest+".pdf";
          await env.JOURNEY_PRIVATE_AGREEMENTS.put(ref,signed,{onlyIf:{etagDoesNotMatch:"*"},httpMetadata:{contentType:"application/pdf"}});
          if(!await readAndHashAgreement(env,{private_document_ref:ref,document_sha256:digest}))throw Error("Readback failed");
          await db.prepare("INSERT OR IGNORE INTO journey_sandbox_release_intake_pdfs (order_id,revision,kind,packet_sha256,ref,sha256) VALUES (?,1,?,?,?,?)")
            .bind(order.id,kind,packetSha,ref,digest).run();
        }
      }catch{return issue("Signatures saved. The PDF filing did not verify. Reload and retry filing without signing again.",503);}
    }
    return response({saved:true,filed:rows.length===2},200,request,env);
  }
  const allowed=owner||!!ownerSigned,esc=escapeHtml;
  const base=url.pathname+"?po="+encodeURIComponent(po)+"&flow=release-intake";
  const csrf=await sandboxOwnerFormToken(request,env,undefined,scope);
  if(!csrf)return invalid(503,request,env);
  const nonce=crypto.randomUUID().replaceAll("-","");
  const cards=allowed?entries.map(([k,spec])=>'<section><h2>'+esc(spec.label)+'</h2><p><a href="'+esc(base+"&document="+k)+
    '">Preview original '+esc(spec.label)+'</a></p>'+(stored.length===2?'<p><a href="'+esc(base+"&document="+k+"&copy=signed")+
    '">Preview filled and signed '+esc(spec.label)+'</a> · <a href="'+esc(base+"&document="+k+"&copy=signed&download=1")+
    '">Download signed '+esc(spec.label)+'</a></p>':"")+'</section>').join(""):"";
  const fields=owner?"":'<fieldset><legend>Initial each part you reviewed</legend>'+initialsLabels.map((l,i)=>
    '<p><label>'+esc(l)+' <input name="initial'+i+'" required maxlength="8" autocapitalize="characters"></label></p>').join("")+
    '</fieldset><fieldset><legend>AI use in this test project</legend><label><input type="radio" name="ai" value="yes" required> Authorize the disclosed AI use</label>'+
    '<label><input type="radio" name="ai" value="no" required> Do not authorize (test request will not proceed)</label>'+
    '<p>This fixture does not use customer photos or grant likeness permission.</p></fieldset>'+
    '<fieldset><legend>Optional gallery permission</legend><label><input type="radio" name="gallery" value="none" required> No public display</label>'+
    '<label><input type="radio" name="gallery" value="anonymous" required> Anonymous public display of the approved work</label>'+
    '<label><input type="radio" name="gallery" value="credit" required> Display with my approved credit</label>'+
    '<p><label>Approved credit (only if you chose credit) <input name="credit" maxlength="100"></label></p></fieldset>';
  const form=allowed&&!mySignature?'<form id="signing"><label>Type your name to sign <input name="name" autocomplete="name" required maxlength="80"></label>'+
    fields+'<p><label><input type="checkbox" name="consent" required> '+esc(releaseConsent)+'</label></p><button>Sign both sandbox forms</button></form>':
    rows.length===2&&stored.length!==2?'<form id="signing" data-file="yes"><button>Retry filing the signed PDFs</button></form>':"";
  const clientLink=owner&&ownerSigned&&rows.length===1?'<p><a href="'+esc(copyrightClientPath+"?po="+encodeURIComponent(po)+"&flow=release-intake")+
    '">Open designated test client forms</a></p>':"";
  const status=!allowed?"The owner needs to sign first.":!mySignature?"Open both originals, then complete the form below.":
    rows.length===1?"Owner signature saved. The designated test client signs next.":
    stored.length===2?"Both filled and signed PDFs are filed.":"Both signatures are recorded. Retry filing.";
  return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<title>Private fillable forms test</title><style>body{font:17px/1.55 system-ui;background:#18121b;color:white;max-width:720px;margin:auto;padding:16px}'+
    'a{color:#ffb8df}section,fieldset{border:1px solid #d4af37;padding:14px;margin:14px 0}label{display:block;margin:.45em 0}'+
    'input:not([type=checkbox]):not([type=radio]),button{min-height:44px;font:inherit;max-width:100%}a:focus-visible,input:focus-visible,button:focus-visible{outline:3px solid #f5d57a}</style>'+
    '<main><h1>Private fillable forms test</h1><p>PO '+esc(po)+' · Intake revision 1</p>'+
    '<p>This test uses the selected original PDFs. It creates nonbinding signed copies, leaves the original files untouched, and does not open Section 4.</p>'+
    '<p role="status" id="signature-status">'+esc(status)+'</p>'+cards+form+clientLink+'</main>'+
    (form?'<script nonce="'+nonce+'">const f=document.querySelector("#signing");f.addEventListener("submit",async e=>{e.preventDefault();'+
    'const b=f.querySelector("button"),s=document.querySelector("#signature-status");b.disabled=true;const payload={csrf:'+JSON.stringify(csrf)+
    ',action:f.dataset.file?"file":"sign"};if(payload.action==="sign"){const d=new FormData(f);payload.name=d.get("name");payload.consent=d.has("consent");'+
    (!owner?'payload.choices={initials:[0,1,2,3].map(i=>d.get("initial"+i)),ai:d.get("ai"),gallery:d.get("gallery"),galleryCredit:d.get("credit")};':"")+
    '}try{const r=await fetch(location.href,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});if(r.ok){location.reload();return;}'+
    'const d=await r.json();s.textContent=d.message||"The forms did not save.";}catch{s.textContent="Reload to verify the saved state.";}finally{b.disabled=false;}});</script>':"")+
    '</html>',{headers:{...commonHeaders,"Content-Type":"text/html; charset=utf-8","Vary":"Cookie",
      "Content-Security-Policy":"default-src 'none';connect-src 'self';style-src 'unsafe-inline';script-src 'nonce-"+nonce+"';frame-ancestors 'none';form-action 'none'"}});
}

async function sandboxCopyrightSigningRoute(request,env,url){
  const po=url.searchParams.get("po");
  if(url.hostname!==resendSandboxHost||!sandboxCopyrightSigningEnabled(env)||!env.JOURNEY_DB||
     !["GET","POST"].includes(request.method)||!/^SBDD-20\d{2}-\d{7}$/.test(po||"")||
     po!==(url.searchParams.get("flow")==="release-intake"?env.JOURNEY_RELEASE_INTAKE_PO:env.JOURNEY_SANDBOX_COPYRIGHT_PO))
    return invalid(404,request,env);
  const owner=url.pathname===copyrightOwnerPath;
  const authenticated=await validJourneyAccessJwt(request,env,
    owner?env.JOURNEY_SANDBOX_COPYRIGHT_OWNER_AUD:env.JOURNEY_SANDBOX_COPYRIGHT_CLIENT_AUD,
    [owner?env.JOURNEY_ALLOWED_OWNER_EMAIL:env.JOURNEY_SANDBOX_COPYRIGHT_CLIENT_EMAIL]);
  if(!authenticated){
    const message=owner?"Sign in with the primary owner account to open this sandbox signing page.":
      "Sign in with the designated test client account to open this sandbox signing page.";
    return response({error:message},403,request,env);
  }
  const order=await env.JOURNEY_DB.prepare("SELECT id,purchase_order,client_name,client_email,service,requested_date,requested_work,created_at,stage,asana_task_gid "+
    "FROM journey_orders WHERE purchase_order=? AND client_email=?").bind(po,sandboxFixtureEmail).first();
  if(!order)return invalid(404,request,env);
  if(url.searchParams.get("flow")==="intake")return sandboxIntakeSigning(request,env,url,po,owner,order);
  if(url.searchParams.get("flow")==="release-intake")return sandboxReleaseIntake(request,env,url,po,owner,order);
  if(url.searchParams.get("flow")==="owner-archive")return owner?sandboxOwnerArchivePage(request,env,url,order):invalid(403,request,env);
  const release=await sandboxSection4Status(env,po);
  if(!release.available)return invalid(404,request,env);
  return sandboxCopyrightReview(request,env,order,release,owner?"owner":"client");
}

async function ownerAgreementFormPage(request,env){
  const url=new URL(request.url);
  if(!["GET","POST"].includes(request.method)||url.hostname!=="journey-sandbox.scruffybuttdigitaldesigns.com"||
    env.JOURNEY_ENABLE_PRIVATE_TEST!=="true"||!env.JOURNEY_DB)return invalid(404,request,env);
  if(!(await validOwnerAccessJwt(request,env)))return invalid(403,request,env);
  const po=url.searchParams.get("po")||"",kind=url.searchParams.get("kind")||"";
  if(!/^SBDD-20\d{2}-\d{7}$/.test(po)||
     !["sections_1_3","nda","section_4","liability_waiver"].includes(kind))return invalid(400,request,env);
  if(request.method==="POST"&&kind!=="section_4")return invalid(404,request,env);
  const release=kind==="section_4"?await sandboxSection4Status(env,po):null;
  if(release&&!release.available)return invalid(404,request,env);
  const safe=value=>escapeHtml(String(value??""));
  const order=await env.JOURNEY_DB.prepare(
    "SELECT id,purchase_order,client_name,client_email,service,requested_date,requested_work,created_at FROM journey_orders WHERE purchase_order=?"
  ).bind(po).first();
  if(!order)return invalid(404,request,env);
  if(release)return sandboxCopyrightReview(request,env,order,release);
  const result=await env.JOURNEY_DB.prepare(
    "SELECT revision,verification_state FROM journey_agreement_evidence WHERE order_id=? AND agreement_kind=? ORDER BY revision DESC LIMIT 1"
  ).bind(order.id,kind).first();
  const cfg={
    sections_1_3:{
      title:"Customer Policies & Project Agreement",
      when:"Initial project agreement — before the project begins",
      description:"Explains the services being ordered, project terms, payment and service policies, privacy preferences, AI tool permissions, and portfolio or photo permissions."
    },
    liability_waiver:{
      title:"Customer Liability Waiver & Acknowledgment",
      when:"Included for every customer as part of the initial paperwork",
      description:"Separate form for the customer to read the project-related risks, responsibilities and limitations, ask questions, and acknowledge the applicable terms before signing. Specific waiver terms require legal review before use."
    },
    nda:{
      title:"Confidentiality Agreement (NDA)",
      when:"Automatically added when the customer selects Yes for confidentiality on the main form",
      description:"Explains how confidential business, project, and customer information must be protected and who may share it."
    }
  }[kind];
  const templateId={sections_1_3:"customer-agreement",nda:"nda",
    liability_waiver:"liability-acknowledgment"}[kind];
  const prepared=templateId&&env.JOURNEY_ENABLE_AGREEMENT_DRAFTS==="true"?await env.JOURNEY_DB.prepare(
    "SELECT revision,prepared_at,values_json FROM journey_agreement_drafts WHERE order_id=? AND template_id=? ORDER BY revision DESC LIMIT 1"
  ).bind(order.id,templateId).first():null;
  let preparedValues=null;
  if(prepared){
    const values=JSON.parse(prepared.values_json);
    if(values.purchaseOrder!==po||values.revision!==prepared.revision)return invalid(503,request,env);
    preparedValues=values;
  }
  const status=result?
    result.verification_state==="verified"?"Approved":
    result.verification_state==="rejected"?"Needs a corrected form":"Received — awaiting review":
    prepared?"Private draft prepared from the confirmed request":"Not received";
  const detail=result?"<p><b>Latest version:</b> "+safe(result.revision)+"</p>":
    prepared?"<p><b>Draft revision:</b> "+safe(prepared.revision)+"</p>":"";
  const q=encodeURIComponent(po);
  // Display only owner-approved quote components. Do not guess total, discounts, or payments.
  const quoteRows=await env.JOURNEY_DB.prepare(
    "SELECT phase,revision,currency,expected_cents,owner_approved_at FROM journey_approved_invoice_quotes "+
    "WHERE order_id=? ORDER BY revision DESC"
  ).bind(order.id).all();
  const approvedQuotes=(quoteRows.results||[]).filter(x=>
    x.owner_approved_at&&x.currency==="USD"&&Number.isSafeInteger(x.expected_cents)&&x.expected_cents>=0);
  const usd=cents=>"$"+(Number(cents)/100).toFixed(2);
  const initialQuote=approvedQuotes.find(x=>x.phase==="upfront");
  const finalQuote=approvedQuotes.find(x=>x.phase==="final");
  const invoiceRows=await env.JOURNEY_DB.prepare(
    "SELECT invoice_id,phase,revision,expected_cents,settled_at,transaction_refs,verified_tip_cents FROM journey_payment_invoices "+
    "WHERE order_id=? ORDER BY revision DESC,phase"
  ).bind(order.id).all();
  const paymentQuery=await env.JOURNEY_DB.prepare(
    "SELECT invoice_id,provider,transaction_id,amount_cents,currency,method_label,received_at,verified_at "+
    "FROM journey_verified_payment_ledger WHERE order_id=? ORDER BY received_at,transaction_id"
  ).bind(order.id).all();
  const pendingReviewQuery=await env.JOURNEY_DB.prepare(
    "SELECT event_id,received_at,event_type FROM journey_provider_events "+
    "WHERE order_id=? AND provider='paypal' AND event_type='INVOICING.INVOICE.REFUNDED' "+
    "AND outcome='review' ORDER BY received_at DESC"
  ).bind(order.id).all();
  const pendingRefundReviews=pendingReviewQuery.results||[];
  const pendingDisputeQuery=await env.JOURNEY_DB.prepare(
    "SELECT event_id,received_at,event_type FROM journey_provider_events "+
    "WHERE order_id=? AND provider='paypal' AND event_type IN "+
    "('CUSTOMER.DISPUTE.CREATED','CUSTOMER.DISPUTE.UPDATED','CUSTOMER.DISPUTE.RESOLVED') "+
    "AND outcome='review' ORDER BY received_at DESC"
  ).bind(order.id).all();
  const pendingDisputeReviews=pendingDisputeQuery.results||[];
  const adjustmentQuery=await env.JOURNEY_DB.prepare(
    "SELECT invoice_id,transaction_id,adjustment_type,adjustment_id,amount_cents,effective_at "+
    "FROM journey_verified_payment_adjustments WHERE order_id=? ORDER BY effective_at"
  ).bind(order.id).all();
  const verifiedAdjustments=(adjustmentQuery.results||[]).filter(x=>
    ["refund","reversal","dispute_open","dispute_closed"].includes(x.adjustment_type)&&
    Number.isSafeInteger(x.amount_cents)&&x.amount_cents>=0);
  const verifiedEntries=(paymentQuery.results||[]).filter(x=>
    x.provider==="paypal"&&x.currency==="USD"&&Number.isSafeInteger(x.amount_cents)&&
    x.amount_cents>0&&typeof x.transaction_id==="string"&&
    /^[A-Za-z0-9_-]{1,100}$/.test(x.transaction_id));
  const invoiceSummaries=(invoiceRows.results||[]).map(inv=>{
    let refs=[];
    try{
      const parsed=JSON.parse(inv.transaction_refs||"null");
      if(Array.isArray(parsed)&&parsed.length&&parsed.length<=30&&
         parsed.every(x=>typeof x==="string"&&/^[A-Z0-9]{1,22}$/.test(x))&&
         new Set(parsed).size===parsed.length)refs=parsed;
    }catch{}
    const expected=Number(inv.expected_cents);
    const entries=verifiedEntries.filter(x=>x.invoice_id===inv.invoice_id);
    const adjustments=verifiedAdjustments.filter(x=>x.invoice_id===inv.invoice_id&&
      entries.some(t=>t.transaction_id===x.transaction_id));
    const gross=entries.reduce((n,x)=>n+x.amount_cents,0);
    const tip=inv.verified_tip_cents;
    const principal=gross-tip;
    const refunds=adjustments.filter(x=>["refund","reversal"].includes(x.adjustment_type))
      .reduce((n,x)=>n+x.amount_cents,0);
    const credited=principal-refunds;
    const disputed=adjustments.some(a=>a.adjustment_type==="dispute_open"&&
      !adjustments.some(b=>b.adjustment_type==="dispute_closed"&&
        b.transaction_id===a.transaction_id&&b.effective_at>=a.effective_at));
    const valid=Number.isSafeInteger(expected)&&expected>0&&
      Number.isSafeInteger(gross)&&Number.isSafeInteger(tip)&&tip>=0&&
      principal>=0&&principal<=expected&&refunds<=principal&&
      Number.isSafeInteger(credited)&&credited>=0;
    // A dispute holds final acceptance; a refund reverses the verified credit.
    const heldForRefundReview=pendingRefundReviews.length>0||pendingDisputeReviews.length>0||
      (tip>0&&refunds>0);
    const settled=!!inv.settled_at&&refs.length>0&&valid&&!disputed&&
      !heldForRefundReview&&credited===expected;
    const status=settled?"Paid":valid&&credited>0&&credited<expected?
      "Balance Due":inv.phase==="final"?"Final Payment Pending":"Unpaid";
    return {...inv,refs,entries,adjustments,credited,valid,
      disputed:disputed||heldForRefundReview,settled,status,
      remaining:valid?expected-credited:null};
  });
  const invoiceStatusRows=invoiceSummaries.map(inv=>
    '<tr><td>'+safe(inv.phase==="final"?"Final balance":"Initial invoice")+
    ' — Version '+safe(inv.revision)+'</td><td>'+safe(inv.status)+
    (inv.disputed?' (Dispute under review — not cleared)':'')+'</td>'+
    '<td>'+(Number.isSafeInteger(Number(inv.expected_cents))?safe(usd(inv.expected_cents)):"Not verified")+'</td>'+
    '<td>'+(inv.valid&&inv.entries.length?safe(usd(inv.credited)):
      inv.settled?"Pending transaction breakdown":"No recorded credits")+
    (inv.verified_tip_cents>0?'<br>Verified tip: '+safe(usd(inv.verified_tip_cents)):'')+'</td>'+
    '<td>'+(inv.remaining===null?"Review required":inv.disputed?
      "On hold — dispute review":safe(usd(inv.remaining)))+
    '</td></tr>'
  ).join("");
  const recordedPaymentRows=verifiedEntries.map(item=>
    '<tr><td>'+safe(item.received_at)+'</td><td>'+safe(usd(item.amount_cents))+
    '</td><td>'+safe(item.method_label)+'</td><td>'+safe(item.transaction_id)+
    '</td><td>Verified</td></tr>'
  ).join("");
  const unresolvedSettled=invoiceSummaries.some(inv=>inv.settled&&!inv.entries.length);
  const adjustmentRows=verifiedAdjustments.map(a=>
    '<tr><td>'+safe(a.effective_at)+'</td><td>'+safe(a.adjustment_type)+'</td>'+
    '<td>'+safe(usd(a.amount_cents))+'</td><td>'+safe(a.adjustment_id)+'</td></tr>'
  ).join("");
  let services=[];
  const withQuantity=(name,quantity)=>name+
    (Number.isSafeInteger(quantity)&&quantity>1?" × "+quantity:"");
  try{
    const requested=JSON.parse(order.requested_work||"null");
    if(Array.isArray(requested))services=requested.slice(0,30).flatMap(item=>{
      if(typeof item==="string"&&clean(item))return [{name:clean(item),addOns:[]}];
      if(!item||typeof item!=="object")return [];
      const name=clean(item.name||item.service||item.title||item.item);
      if(!name)return [];
      const addOns=Array.isArray(item.addOns)?item.addOns.slice(0,50).flatMap(addOn=>{
        const title=clean(addOn?.name);
        const details=clean(addOn?.details);
        return title?[withQuantity(title,addOn.quantity)+(details?" — "+details:"")]:[];
      }):[clean(item.addOns),clean(item.customization)].filter(Boolean);
      return [{name:withQuantity(name,item.quantity),addOns}];
    });
  }catch{}
  if(!services.length&&order.service)services=[{name:String(order.service),addOns:[]}];
  const serviceRows=services.map((service,i)=>
    '<label class="service-row"><input type="checkbox" checked aria-label="Requested service '+(i+1)+'"> '+safe(service.name)+'</label>'+
    (service.addOns.length?'<ul>'+service.addOns.map(x=>'<li>'+safe(x)+'</li>').join("")+'</ul>':"")).join("");
  const contactMarkup=kind==="sections_1_3"?
    (order.client_email?'<p><b>Customer email:</b> '+safe(preparedValues?.email??order.client_email)+'</p>':"")+
    (preparedValues?.phone?'<p><b>Customer phone:</b> '+safe(preparedValues.phone)+'</p>':"")+
    (order.requested_date?'<p><b>Requested project date:</b> '+safe(preparedValues?.requestedDeliveryDate??order.requested_date)+'</p>':""):"";
  const quoteMarkup='<section><h2>Requested Services & Digital Invoice Preview</h2>'+
    '<p>Check the requested services and add-ons below. Changes here are visual only; they will not alter your order or prices.</p>'+
    (serviceRows||'<p>No requested services are recorded for this purchase order.</p>')+
    '<p><b>Estimated total:</b> '+(initialQuote||finalQuote?
      'Shown on the verified, owner-approved itemized quote; no combined total is assumed here.':
      'Pending owner-approved itemized quote — no estimate available yet.')+'</p>'+
    (initialQuote?'<p><b>Approved initial amount:</b> '+safe(usd(initialQuote.expected_cents))+'</p>':'')+
    (finalQuote?'<p><b>Approved remaining invoice amount:</b> '+safe(usd(finalQuote.expected_cents))+'</p>':'')+
    (kind==="sections_1_3"?
      '<p><b>Before design starts.</b> We’ll review the agreement with you. It lists what you’ll receive and any hours included with each service. Once we both agree, Scruffy Butt Digital Designs gives final approval and moves your project to In Design.</p>'+
      '<p><b>Track your project.</b> Select Track Your Project on the website and enter the purchase order (PO) number from your invoice, signed agreement PDF, or receipt. Select your project to see the current stage and open each task for a short update.</p>':
      '<p><b>Included hours:</b> The number of hours included depends on the agreed services and package, and will be shown on the approved quote.</p>')+
    '<p><b>Additional billable hours:</b> Work beyond the included hours requires agreement. Where hourly billing applies, the approved labor rate is $65/hour; packages and branding kits are not billed hourly.</p>'+
    '<p><b>Final balance and credits:</b> Any independently verified payments already received will be credited to the final invoice. If a balance remains, it will be stated separately before payment is requested.</p>'+
    '<h3>Invoice Payment Status</h3>'+
    '<p>The invoice and receipt will display one of four statuses, based on the verified payment record:</p>'+
    '<ul><li><b>Paid</b> — The full amount due on the applicable invoice has been verified as received.</li>'+
    '<li><b>Balance Due</b> — One or more payments or credits have been applied, but an amount remains owed.</li>'+
    '<li><b>Unpaid</b> — No payment has been verified for this invoice.</li>'+
    '<li><b>Final Payment Pending</b> — The final remaining-balance invoice is awaiting confirmed settlement. Do not mark it Paid or release the copyright transfer form.</li></ul>'+
    '<p><b>Your invoice copy and receipt:</b> After payment is independently verified, a copy of the invoice and an accurate payment receipt will be made available. They will show the purchase order, invoice total, verified payments, credits applied, remaining balance, and the applicable payment status. No unverified payment may be shown as Paid.</p>'+
    '<h3>Recorded Invoice Status</h3>'+
    '<p>Read-only status from the private invoicing database. A final-balance invoice without verified settlement remains Final Payment Pending unless independently verified partial credits establish Balance Due. Credits are tied to their specific invoices and cannot be counted twice.</p>'+
    '<div style="overflow-x:auto"><table class="payment-table"><thead><tr><th>Invoice</th><th>Status</th><th>Invoice amount</th><th>Verified credits</th><th>Remaining</th></tr></thead><tbody>'+
    (invoiceStatusRows||'<tr><td colspan="5">No registered invoices for this purchase order.</td></tr>')+
    '</tbody></table></div>'+
    (unresolvedSettled?'<p>Some fully settled invoices need provider transaction reconciliation before detailed receipts can be issued.</p>':'')+
    ((pendingRefundReviews.length||pendingDisputeReviews.length)?
      '<p><strong>Payment review hold:</strong> Verified PayPal refund or dispute notices require owner reconciliation. No paid receipt, copyright release, or final approval is authorized. Refund notifications: '+
      safe(pendingRefundReviews.length)+'; dispute notifications: '+safe(pendingDisputeReviews.length)+'.</p>':'')+
    '<h3>Verified Refunds, Reversals & Disputes</h3>'+
    '<p>Verified refunds and reversals reduce payment credits. An open dispute places the invoice on review hold; paid receipts or copyright release must not be authorized from this preview.</p>'+
    '<div style="overflow-x:auto"><table class="payment-table"><thead><tr><th>Effective date</th><th>Type</th><th>Amount</th><th>Provider reference</th></tr></thead><tbody>'+
    (adjustmentRows||'<tr><td colspan="4">No verified payment adjustments recorded.</td></tr>')+
    '</tbody></table></div>'+
    '<h3>Payment History & Transaction Confirmations</h3>'+
    '<p>Every verified payment will be listed separately with the payment amount, date received, payment method, and provider transaction confirmation code. This includes deposit payments and payments toward the final balance.</p>'+
    '<div role="region" aria-label="Payment history preview" style="overflow-x:auto"><table class="payment-table"><thead><tr><th>Payment date</th><th>Amount</th><th>Payment method</th><th>Transaction confirmation code</th><th>Verification</th></tr></thead>'+
    '<tbody>'+(recordedPaymentRows||'<tr><td colspan="5">No independently verified payment transactions recorded for this purchase order.</td></tr>')+'</tbody></table></div>'+
    '<p>Transaction date, method, amount, and ID come only from authenticated provider-verified ledger entries. If none are available, no individual payment detail is invented. Refund and dispute reconciliation must be completed before customer-facing final receipts are enabled.</p>'+
    '<p>Payment method and transaction confirmation must match the verified payment-provider record. Show only an appropriate transaction reference, never a full bank account number or payment-card number.</p>'+
    '<p>Service details, customizations, add-ons, included hours, extra work, discounts and payment terms are subject to individual agreement. This preview does not generate an invoice or authorize charges.</p></section>';
  const policySections=kind==="sections_1_3"?
    ["Project Services & Deliverables","Pricing, Included Hours & Extra Work","Deposits, Payments & Final Balance","Privacy, AI & Portfolio Permissions","Changes, Delivery & Customer Approval"]:
    kind==="liability_waiver"?
    ["Project Information","Customer Responsibilities","Digital Services & Third-Party Limitations","Materials & Permissions","Liability Acknowledgment","Review & Signature"]:
    kind==="nda"?
    ["Confidential Information","Permitted Uses & Disclosure","Information Protection"]:
    ["Approved Work & Copyright Transfer","Final Payment Verification","Client Acceptance & Owner Approval"];
  const initialsMarkup='<section><h2>Initial Each Policy Section</h2>'+
    '<p>Your initials can be suggested from your printed name. Each box stays editable so you may initial sections individually.</p>'+
    policySections.map((label,i)=>'<label class="initial-row"><span>'+(i+1)+'. '+safe(label)+'</span>'+
      '<input type="text" class="policy-initials" maxlength="8" placeholder="Initials" aria-label="Initials for '+safe(label)+'"></label>').join("")+
    '</section>';
  // Mobile-friendly, owner-only signature UX rehearsal. No write endpoint exists:
  // never treat this preview as consent, a binding signature, or signed evidence.
  const signingNonce=crypto.randomUUID().replace(/-/g,"");
  const signingScript='<script nonce="'+signingNonce+'">'+
    '(function(){'+
    'const canvas=document.getElementById("signature-pad");'+
    'const nameField=document.getElementById("signer-name"),typedField=document.getElementById("typed-signature"),stylePreview=document.getElementById("signature-script-preview");'+
    'function refreshName(){const name=nameField.value.trim(),initials=name.split(/\\s+/).filter(Boolean).map(part=>part[0]).join("").slice(0,8).toUpperCase();document.querySelectorAll(".policy-initials").forEach(el=>{if(!el.dataset.edited)el.value=initials;});}'+
    'nameField.addEventListener("input",refreshName);'+
    'document.querySelectorAll(".policy-initials").forEach(el=>el.addEventListener("input",()=>{el.dataset.edited="1";}));'+
    'typedField.addEventListener("input",()=>{stylePreview.textContent=typedField.value||"Your cursive signature preview";});'+
    'if(!canvas)return;'+
    'const ctx=canvas.getContext("2d");if(!ctx)return;let drawing=false,ink=false,activePointer=null;'+
    'function reset(){ctx.clearRect(0,0,canvas.width,canvas.height);ink=false;drawing=false;activePointer=null;document.getElementById("signature-status").textContent="Signature area is empty.";}'+
    'function point(ev){const b=canvas.getBoundingClientRect();return {x:(ev.clientX-b.left)*canvas.width/b.width,y:(ev.clientY-b.top)*canvas.height/b.height};}'+
    'canvas.addEventListener("pointerdown",function(e){if(drawing||e.pointerType==="mouse"&&e.button!==0)return;drawing=true;activePointer=e.pointerId;try{canvas.setPointerCapture(e.pointerId);}catch(_){}const p=point(e);ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineWidth=3;ctx.lineCap="round";ctx.strokeStyle="#191919";ctx.lineTo(p.x+.3,p.y+.3);ctx.stroke();ink=true;document.getElementById("signature-status").textContent="Signature drawn. Use Preview Signature to check.";e.preventDefault();});'+
    'canvas.addEventListener("pointermove",function(e){if(!drawing||e.pointerId!==activePointer)return;const p=point(e);ctx.lineTo(p.x,p.y);ctx.stroke();e.preventDefault();});'+
    'function end(e){if(e.pointerId!==activePointer)return;drawing=false;activePointer=null;} canvas.addEventListener("pointerup",end);canvas.addEventListener("pointercancel",end);canvas.addEventListener("lostpointercapture",end);'+
    'document.getElementById("clear-signature").addEventListener("click",reset);'+
    'document.getElementById("preview-signature").addEventListener("click",function(){'+
    'const name=document.getElementById("signer-name").value.trim();const agreed=document.getElementById("signer-ack").checked;'+
    'const typed=document.getElementById("typed-signature").value.trim();'+
    'const status=document.getElementById("signature-status");'+
    'if(name.length<2||!agreed||(!ink&&typed.length<2)){status.textContent="Enter your name, acknowledge the terms, and draw or type a signature.";return;}'+
    'status.textContent="Preview complete. This signature has NOT been submitted, saved, or accepted. Signing will be enabled only after customer identity verification and legal approval.";'+
    '});'+
    '})();</script>';
  // Owner-only liability draft with an interactive, UNSAVED sample signature pad.
  const waiverDraft=kind==="liability_waiver"?
    '<section aria-label="Liability Waiver draft"><h2>Customer Liability Waiver &amp; Acknowledgment</h2>'+
    '<p><strong>DRAFT — For legal review. Not approved for customer signing.</strong></p>'+
    '<p><b>Purchase Order:</b> '+safe(po)+'</p>'+
    '<p><b>Customer Name:</b> '+safe(order.client_name)+'</p>'+
    '<p><b>Requested Service:</b> '+safe(order.service||"See project order")+'</p>'+
    '<p><b>Date:</b> ____________________</p>'+
    '<h3>1. Purpose of This Form</h3>'+
    '<p>This form explains the responsibilities and possible limitations involved in digital design and creative services provided by Scruffy Butt Digital Designs. The specific services and approved changes are described in the customer project agreement.</p>'+
    '<h3>2. Customer Responsibilities</h3>'+
    '<p>I agree to provide accurate instructions, timely feedback, and materials that I own or have permission to use. I will review designs, spelling, names, images, and project information before final approval.</p>'+
    '<h3>3. Digital Designs and Third-Party Services</h3>'+
    '<p>I understand that designs and websites may appear differently across devices, browsers, printers, and other platforms. Third-party services can have their own terms or interruptions. Any specific guarantees or agreed delivery dates remain governed by the approved project agreement.</p>'+
    '<h3>4. Materials and Permissions</h3>'+
    '<p>I confirm that I have the right to provide any text, logos, photographs, artwork, or other materials for my order, and I will identify any restrictions before they are used.</p>'+
    '<h3>5. Liability Acknowledgment</h3>'+
    '<p>I acknowledge the responsibilities and ordinary project risks described above. Any release or limitation of liability must be consistent with the project agreement and applicable law. This form does not waive liability that cannot legally be waived, including fraud or intentional misconduct.</p>'+
    '<h3>6. Review and Signature</h3>'+
    '<p>I have read this form and had an opportunity to ask questions before signing its final approved version.</p>'+
    '<p><small>The signing fields are shown below for all required agreements.</small></p></section>':
    "";
  const signatureMarkup='<section class="signbox"><h2>Print Name, Initial & Sign Online</h2>'+
    '<p><strong>Signing preview only.</strong> No signature is saved or submitted.</p>'+
    '<label for="signer-name">Printed full name</label>'+
    '<input id="signer-name" type="text" maxlength="120" autocomplete="off" placeholder="Print full name">'+
    initialsMarkup+
    '<label for="signature-pad">Draw signature using finger, stylus, or mouse</label>'+
    '<canvas id="signature-pad" width="650" height="190" role="img" aria-label="Draw your signature"></canvas>'+
    '<button type="button" id="clear-signature">Clear drawing</button>'+
    '<label for="typed-signature">Or type your signature</label>'+
    '<input id="typed-signature" type="text" maxlength="120" autocomplete="off" placeholder="Type your signature">'+
    '<p class="script-preview" id="signature-script-preview" aria-live="polite">Your cursive signature preview</p>'+
    '<label class="ack"><input type="checkbox" id="signer-ack"> I have read this draft form and reviewed each policy section.</label>'+
    '<button type="button" id="preview-signature">Preview Signature — Do Not Submit</button>'+
    '<p id="signature-status" role="status" aria-live="polite">Signature area is empty.</p>'+
    '<p><small>No customer signature or approval is created on this page.</small></p></section>';
  // Locked customer download preview: an owner's private audit PDF link is separate.
  // Real export requires the customer AND any required owner signatures, the
  // finalized immutable signed document, and separate verified invoice evidence.
  const pdfDownloads='<section><h2>Download Completed Documents</h2>'+
    '<p>A final PDF copy of the signed agreement will be available after all required signatures and the owner approval are verified.</p>'+
    '<p><button type="button" disabled aria-disabled="true" title="Final signatures not verified">Download Signed Agreement PDF — Locked</button></p>'+
    '<p><b>Invoice PDF:</b> A finalized invoice copy will be available after the applicable final invoice and required signature records are completed and verified.</p>'+
    '<p><button type="button" disabled aria-disabled="true" title="Final invoice not verified">Download Final Invoice PDF — Locked</button></p>'+
    '<p>No PDF is available from this signing preview. Customers will not need to download and reupload forms to sign.</p></section>';
  const html='<!doctype html><html lang="en"><head><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width, initial-scale=1">'+
    '<meta name="robots" content="noindex,nofollow">'+
    '<title>'+safe(cfg.title)+'</title>'+
    '<style>body{font:17px/1.6 system-ui,sans-serif;max-width:760px;margin:0 auto;padding:22px;background:#18121b;color:#fff}h1{color:#ff8dca;font-size:1.55rem}section{border:1px solid #d8ac61;border-radius:12px;padding:18px;margin:18px 0;min-width:0;box-sizing:border-box}a{color:#ffb8df}p{overflow-wrap:anywhere}.signbox{background:#2a202c;padding:16px;border-radius:12px}.signbox label{display:block;margin:14px 0 5px}.signbox input[type=text]{box-sizing:border-box;width:100%;padding:12px;border-radius:7px;border:1px solid #d8ac61;font-size:17px}.signbox canvas{width:100%;max-width:100%;height:190px;background:#fff;border:2px solid #d8ac61;border-radius:8px;touch-action:none;display:block;box-sizing:border-box}.signbox button{padding:12px 18px;background:#ff8dca;color:#191019;border:0;border-radius:7px;font-size:16px;margin:12px 8px 6px 0}.ack{display:flex!important;align-items:flex-start;gap:8px}.ack input{margin-top:8px}.initial-row{display:flex!important;align-items:center;justify-content:space-between;gap:12px;margin:12px 0!important;border-bottom:1px solid #70566c;padding:8px 0}.initial-row input{max-width:100px!important;min-width:75px}.service-row{display:flex;gap:10px;align-items:flex-start;margin:10px 0}.script-preview{font-family:"Brush Script MT","Segoe Script","Apple Chancery",cursive;font-size:clamp(27px,5vw,45px);color:#ffd0e7;min-height:65px;overflow-wrap:anywhere}.payment-table{width:100%;border-collapse:collapse;font-size:14px}.payment-table th,.payment-table td{padding:9px;border:1px solid #806074;text-align:left;vertical-align:top}.payment-table th{background:#3b293b}@media print{.signbox{display:none}}</style>'+
    '</head><body>'+
    '<p><a href="/__private/agreement-forms?po='+q+'">All Agreement Forms</a></p>'+
    '<h1>'+safe(cfg.title)+'</h1>'+
    '<p><b>Purchase order:</b> '+safe(po)+'</p>'+
    '<p><b>Customer:</b> '+safe(order.client_name)+'</p>'+
    contactMarkup+
    waiverDraft+
    quoteMarkup+
    '<section><h2>What this form covers</h2><p>'+safe(cfg.description)+'</p>'+
    '<p><b>When required:</b> '+safe(cfg.when)+'</p></section>'+
    signatureMarkup+
    pdfDownloads+
    '<section><h2>Form Status</h2><p>'+safe(status)+'</p>'+detail+
    '<p>This is a private owner-only preview. Customer forms, electronic signing and notifications are not enabled.</p></section>'+
    '<p><a href="/__private/invoice-review?po='+q+'">Return to purchase order review</a></p>'+
    signingScript+
    '</body></html>';
  return new Response(html,{headers:{...commonHeaders,
    "Content-Type":"text/html; charset=utf-8",
    "Content-Security-Policy":"default-src 'none';style-src 'unsafe-inline';script-src 'nonce-"+signingNonce+"';frame-ancestors 'none'",
    "Vary":"Cookie"}});
}
async function ownerAgreementFormsIndex(request,env){
  const url=new URL(request.url);
  if(request.method!=="GET"||url.hostname!=="journey-sandbox.scruffybuttdigitaldesigns.com"||
     env.JOURNEY_ENABLE_PRIVATE_TEST!=="true"||!env.JOURNEY_DB)return invalid(404,request,env);
  if(!(await validOwnerAccessJwt(request,env)))return invalid(403,request,env);
  const po=url.searchParams.get("po")||"";
  if(!/^SBDD-20\d{2}-\d{7}$/.test(po))return invalid(400,request,env);
  const order=await env.JOURNEY_DB.prepare("SELECT id FROM journey_orders WHERE purchase_order=?").bind(po).first();
  if(!order)return invalid(404,request,env);
  const q=encodeURIComponent(po),safe=x=>escapeHtml(String(x??""));
  const link=(kind,title,blurb)=>'<section><h2><a href="/__private/agreement-form?po='+q+'&kind='+kind+'">'+safe(title)+'</a></h2><p>'+safe(blurb)+'</p></section>';
  const forms=[
    ["customer-agreement","sections_1_3","Customer Policies & Project Agreement","Initial customer policies and project terms"],
    ["liability-acknowledgment","liability_waiver","Customer Liability Waiver & Acknowledgment","Required with the initial agreement packet"],
    ["nda","nda","Confidentiality Agreement (NDA)","Included when requested on the main form"]
  ];
  let sections;
  if(env.JOURNEY_ENABLE_AGREEMENT_DRAFTS==="true"){
    const {results}=await env.JOURNEY_DB.prepare(
      "SELECT template_id,revision FROM journey_agreement_drafts WHERE order_id=? ORDER BY revision DESC"
    ).bind(order.id).all();
    const prepared=new Map();
    for(const row of results||[])if(!prepared.has(row.template_id))prepared.set(row.template_id,row.revision);
    const packet=forms.filter(([id])=>prepared.has(id)).map(([id,kind,title,blurb])=>
      link(kind,title,blurb+" · Draft revision "+prepared.get(id)+" · Awaiting owner review")
    ).join("");
    sections='<h2>Prepared agreement drafts</h2>'+
      (packet||'<p>No agreement drafts have been prepared for this PO yet.</p>');
  }else{
    sections=forms.map(([,kind,title,blurb])=>link(kind,title,blurb)).join("");
  }
  const release=await sandboxSection4Status(env,po);
  if(release.available){
    sections+=link("section_4","Copyright Transfer & Final Project Release Form",
      "Check the private copyright transfer draft and handoff status.");
    if(sandboxCopyrightSigningEnabled(env)&&po===env.JOURNEY_SANDBOX_COPYRIGHT_PO){
      const filed=await env.JOURNEY_DB.prepare("SELECT s.final_ref FROM journey_sandbox_copyright_signing s "+
        "JOIN journey_orders o ON o.id=s.order_id WHERE o.purchase_order=? AND s.revision=? AND s.final_ref IS NOT NULL")
        .bind(po,release.invoice.revision).first();
      if(filed)sections+='<section><h2>File and Form History</h2><p><a href="'+
        safe(sandboxSigningUrl("owner",po)+"#file-history")+'">Open File and Form History</a></p></section>';
    }
  }
  if(env.JOURNEY_ENABLE_SANDBOX_INTAKE_PDFS==="true"&&sandboxCopyrightSigningEnabled(env)&&po===env.JOURNEY_SANDBOX_COPYRIGHT_PO)
    sections+='<section><h2>Sandbox intake PDFs</h2><p><a href="'+
      safe(sandboxSigningUrl("owner",po)+"&flow=intake")+'">Review, sign, and download the two sandbox intake PDFs</a></p></section>';
  if(sandboxOwnerArchiveEnabled(env)&&sandboxCopyrightSigningEnabled(env)&&po===env.JOURNEY_SANDBOX_COPYRIGHT_PO)
    sections+='<section><h2>Owner closeout</h2><p><a href="'+
      safe(sandboxSigningUrl("owner",po)+"&flow=owner-archive")+'">Private owner Completed ZIP</a></p></section>';
  const html='<!doctype html><html lang="en"><head><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow">'+
    '<title>Agreement Forms</title><style>body{font:17px/1.55 system-ui,sans-serif;max-width:760px;margin:auto;padding:22px;color:#fff;background:#18121b}h1{color:#ff8dca}a{color:#ffb8df}section{border:1px solid #d8ac61;border-radius:12px;padding:18px;margin:18px 0}</style>'+
    '</head><body><p><a href="/__private/invoice-review?po='+q+'">Back to purchase order</a></p>'+
    '<h1>Agreement Forms</h1><p>Purchase order: '+safe(po)+'</p>'+
    '<p>Review the drafts filed under this purchase order. This is a private preview.</p>'+
    sections+
    '</body></html>';
  return new Response(html,{headers:{...commonHeaders,
    "Content-Type":"text/html; charset=utf-8",
    "Content-Security-Policy":"default-src 'none';style-src 'unsafe-inline';frame-ancestors 'none'",
    "Vary":"Cookie"}});
}

async function ownerPayPalInvoiceSummary(env,order,invoices) {
  const activeInvoices=invoices.filter((invoice,index)=>
    paymentInvoiceId.test(invoice.invoice_id) &&
    invoices.findIndex(candidate=>candidate.phase===invoice.phase)===index);
  if(!activeInvoices.length||env.JOURNEY_PAYPAL_ENVIRONMENT!=="sandbox")return "";
  const usd=cents=>cents===null?"Unavailable":"USD "+(cents/100).toFixed(2);
  let token;
  try{token=await paypalAuth(env,{forWebhook:false});}
  catch{return "<p>PayPal Sandbox totals are temporarily unavailable.</p>";}
  const statuses=new Set([
    "DRAFT","SCHEDULED","SENT","UNPAID","PAYMENT_PENDING","PARTIALLY_PAID","PAID",
    "MARKED_AS_PAID","CANCELLED","REFUNDED","PARTIALLY_REFUNDED","MARKED_AS_REFUNDED"
  ]);
  const summaries=await Promise.all(activeInvoices.map(async registered=>{
    const heading="<h4>"+(registered.phase==="upfront"?"Upfront":"Final")+" invoice</h4>";
    try{
      const reply=await fetch("https://api-m.sandbox.paypal.com/v2/invoicing/invoices/"+registered.invoice_id,{
        headers:{Authorization:"Bearer "+token},redirect:"error",signal:AbortSignal.timeout(8000)
      });
      if(!reply.ok)throw Error("PayPal invoice unavailable");
      const invoice=await reply.json();
      if(invoice.id!==registered.invoice_id||invoice.detail?.reference!==order.purchase_order)
        return heading+"<p>PayPal invoice reference needs owner review.</p>";
      const total=nativeCents(invoice.amount);
      const due=nativeCents(invoice.due_amount);
      const paid=nativeCents(invoice.payments?.paid_amount);
      const amounts=matchPayPalInvoiceAmounts(invoice,registered.expected_cents);
      const transactions=invoice.payments?.transactions;
      const manual=invoice.status==="MARKED_AS_PAID"||
        (Array.isArray(transactions)&&transactions.some(transaction=>transaction?.type==="EXTERNAL"));
      const status=statuses.has(invoice.status)?invoice.status.replaceAll("_"," "):"Unknown";
      return heading+"<dl><dt>PayPal status</dt><dd>"+status+
        "</dd><dt>Approved amount</dt><dd>"+usd(registered.expected_cents)+
        "</dd><dt>PayPal invoice total</dt><dd>"+usd(total)+
        "</dd><dt>PayPal amount paid</dt><dd>"+usd(paid)+
        (amounts?.tipCents>0?"</dd><dt>PayPal tip</dt><dd>"+usd(amounts.tipCents):"")+
        "</dd><dt>PayPal amount due</dt><dd>"+usd(due)+"</dd></dl>"+
        (total===null?"<p>PayPal did not report a comparable USD total.</p>":!amounts?
          "<p>PayPal total differs from the approved amount. Reconcile the invoice in owner review before proceeding.</p>":"")+
        (manual?"<p>PayPal shows an owner-recorded payment. Sandbox checkout verification is separate.</p>":"");
    }catch{return heading+"<p>PayPal Sandbox totals are temporarily unavailable.</p>";}
  }));
  return "<section><h3>Current PayPal Sandbox invoice</h3>"+summaries.join("")+"</section>";
}

async function ownerInvoiceReviewPage(request,env) {
  const url=new URL(request.url);
  if(request.method!=="GET" || url.hostname!=="journey-sandbox.scruffybuttdigitaldesigns.com" ||
     env.JOURNEY_ENABLE_PRIVATE_TEST!=="true" || !env.JOURNEY_DB)return invalid(404,request,env);
  if(!(await validOwnerAccessJwt(request,env)))return invalid(403,request,env);
  const po=url.searchParams.get("po")||"";
  const safe=value=>escapeHtml(String(value??""));
  let result="<p>Enter a purchase order to review its invoices.</p>";
  if(po) {
    if(!/^SBDD-20\d{2}-\d{7}$/.test(po))result="<p>Invalid purchase order format.</p>";
    else {
      const order=await env.JOURNEY_DB.prepare(
        "SELECT id,purchase_order,client_name,client_email,service,stage,requested_work FROM journey_orders WHERE purchase_order=?"
      ).bind(po).first();
      if(!order)result="<p>Purchase order not found.</p>";
      else {
        const quotes=await env.JOURNEY_DB.prepare(
          "SELECT revision,phase,quote_id,currency,expected_cents,approved_lines_json,owner_approved_at FROM journey_approved_invoice_quotes WHERE order_id=? ORDER BY revision,phase"
        ).bind(order.id).all();
        const invoices=await env.JOURNEY_DB.prepare(
          "SELECT revision,phase,invoice_id,expected_cents,settled_at FROM journey_payment_invoices WHERE order_id=? ORDER BY revision DESC"
        ).bind(order.id).all();
        const paypalSummary=await ownerPayPalInvoiceSummary(env,order,invoices.results||[]);
        const qrows=(quotes.results||[]).map(q=>{
          let approval="Quote requires review";
          try {
            paypalDraftFromApprovedQuote({order,approvedQuote:{
              quoteId:q.quote_id,purchaseOrder:po,approvalStatus:"approved",
              ownerApprovedAt:q.owner_approved_at,revision:q.revision,phase:q.phase,
              currency:q.currency,expectedCents:q.expected_cents,
              lines:JSON.parse(q.approved_lines_json)
            }});
            approval="Approved quote";
          }catch{}
          const inv=(invoices.results||[]).find(i=>i.phase===q.phase && i.revision===q.revision);
          return "<section><h3>"+safe(q.phase)+" / Revision "+safe(q.revision)+"</h3>"+
            "<p>"+safe(approval)+"</p><p>USD "+safe((q.expected_cents/100).toFixed(2))+"</p>"+
            (inv?"<p>PayPal invoice: "+safe(inv.invoice_id)+"</p>":
              "<p>Draft not registered. Draft creation remains subject to owner-only controls.</p>")+"</section>";
        }).join("");
        const historical=(invoices.results||[]).filter(i=>!(quotes.results||[]).some(q=>
          q.revision===i.revision && q.phase===i.phase)).map(i=>
          "<section><p>Registered "+safe(i.phase)+" invoice: "+safe(i.invoice_id)+"</p></section>"
        ).join("");
        let requested="<p>No structured service selections recorded.</p>";
        try {
          const work=JSON.parse(order.requested_work||"[]");
          if(Array.isArray(work)&&work.length)requested="<ul>"+work.map(x=>
            "<li>"+safe(x.name)+" (quantity "+safe(x.quantity)+")"+
            (Array.isArray(x.addOns)?"<ul>"+x.addOns.map(a=>"<li>"+safe(a.name)+
              " (quantity "+safe(a.quantity)+")</li>").join("")+"</ul>":"")+"</li>"
          ).join("")+"</ul>";
        }catch{}
        // Read-only readiness assessment. No signed agreement or independently
        // calculated quote is recorded in this native Project Journey schema yet.
        // Never treat a self-attestation checkbox as verified agreement evidence.
        const workPresent=(()=>{
          try{return Array.isArray(JSON.parse(order.requested_work||"null"))&&
            JSON.parse(order.requested_work).length>0;}catch{return false;}
        })();
        const evidenceQuery=await env.JOURNEY_DB.prepare(
          "SELECT revision,agreement_kind,verification_state,received_at,verified_at,document_sha256 FROM journey_agreement_evidence WHERE order_id=? ORDER BY revision,agreement_kind"
        ).bind(order.id).all();
        const evidence=(evidenceQuery.results||[]).filter(e=>e.agreement_kind!=="section_4");
        const formName=kind=>({
          sections_1_3:"Customer Policies & Project Agreement",
          nda:"Confidentiality Agreement (NDA)",
          liability_waiver:"Customer Liability Waiver & Acknowledgment",
          other:"Additional Project Form"
        })[kind]||"Project Form";
        const reviewCsrf=await reviewSecurityToken(po,env);
        const nextEvidenceRevision=evidence.reduce((max,e)=>Math.max(max,Number(e.revision)||0),0)+1;
        const replacementCsrf=await ownerUploadCsrfToken(po,env);
        const replacementEnabled=env.JOURNEY_ENABLE_AGREEMENT_UPLOADS==="true" &&
          !!env.JOURNEY_PRIVATE_AGREEMENTS && nextEvidenceRevision<=999;
        const evidenceMarkup=evidence.length?
          evidence.map(e=>{
            const query='?po='+encodeURIComponent(po)+'&revision='+encodeURIComponent(e.revision)+
              '&kind='+encodeURIComponent(e.agreement_kind);
            const smokeReview=env.JOURNEY_ENABLE_SANDBOX_AGREEMENT_SMOKE==="true"&&
              po==="SBDD-2026-0000008"&&e.revision===100&&e.agreement_kind==="other"&&
              e.document_sha256==="bdc3718bb1103384c0988ae0b81b2c55a44182b6d993fa8f3436b53fa61e6ef5";
            const canReview=(env.JOURNEY_ENABLE_AGREEMENT_REVIEWS==="true"||smokeReview)&&
              e.verification_state==="received";
            return '<section><b>'+safe(formName(e.agreement_kind))+' — Version '+safe(e.revision)+'</b>'+
              '<p>Status: '+safe(e.verification_state)+'</p>'+
              '<p><a href="/__private/agreement-download'+safe(query+'&preview=1')+'" target="_blank" rel="noopener">Preview Agreement PDF</a> · '+
              '<a href="/__private/agreement-download'+safe(query)+'">Download Agreement PDF</a></p>'+
              (e.verification_state==="rejected"?
                '<div><h4>Upload a Corrected Agreement Form</h4>'+
                '<p>This form was rejected. Upload the corrected, signed form as a new version. The previous file and review are kept.</p>'+
                (evidence.some(other=>other.agreement_kind===e.agreement_kind&&Number(other.revision)>Number(e.revision))?
                  '<p>A newer revision already exists for this document type.</p>':
                  (replacementEnabled?
                    '<form method="post" action="/__private/upload-agreement-evidence" enctype="multipart/form-data">'+
                    '<input type="hidden" name="po" value="'+safe(po)+'">'+
                    '<input type="hidden" name="csrf" value="'+safe(replacementCsrf)+'">'+
                    '<input type="hidden" name="replacesRevision" value="'+safe(e.revision)+'">'+
                    '<input type="hidden" name="revision" value="'+safe(nextEvidenceRevision)+'">'+
                    '<input type="hidden" name="kind" value="'+safe(e.agreement_kind)+'">'+
                    '<label for="replacement-'+safe(e.revision)+'-'+safe(e.agreement_kind)+'">Corrected signed PDF (maximum 5 MB)</label>'+
                    '<input id="replacement-'+safe(e.revision)+'-'+safe(e.agreement_kind)+'" name="document" type="file" accept=".pdf,application/pdf" required>'+
                    '<button type="submit">Reupload Corrected Form — Version '+safe(nextEvidenceRevision)+'</button>'+
                    '</form>':
                    '<p>Reupload a corrected form will be available when secure uploads are enabled.</p>'))+
                '</div>':'')+
              (canReview?'<form method="post" action="/__private/agreement-review">'+
              '<input type="hidden" name="po" value="'+safe(po)+'">'+
              '<input type="hidden" name="revision" value="'+safe(e.revision)+'">'+
              '<input type="hidden" name="kind" value="'+safe(e.agreement_kind)+'">'+
              '<input type="hidden" name="digest" value="'+safe(e.document_sha256)+'">'+
              '<input type="hidden" name="csrf" value="'+safe(reviewCsrf)+'">'+
              '<label>Agreement review result<select name="decision">'+
              (smokeReview&&env.JOURNEY_ENABLE_AGREEMENT_REVIEWS!=="true"?
                '<option value="rejected">Reject fictional unsigned document</option>':
                '<option value="verified">Verified by owner</option><option value="rejected">Rejected</option>')+
              '</select></label>'+
              '<label>Reason for decision<input name="reviewNote" minlength="10" maxlength="1000" required></label>'+
              '<label><input type="checkbox" name="attest" value="yes" required> I downloaded and inspected the document and its required signatures.</label>'+
              '<button type="submit">Save Review Decision</button></form>':
              '<p>Review completed or not available yet.</p>')+'</section>';
          }).join(""):
          '<p>No agreement forms have been uploaded for this purchase order.</p>';
        const hasVerifiedAgreement=evidence.some(e=>e.verification_state==="verified"&&
          e.agreement_kind==="sections_1_3");
        const smokeUpload=env.JOURNEY_ENABLE_SANDBOX_AGREEMENT_SMOKE==="true" &&
          po==="SBDD-2026-0000008";
        const uploadReady=(env.JOURNEY_ENABLE_AGREEMENT_UPLOADS==="true"||smokeUpload) &&
          !!env.JOURNEY_PRIVATE_AGREEMENTS;
        const uploadCsrf=uploadReady?await ownerUploadCsrfToken(po,env):"";
        const noFileTest='';
        const uploadPanel='<section><h3>Upload Agreement Form</h3>'+
          '<p>Private PDF upload requires owner access and secure R2 storage. Uploaded documents '+
          'are marked Received and must be reviewed before approval.</p>'+
          (smokeUpload?'<p><strong>Sandbox test active:</strong> only the exact fictional PDF will be accepted for revision 100.</p>':'')+
          '<form method="post" action="/__private/upload-agreement-evidence" enctype="multipart/form-data">'+
          '<input type="hidden" name="po" value="'+safe(po)+'">'+
          '<input type="hidden" name="csrf" value="'+safe(uploadCsrf)+'">'+
          '<input type="hidden" name="replacesRevision" value="">'+
          '<label>Revision<input type="number" name="revision" min="1" max="999" value="'+(smokeUpload?'100':'1')+'" required '+(smokeUpload?'readonly':'')+'></label>'+
          '<label>Document type<select name="kind">'+(smokeUpload?
          '<option value="other">Fictional unsigned test only</option>':
          '<option value="sections_1_3">Customer Policies &amp; Project Agreement</option>'+
          '<option value="nda">Confidentiality Agreement (NDA)</option>'+
          '<option value="other">Additional Project Form</option>')+'</select></label>'+
          '<label for="agreement-pdf">Choose Agreement PDF (max 5 MB)</label>'+
          '<input id="agreement-pdf" type="file" name="document" accept=".pdf,application/pdf" required aria-label="Browse Files for fictional PDF">'+
          '<p class="filehelp">On iPhone, tap <b>Choose File</b>, then <b>Browse</b> to open the Files app. The file must be saved in Files before selecting it.</p>'+
          (smokeUpload?'<p>Choose FICTIONAL_AGREEMENT_TEST.pdf and tap Upload. If an error appears, note its HTTP status.</p>':'')+
          (uploadReady?'<button type="submit">Upload Fictional Test PDF</button>':
          '<p><strong>Upload is disabled.</strong> No file will be submitted until owner-only testing is enabled.</p>')+
          (smokeUpload?'<p>Sandbox smoke test: upload ONLY the supplied fictional test PDF. All other files, customer POs, and revisions are rejected.</p>':'')+
          (!uploadReady?'<p>All real customer uploads remain disabled.</p>':'')+
          '</form></section>';
        const agreementPanel='<section><h3>Agreement Forms</h3>'+evidenceMarkup+
          (sandboxCopyrightSigningEnabled(env)&&po===env.JOURNEY_SANDBOX_COPYRIGHT_PO?
            '<p><a href="'+safe(sandboxSigningUrl("owner",po)+"#file-history")+'">Open File and Form History</a></p>':'')+
          '<p>Only signed forms that have been reviewed and approved meet the agreement requirements. '+
          'Uploading a form does not mean it has been approved.</p></section>';
        // Owner preview only: original main-form answers must be persisted and
        // verified before any automatic customer dispatch is enabled.
        // NDA is required only when the customer opted in on the main form.
        const latestFormStatus=kind=>{
          const rows=evidence.filter(e=>e.agreement_kind===kind).sort((a,b)=>b.revision-a.revision);
          return rows.length?(rows[0].verification_state==="verified"?"Approved":
            rows[0].verification_state==="rejected"?"Needs corrected form":"Waiting for review"):"Not received";
        };
        const previewRow=(name,kind,required,detail)=>'<li><a href="/__private/agreement-form?po='+encodeURIComponent(po)+'&kind='+encodeURIComponent(kind)+'"><b>'+safe(name)+'</b></a> — '+
          (required?safe(latestFormStatus(kind)):'Not required for this preview')+
          '<p>'+safe(detail)+'</p></li>';
        const formPlan='<section><h3>Agreement Forms — Separate Pages</h3>'+
          '<p><a href="/__private/agreement-forms?po='+encodeURIComponent(po)+'">Open all Agreement Forms</a></p>'+
          '<p>Forms are selected by the answers on the main customer form. The customer is not asked again here.</p>'+
          '<ul>'+
          previewRow('Customer Policies & Project Agreement','sections_1_3',true,
            'Included for every customer as the initial project policies and permissions form.')+
          '<li><a href="/__private/agreement-form?po='+encodeURIComponent(po)+'&kind=liability_waiver"><b>Customer Liability Waiver & Acknowledgment</b></a> — Required for every customer as part of the initial agreement packet. Legal wording and signature process must be approved before use.</li>'+
          '<li><a href="/__private/agreement-form?po='+encodeURIComponent(po)+'&kind=nda"><b>Confidentiality Agreement (NDA)</b></a> — Added automatically when the customer selects Yes on the main form.</li>'+
          '</ul><p>This is an owner-only informational preview; original main-form answers are not yet connected to this Sandbox order. No forms are automatically sent or signed.</p></section>';
        const hasApprovedSnapshot=(quotes.results||[]).length>0;
        const readiness='<section><h3>Invoice readiness</h3><ul>'+
          '<li>Purchase order registered: Yes</li>'+
          '<li>Structured service selections: '+(workPresent?'Available':'Missing')+'</li>'+
          '<li>Server-verified pricing and deposit snapshot: Not connected</li>'+
          '<li>Signed agreement form: '+(hasVerifiedAgreement?'Verified record exists — approval gate remains disabled':'Not verified')+'</li>'+
          '<li>Approved quote record: '+(hasApprovedSnapshot?'Exists (verification still required)':'Missing')+'</li>'+
          '<li>PayPal Sandbox invoice creation: Disabled</li>'+
          '<li>Signed agreement, copyright transfer, and finalized invoice PDF downloads: Locked until required final signatures, owner approval, and applicable payment verification</li></ul>'+
          '<p>No charge can be approved until pricing and signed agreement verification are integrated.</p></section>';
        const enabled=env.JOURNEY_ENABLE_QUOTE_APPROVALS==="true" && false;
        const existing= (invoices.results||[]).some(i=>i.phase==="upfront"&&i.revision===1);
        const disabled=!enabled||existing;
        const approval='<section><h3>Owner quote approval</h3>'+
          '<p>Review the original customer request and approved agreement before entering any price. '+
          'Pricing, discounts and deposits are NOT automatically recalculated here.</p>'+
          (existing?'<p>This PO already has an upfront invoice. Duplicate approval is blocked.</p>':'')+
          '<form method="post" action="/__private/approve-sandbox-quote">'+
          '<input type="hidden" name="po" value="'+safe(po)+'">'+
          '<label>Invoice phase<select name="phase" required><option value="upfront">Upfront</option><option value="final">Final</option></select></label>'+
          '<label>Revision<input type="number" name="revision" min="1" max="999" value="1" required></label>'+
          '<label>Approved description<input name="description" maxlength="200" required placeholder="Approved project services"></label>'+
          '<label>Approved amount USD<input name="amount" inputmode="decimal" pattern="[0-9]+(\\.[0-9]{2})?" required placeholder="100.00"></label>'+
          '<label>Signed quote/agreement reference<input name="agreementRef" maxlength="100" required placeholder="Approval reference"></label>'+
          '<label><input name="confirmed" type="checkbox" value="yes" required> I verified the customer approval and existing pricing/deposit rules.</label>'+
          '<button type="submit" '+(disabled?'disabled':'')+'>Approve Sandbox quote</button>'+
          (!enabled?'<p>Approval saving is disabled until the pricing and owner-authorization checks pass.</p>':'')+
          '</form></section>';
        result="<h2>PO "+safe(po)+"</h2><p><b>Customer:</b> "+safe(order.client_name)+
          " / "+safe(order.client_email)+"</p><p>"+safe(order.service)+" / "+safe(order.stage)+
          "</p><h3>Requested services</h3>"+requested+
          (qrows||"<p>No approved quotes exist for this PO.</p>")+historical+paypalSummary+formPlan+agreementPanel+noFileTest+uploadPanel+readiness+approval;
      }
    }
  }
  const html='<!doctype html><html lang="en"><head><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width, initial-scale=1">'+
    '<meta name="robots" content="noindex,nofollow"><title>Private Invoice Review</title>'+
    '<style>body{font:17px/1.5 system-ui,sans-serif;max-width:720px;margin:auto;padding:20px;background:#18121b;color:#fff;overflow-wrap:anywhere}'+
    'h1{color:#ff8dca}section{border:1px solid #d8ac61;border-radius:12px;padding:15px;margin:14px 0}'+
    'input,select{font:inherit;padding:11px;max-width:95%;margin:8px 0}input:not([type=checkbox]):not([type=file]),select{width:95%}input[type=file]{display:block;box-sizing:border-box;width:100%;max-width:100%;min-height:56px;padding:12px;background:#fff;color:#17121b;border:2px solid #ff8dca;border-radius:9px;-webkit-appearance:auto;appearance:auto}input[type=file]::file-selector-button{background:#ff8dca;color:#17121b;border:1px solid #a3487b;padding:12px;border-radius:6px;font:inherit}.filehelp{font-size:14px;color:#eee}label{display:block;margin-top:10px}button{font:inherit;padding:12px;background:#ff8dca;border:0;border-radius:8px}button:disabled{opacity:.55}</style>'+
    '</head><body><h1>Scruffy Butt | Private Invoice Review</h1>'+
    '<p>Sandbox only. No invoices are approved, created, paid, or sent on this page.</p>'+
    '<form method="get"><label for="po">Purchase order</label>'+
    '<input id="po" name="po" pattern="SBDD-20[0-9]{2}-[0-9]{7}" required value="'+safe(po)+'" placeholder="SBDD-2026-0000008">'+
    '<button type="submit">Review PO</button></form>'+result+'</body></html>';
  return new Response(html,{headers:{...commonHeaders,
    "Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store, private",
    "Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    "X-Frame-Options":"DENY","Vary":"Cookie"}});
}

async function ownerApproveSandboxQuote(request,env) {
  const url=new URL(request.url);
  if(request.method!=="POST"||url.hostname!=="journey-sandbox.scruffybuttdigitaldesigns.com"||
    env.JOURNEY_ENABLE_PRICING_AGREEMENT_VERIFIED!=="true"||
    env.JOURNEY_ENABLE_QUOTE_APPROVALS!=="true"||
    env.JOURNEY_ENABLE_PRIVATE_TEST!=="true"||!env.JOURNEY_DB)return invalid(404,request,env);
  if(request.headers.get("Origin")!==url.origin ||
    request.headers.get("Sec-Fetch-Site")!=="same-origin" ||
    !(await validOwnerAccessJwt(request,env)))return invalid(403,request,env);
  if(!/^application\/x-www-form-urlencoded(?:;|$)/i.test(request.headers.get("Content-Type")||""))
    return invalid(400,request,env);
  const body=await request.text();
  if(body.length>4096)return invalid(400,request,env);
  const data=new URLSearchParams(body);
  const keys=["po","phase","revision","description","amount","agreementRef","confirmed"];
  if([...data.keys()].some(k=>!keys.includes(k))||keys.some(k=>data.getAll(k).length!==1))
    return invalid(400,request,env);
  const po=data.get("po"),phase=data.get("phase"),rev=Number(data.get("revision"));
  const desc=(data.get("description")||"").trim(),ref=(data.get("agreementRef")||"").trim();
  const money=data.get("amount")||"";
  if(!/^SBDD-20\d{2}-\d{7}$/.test(po||"")||!["upfront","final"].includes(phase)||
    !Number.isInteger(rev)||rev<1||rev>999||desc.length<3||desc.length>200||
    !/^[A-Za-z0-9._:/ -]{3,100}$/.test(ref)||data.get("confirmed")!=="yes"||
    !/^[1-9]\d{0,6}\.\d{2}$/.test(money))return invalid(400,request,env);
  const [whole,fraction]=money.split(".");
  const cents=Number(whole)*100+Number(fraction);
  const db=env.JOURNEY_DB;
  const order=await db.prepare("SELECT id,purchase_order,client_email FROM journey_orders WHERE purchase_order=?")
    .bind(po).first();
  if(!order)return invalid(404,request,env);
  const prior=await db.prepare("SELECT invoice_id FROM journey_payment_invoices WHERE order_id=? AND revision=? AND phase=?")
    .bind(order.id,rev,phase).first();
  if(prior)return invalid(409,request,env);
  const lines=[{name:desc,quantity:1,unitCents:cents}];
  const quoteId="SBDD-APPROVED:"+po+":"+rev+":"+phase+":"+ref;
  try {
    paypalDraftFromApprovedQuote({order,approvedQuote:{quoteId,purchaseOrder:po,
      approvalStatus:"approved",ownerApprovedAt:new Date().toISOString(),
      revision:rev,phase,currency:"USD",expectedCents:cents,lines}});
  }catch{return invalid(400,request,env);}
  const ownerEmail=env.JOURNEY_ALLOWED_OWNER_EMAIL;
  if(!ownerEmail)return invalid(503,request,env);
  const result=await db.prepare(
    "INSERT OR IGNORE INTO journey_approved_invoice_quotes(order_id,revision,phase,quote_id,purchase_order,currency,expected_cents,approved_lines_json,owner_approved_at,owner_approved_by,created_at) VALUES(?,?,?,?,?,'USD',?,?,?,?,?)"
  ).bind(order.id,rev,phase,quoteId,po,cents,JSON.stringify(lines),
    new Date().toISOString(),ownerEmail,new Date().toISOString()).run();
  if(result.meta?.changes!==1)return invalid(409,request,env);
  return Response.redirect(url.origin+"/__private/invoice-review?po="+encodeURIComponent(po),303);
}

const productionRequestHost="request-api.scruffybuttdigitaldesigns.com";
const productionRequestOrigin="https://www.scruffybuttdigitaldesigns.com";
const productionRequestPath="/api/project-journey/intake";
const productionRequestReviewPath="/__private/live-request-review";
const productionRequestReviewHost="journey-request-check.scruffybuttdigitaldesigns.com";

export async function handleProductionRequest(request,env,url=new URL(request.url)){
  const scoped={...env,JOURNEY_ALLOWED_ORIGIN:productionRequestOrigin,JOURNEY_DB:env.JOURNEY_PRODUCTION_REQUEST_DB,
    JOURNEY_ENABLE_INTAKE:"true",JOURNEY_ENABLE_ASANA:"true",JOURNEY_ENABLE_OUTBOUND:"false",
    JOURNEY_ENABLE_AGREEMENT_DRAFTS:"false",TURNSTILE_EXPECTED_HOSTNAME:new URL(productionRequestOrigin).hostname,
    ASANA_PRODUCTION_REQUEST_SECTION_GID:"1221188403998553",JOURNEY_PRODUCTION_REQUEST:"true"};
  if(url.protocol!=="https:"||url.host!==productionRequestHost||url.pathname!==productionRequestPath||url.search)
    return invalid(404,request,scoped);
  if(request.headers.get("Origin")!==productionRequestOrigin)return invalid(403,request,scoped);
  if(request.method==="OPTIONS"){
    if(request.headers.get("Access-Control-Request-Method")!=="POST")return invalid(405,request,scoped);
    return new Response(null,{status:204,headers:{...commonHeaders,Vary:"Origin",
      "Access-Control-Allow-Origin":productionRequestOrigin,"Access-Control-Allow-Methods":"POST",
      "Access-Control-Allow-Headers":"Content-Type"}});
  }
  if(request.method!=="POST")return invalid(405,request,scoped);
  if(!scoped.JOURNEY_DB||!env.TURNSTILE_SECRET||!env.ASANA_PAT||!env.JOURNEY_RATE_LIMIT_SALT||
      env.ASANA_INTAKE_PROJECT_GID!=="1221188616871208")return invalid(503,request,scoped);
  try{return await intake(request,scoped);}catch{return invalid(503,request,scoped);}
}

export async function reviewProductionRequest(request,env,url=new URL(request.url)){
  if(url.protocol!=="https:"||url.host!==productionRequestReviewHost||
     url.pathname!==productionRequestReviewPath||request.method!=="GET")return invalid(404);
  if(!await validOwnerAccessJwt(request,env))return invalid(403);
  const po=url.searchParams.get("po")||"";
  if(!/^SBDD-20[0-9]{2}-[1-9][0-9]{6}$/.test(po))return invalid(400);
  try{
    const order=await env.JOURNEY_PRODUCTION_REQUEST_DB.prepare(
      "SELECT client_name,client_email,description,requested_date,asana_task_gid FROM journey_orders WHERE purchase_order=?"
    ).bind(po).first();
    if(!order)return invalid(404);
    const body="<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"+
      "<title>Private project request</title><main><h1>"+escapeHtml(po)+"</h1><dl>"+
      [["Name",order.client_name],["Email",order.client_email],["Requested date",order.requested_date||"Not supplied"],
       ["Asana delivery",order.asana_task_gid?"Linked":"Pending"]].map(([k,v])=>"<dt>"+k+"</dt><dd>"+escapeHtml(v)+"</dd>").join("")+
      "</dl><h2>Project details</h2><ul>"+order.description.split("\n").map(line=>"<li>"+escapeHtml(line)+"</li>").join("")+"</ul></main></html>";
    return new Response(body,{headers:{...commonHeaders,"Content-Type":"text/html; charset=utf-8"}});
  }catch{return invalid(503);}
}

export default {
  async fetch(request,env) {
    const url=new URL(request.url), origin=request.headers.get("Origin");
    if(url.hostname===productionRequestHost)return handleProductionRequest(request,env,url);
    if(url.hostname===productionRequestReviewHost&&url.pathname===productionRequestReviewPath)return reviewProductionRequest(request,env,url);
    // Provider endpoints bypass browser Origin checks but require authenticated signatures.
    if(url.pathname==="/webhooks/project-journey/paypal")return nativePayPalWebhook(request,env);
    if(url.pathname==="/webhooks/project-journey/resend")return nativeResendWebhook(request,env);
    if(url.pathname==="/__private/resend-smoke")return ownerResendSmoke(request,env);
    if(url.pathname==="/__private/asana-smoke")return ownerAsanaSmoke(request,env);
    if(url.pathname===requestRehearsalPath&&url.searchParams.get("flow")==="pricing-check")return privateCheckoutCheck(request,env,url);
    if(url.pathname===requestRehearsalPath&&url.searchParams.get("flow")==="request-rehearsal")return sandboxWebsiteRequest(request,env,url);
    if(url.pathname==="/__private/create-sandbox-invoice-draft")return ownerCreateSandboxInvoiceDraft(request,env);
    if(url.pathname==="/__private/invoice-review")return ownerInvoiceReviewPage(request,env);
    if(url.pathname==="/__private/agreement-forms")return ownerAgreementFormsIndex(request,env);
    if(url.pathname==="/__private/agreement-form")return ownerAgreementFormPage(request,env);
    if(url.pathname===copyrightClientPath||url.pathname===copyrightOwnerPath)return sandboxCopyrightSigningRoute(request,env,url);
    if(url.pathname==="/__private/upload-agreement-evidence")return ownerUploadAgreementEvidence(request,env);
    if(url.pathname==="/__private/create-fictional-agreement-test")return ownerCreateFictionalAgreementTest(request,env);
    if(url.pathname==="/__private/agreement-download")return ownerAgreementDownload(request,env);
    if(url.pathname==="/__private/agreement-review")return ownerAgreementReview(request,env);
    if(url.pathname==="/__private/approve-sandbox-quote")return ownerApproveSandboxQuote(request,env);
    if (url.pathname==="/__private/paypal-invoice-0003" && request.method==="GET" &&
        url.hostname==="journey-sandbox.scruffybuttdigitaldesigns.com") return paypalPrivateInvoiceLookup(env,request);
    if (url.pathname==="/__private/paypal-sandbox-check" && request.method==="GET" &&
        url.hostname==="journey-sandbox.scruffybuttdigitaldesigns.com") return paypalPrivateHealth(env,request);
    if ((url.pathname==="/__private/asana-check" || url.pathname==="/__private/asana-check-v2") && request.method==="GET" &&
        url.hostname==="journey-sandbox.scruffybuttdigitaldesigns.com") return asanaPrivateHealth(env,request);
    if (!env.JOURNEY_ALLOWED_ORIGIN || !env.JOURNEY_ALLOWED_ORIGIN.startsWith("https://")) return invalid(503,request,env);
    if (request.method==="POST" && origin!==env.JOURNEY_ALLOWED_ORIGIN) return invalid(403,request,env);
    if (origin && origin!==env.JOURNEY_ALLOWED_ORIGIN) return invalid(403,request,env);
    if (url.pathname.startsWith("/api/project-journey/") && request.method==="OPTIONS") {
      if (origin!==env.JOURNEY_ALLOWED_ORIGIN) return invalid(403,request,env);
      return new Response(null,{status:204,headers:{
        ...commonHeaders,"Vary":"Origin","Access-Control-Allow-Origin":origin,
        "Access-Control-Allow-Headers":"Authorization, Content-Type",
        "Access-Control-Allow-Methods":"GET, POST, OPTIONS",
        "Access-Control-Max-Age":"600"
      }});
    }
    try {
      if(url.pathname==="/api/project-journey/intake" && request.method==="POST")return await intake(request,env);
      if(url.pathname==="/api/project-journey/access" && request.method==="POST")return await requestAccess(request,env);
      if(url.pathname==="/api/project-journey/status" && request.method==="GET")return await status(request,env);
    } catch {return invalid(503,request,env);}
    return invalid(404,request,env);
  }
};
