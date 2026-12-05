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
async function paypalAuth(env){
  if(env.JOURNEY_PAYPAL_ENVIRONMENT!=="sandbox"||!env.JOURNEY_PAYPAL_CLIENT_ID||
    !env.JOURNEY_PAYPAL_CLIENT_SECRET||!env.JOURNEY_PAYPAL_WEBHOOK_ID)throw Error("PayPal not configured");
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
const nativeCents=(v)=>{
  if(v?.currency_code!=="USD"||typeof v.value!=="string"||
     !/^(0|[1-9][0-9]{0,8})(\.[0-9]{1,2})?$/.test(v.value))return null;
  const [a,b=""]=v.value.split(".");
  return Number(a)*100+Number(b.padEnd(2,"0"));
};
function nativePaidProof(invoice,pending){
  if(invoice?.id!==pending.invoice_id||invoice?.detail?.reference!==pending.purchase_order||
     invoice?.status!=="PAID"||nativeCents(invoice.amount)!==pending.expected_cents||
     (invoice.due_amount!==undefined&&nativeCents(invoice.due_amount)!==0)||
     nativeCents(invoice.payments?.paid_amount)!==pending.expected_cents||
     (invoice.refunds?.refund_amount&&nativeCents(invoice.refunds.refund_amount)!==0))return null;
  const transactions=invoice.payments?.transactions;
  if(!Array.isArray(transactions)||!transactions.length)return null;
  let sum=0;const refs=[];
  for(const t of transactions){
    const cents=nativeCents(t?.amount);
    if(t?.type!=="PAYPAL"||!/^[A-Z0-9]{1,22}$/.test(t.payment_id||"")||!cents)return null;
    sum+=cents;refs.push(t.payment_id);
  }
  return sum===pending.expected_cents&&refs.length===new Set(refs).size?refs:null;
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
    if(event.event_type!=="INVOICING.INVOICE.PAID")return providerResponse(200);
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
    if(pending.settled_at)return providerResponse(200);
    const r=await fetch("https://api-m.sandbox.paypal.com/v2/invoicing/invoices/"+id,{
      headers:{"Authorization":"Bearer "+token},redirect:"error",signal:AbortSignal.timeout(8000)
    });
    if(!r.ok)return providerResponse(503);
    const refs=nativePaidProof(await r.json(),pending);
    if(!refs)return providerResponse(200);
    // This conditional update is idempotent if PayPal retries the same event.
    await env.JOURNEY_DB.prepare(
      "UPDATE journey_payment_invoices SET settled_at=?,transaction_refs=? WHERE invoice_id=? AND settled_at IS NULL"
    ).bind(new Date().toISOString(),JSON.stringify(refs),id).run();
    await env.JOURNEY_DB.prepare(
      "INSERT OR IGNORE INTO journey_provider_events(provider,event_id,received_at,event_type,order_id,outcome) "+
      "VALUES('paypal',?,?,?,?, 'verified')"
    ).bind(event.id,new Date().toISOString(),event.event_type,pending.order_id).run();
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
async function nativeResendWebhook(request,env){
  if(request.method!=="POST")return providerResponse(405);
  if(env.JOURNEY_ENABLE_WEBHOOKS!=="true"||!env.JOURNEY_DB||
     !env.JOURNEY_RESEND_WEBHOOK_SECRET)return providerResponse(503);
  const data=await providerJson(request,262144);
  if(!data)return providerResponse(400);
  try{
    if(!await nativeResendSignature(request,data.bytes,env.JOURNEY_RESEND_WEBHOOK_SECRET))return providerResponse(401);
    const type=data.obj.type||"",id=request.headers.get("svix-id")||"";
    if(!["email.delivered","email.bounced","email.failed","email.received"].includes(type))return providerResponse(200);
    // Do not store email bodies or identify an order solely from untrusted event metadata.
    await env.JOURNEY_DB.prepare(
      "INSERT OR IGNORE INTO journey_provider_events(provider,event_id,received_at,event_type,outcome) "+
      "VALUES('resend',?,?,?,'review')"
    ).bind(id,new Date().toISOString(),type).run();
    return providerResponse(200);
  }catch{return providerResponse(503);}
}
