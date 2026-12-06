import catalog from "../catalog.json" with { type: "json" };
import { priceCheckout } from "../pricing.js";
import { reviewReasons, savePendingReview, notifyPricingOwner } from "./pricing-review.mjs";
import { renderAgreementReviewPage } from "./internal-agreement-review-page.mjs";
import { buildStartProjectAsanaTask } from "./asana-start-project-task.mjs";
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
async function turnstile(token,request,env) {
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
    if (!value.success) return false;
    if (env.TURNSTILE_EXPECTED_HOSTNAME && value.hostname!==env.TURNSTILE_EXPECTED_HOSTNAME) return false;
    return true;
  } catch {return false;}
}
async function emailViaResend(env,to,subject,html,idempotencyKey) {
  if (!env.RESEND_API_KEY || !env.RESEND_FROM || env.JOURNEY_ENABLE_OUTBOUND !== "true") throw Error("Email disabled");
  const resp=await fetch("https://api.resend.com/emails",{
    method:"POST",headers:{
      "Authorization":"Bearer "+env.RESEND_API_KEY,
      "Content-Type":"application/json",
      "Idempotency-Key":idempotencyKey
    },
    body:JSON.stringify({from:env.RESEND_FROM,to:[to],subject,html}),
    signal:AbortSignal.timeout(10000)
  });
  if (!resp.ok) throw Error("Email provider failed");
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
async function sendOwnerNotification(env,order) {
  if (!env.JOURNEY_OWNER_EMAIL) throw Error("Owner recipient unavailable");
  const subject="New project request – Start Project – "+order.purchase_order;
  const html="<p>A new customer request was received.</p><p><strong>Purchase order:</strong> "+
    escapeHtml(order.purchase_order)+"<br><strong>Client:</strong>"+escapeHtml(order.client_name)+
    "</p><p>Open your private Asana workspace to review this request and select Start Project.</p>";
  return emailViaResend(env,env.JOURNEY_OWNER_EMAIL,subject,html,
    "journey-owner-"+order.purchase_order);
}
async function createAsanaTask(env,order) {
  if (!env.ASANA_PAT || !env.ASANA_INTAKE_PROJECT_GID) throw Error("Asana disabled");
  const task=buildStartProjectAsanaTask(order,env.ASANA_INTAKE_PROJECT_GID);
  const resp=await fetch("https://app.asana.com/api/1.0/tasks",{
    method:"POST",headers:{"Authorization":"Bearer "+env.ASANA_PAT,"Content-Type":"application/json"},
    body:JSON.stringify({data:task}),signal:AbortSignal.timeout(10000)
  });
  if (!resp.ok) throw Error("Asana task creation failed");
  const body=await resp.json();
  if (!/^\d+$/.test(body.data?.gid||"")) throw Error("Asana returned invalid task");
  return body.data.gid;
}
async function intake(request,env) {
  if (env.JOURNEY_ENABLE_INTAKE!=="true" || !env.JOURNEY_DB) return invalid(503,request,env);
  const data=await readJson(request);
  if (!data) return invalid(400,request,env);
  const name=clean(data.name), email=clean(data.email).toLowerCase();
  const service=clean(data.service), description=clean(data.description), date=clean(data.requestedDate);
  const key=clean(data.submissionKey);
  if (!name||name.length>limits.name||!emailOK(email)||!service||service.length>limits.service||
      !description||description.length>limits.description||
      (date && !/^\d{4}-\d{2}-\d{2}$/.test(date))||
      !/^[a-f0-9-]{36}$/i.test(key)) return invalid(400,request,env);
  if (!(await limitAccess(env.JOURNEY_DB,request,"intake-ip",env,15))) return invalid(429,request,env);
  if (!(await turnstile(data.turnstileToken,request,env))) return invalid(403,request,env);
  // Structured cart requests are priced on the server before any PO is allocated.
  // Preserve the existing free-text inquiry path.
  if (Object.hasOwn(data,"items")) {
    let calculated;
    try { calculated=priceCheckout(catalog,data.items); }
    catch { return invalid(400,request,env); }
    const reasons=reviewReasons(catalog,calculated.selections);
    if (reasons.length) {
      if (!env.PRICING_REVIEW_DB) return invalid(503,request,env);
      const review=await savePendingReview(env.PRICING_REVIEW_DB,{
        submissionKey:"intake:"+key,clientEmail:email,calculated,reasons
      });
      try { await notifyPricingOwner(env,review.reviewId); }
      catch { console.error("Pricing review notification pending"); }
      return response({received:true,reviewRequired:true,reviewId:review.reviewId,status:review.status,message:"Your cart is awaiting pricing review. No payment has been collected."},202,request,env);
    }
  }
  const timestamp=new Date().toISOString();
  const fingerprint=await sha(key+"|"+email);
  const db=env.JOURNEY_DB;
  let order=await db.prepare("SELECT id,purchase_order,client_name,client_email,service FROM journey_orders WHERE submission_key=?").bind(fingerprint).first();
  if (!order) {
    // SQLite id allocator, never delete records or recycle IDs.
    await db.prepare(
      "INSERT OR IGNORE INTO journey_orders (submission_key,client_name,client_email,client_email_normalized,service,description,requested_date,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)"
    ).bind(fingerprint,name,email,email,service,description,date||null,timestamp,timestamp).run();
    const row=await db.prepare(
      "SELECT id,purchase_order,client_name,client_email,service FROM journey_orders WHERE submission_key=?"
    ).bind(fingerprint).first();
    if (!row) return invalid(503,request,env);
    if (!row.purchase_order) {
      const po="SBDD-"+new Date(timestamp).getUTCFullYear()+"-"+String(row.id).padStart(7,"0");
      await db.prepare(
        "UPDATE journey_orders SET purchase_order=? WHERE id=? AND purchase_order IS NULL"
      ).bind(po,row.id).run();
    }
    order=await db.prepare("SELECT id,purchase_order,client_name,client_email,service,asana_task_gid,owner_email_id FROM journey_orders WHERE id=?").bind(row.id).first();
  }
  if (!order.purchase_order) return invalid(503,request,env);
  // IMPORTANT: Provisioning is opt-in sandbox only. No live sending until tests pass.
  // The Asana/email sync is never assumed complete based on this response.
  if (env.JOURNEY_ENABLE_OUTBOUND==="true" && env.ASANA_PAT && !order.asana_task_gid) {
    // Avoid accidental replay after uncertain network result: one external attempt per PO.
    const eventId="asana-init-"+order.purchase_order;
    const lock=await db.prepare("INSERT OR IGNORE INTO journey_events(event_id,order_id,event_type,happened_at) VALUES (?,?,?,?)")
      .bind(eventId,order.id,"asana-create-attempted",timestamp).run();
    if (lock.meta?.changes===1) {
      try {
        const gid=await createAsanaTask(env,order);
        await db.prepare("UPDATE journey_orders SET asana_task_gid=? WHERE id=?").bind(gid,order.id).run();
      } catch { /* Recorded attempt needs owner reconciliation before retry. */ }
    }
  }
  if (env.JOURNEY_ENABLE_OUTBOUND==="true" && env.RESEND_API_KEY && !order.owner_email_id) {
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
  return response({received:true,purchaseOrder:order.purchase_order},202,request,env);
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
  const token=request.headers.get("Cf-Access-Jwt-Assertion")||"";
  if (!env.JOURNEY_ACCESS_AUD||!env.JOURNEY_ACCESS_ISS||!env.JOURNEY_ALLOWED_OWNER_EMAIL||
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
       !(Array.isArray(payload.aud)?payload.aud.includes(env.JOURNEY_ACCESS_AUD):payload.aud===env.JOURNEY_ACCESS_AUD)||
       typeof payload.email!=="string"||!([env.JOURNEY_ALLOWED_OWNER_EMAIL,env.JOURNEY_SECOND_OWNER_EMAIL].filter(Boolean).map(x=>x.toLowerCase()).includes(payload.email.toLowerCase())))return false;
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
// Read-only: only private owner JWT may retrieve customer request fields.
// Approval and document generation are intentionally not implemented by this endpoint.
async function ownerAgreementData(request,env) {
  if(env.JOURNEY_ENABLE_PRIVATE_TEST!=="true" || !env.JOURNEY_DB) return invalid(404,request,env);
  if(!(await validOwnerAccessJwt(request,env))) return invalid(403,request,env);
  const url=new URL(request.url),po=(url.searchParams.get("purchaseOrder")||"").trim().toUpperCase();
  if(!/^SBDD-\d{4}-\d{7,8}$/.test(po))return invalid(400,request,env);
  const order=await env.JOURNEY_DB.prepare(
    "SELECT purchase_order,client_name,client_email,service,description,requested_date FROM journey_orders WHERE purchase_order=?"
  ).bind(po).first();
  if(!order)return invalid(404,request,env);
  return response({purchaseOrder:po,approvalStatus:"requires-owner-approval",fields:{
    "client.name":order.client_name,"client.email":order.client_email,
    "project.purchaseOrder":order.purchase_order,"project.service":order.service,
    "project.description":order.description,"project.requestedDate":order.requested_date||""
  }});
}
export default {
  async fetch(request,env) {
    const url=new URL(request.url), origin=request.headers.get("Origin");
    if (request.method==="GET" && url.hostname==="journey-sandbox.scruffybuttdigitaldesigns.com" &&
        (url.pathname==="/__private/agreement-review" || url.pathname==="/__private/agreement-data")) {
      if(env.JOURNEY_ENABLE_PRIVATE_TEST!=="true")return invalid(404,request,env);
      if(!(await validOwnerAccessJwt(request,env)))return invalid(403,request,env);
      if(url.pathname==="/__private/agreement-review")return renderAgreementReviewPage();
      try {return await ownerAgreementData(request,env);} catch {return invalid(503,request,env);}
    }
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
