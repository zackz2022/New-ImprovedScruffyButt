// INTERNAL STAGING router; deliberately NOT mounted on a public Worker.
// Upstream must establish the invite identity from a trusted, authenticated,
// invite-bound server session. Never construct context from request fields.
// Source PDFs are fetched through a private, owner-controlled callback.
import {checkVerifiedSession} from "./email-verification.mjs";
import {renderPrivateAgreementReview,parseAgreementReviewSubmission} from "./agreement-review-page.mjs";
import {approvedAgreementManifest} from "./agreement-manifest.mjs";
import {finalizeVerifiedCustomerSignature} from "./finalize-signature.mjs";

const UUID=/^[a-f0-9-]{36}$/i, HEX=/^[a-f0-9]{64}$/;
const headers={
  "Cache-Control":"private, no-store","Referrer-Policy":"no-referrer",
  "X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY"
};
const reply=(text,status)=>new Response(text,{status,headers});
function cookieValue(request,name) {
  const matches=(request.headers.get("Cookie")||"").split(";").map(x=>x.trim())
    .filter(x=>x.startsWith(name+"="));
  return matches.length===1 ? matches[0].slice(name.length+1) : "";
}
function validContext(c){
  return c && UUID.test(c.inviteId||"") && HEX.test(c.inviteToken||"") &&
    HEX.test(c.csrfToken||"") && typeof c.customerEmail==="string" &&
    /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.customerEmail) &&
    typeof c.customerName==="string" && c.customerName.trim().length>0 &&
    c.customerName.length<=100;
}
function approveSource(d) {
  return d && Array.isArray(d.documents) && d.documents.length>=2 && d.documents.length<=7 &&
    d.documents.every(x=>x && typeof x.label==="string" && x.label.length<=90 &&
      x.bytes instanceof Uint8Array) &&
    d.source && typeof d.source==="object";
}
async function readForm(request) {
  const type=request.headers.get("Content-Type")?.toLowerCase()||"";
  if (!type.startsWith("application/x-www-form-urlencoded") ||
      Number(request.headers.get("Content-Length")||0)>4096) return null;
  if (!request.body) return null;
  const reader=request.body.getReader();const chunks=[];let size=0;
  try {
    while(true){
      const {done,value}=await reader.read();if(done)break;
      size+=value.byteLength;if(size>4096){await reader.cancel();return null;}
      chunks.push(value);
    }
  } finally {reader.releaseLock();}
  const bytes=new Uint8Array(size);let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  try{return new URLSearchParams(new TextDecoder("utf-8",{fatal:true}).decode(bytes));}
  catch{return null;}
}
export async function handlePrivateAgreementReview(request,env,context,loadOwnerApprovedDocuments){
  if (!env?.ORDERS || !validContext(context) ||
      typeof loadOwnerApprovedDocuments!=="function") return reply("Signing unavailable.",503);
  const url=new URL(request.url);
  if(url.protocol!=="https:")return reply("Not found.",404);
  const documentMatch=/^\/signing\/document\/([0-6])$/.exec(url.pathname);
  const reviewing=url.pathname==="/signing/review";
  const completing=url.pathname==="/signing/complete";
  if(!reviewing&&!completing&&!documentMatch)return reply("Not found.",404);
  if ((completing&&request.method!=="POST") ||
      (!completing&&!["GET","HEAD"].includes(request.method)))return reply("Method not allowed.",405);
  const session=cookieValue(request,"__Host-sbdd-signing");
  if (!HEX.test(session) ||
      !await checkVerifiedSession(env.ORDERS,{inviteId:context.inviteId,sessionToken:session}))
    return reply("Verification required.",403);
  // Private source callback must obtain immutable owner-approved PDFs from
  // protected storage, never from the incoming request.
  let approved;
  try {approved=await loadOwnerApprovedDocuments(context.inviteId);}
  catch {return reply("Approved agreement unavailable.",503);}
  if (!approveSource(approved))return reply("Approved agreement unavailable.",503);
  const source=approved.source;
  let digest;
  try {digest=await approvedAgreementManifest(source);}
  catch {return reply("Invalid approved agreement.",409);}
  if (source.purchaseOrder!==approved.purchaseOrder ||
      source.revision!==approved.revision ||
      approved.documents.length!==2+(source.extras?.length||0))
    return reply("Approved agreement mismatch.",409);
  // The manifest must match the still-active invite stored in D1.
  const invite=await env.ORDERS.prepare(`
    SELECT i.agreement_sha256,i.customer_email,p.purchase_order,i.revision
    FROM custom_order_signature_invites AS i
    JOIN custom_order_purchase_orders AS p ON p.source=i.source AND p.source_id=i.source_id
    WHERE i.invite_id=? AND i.consumed_at IS NULL AND i.revoked_at IS NULL AND i.expires_at>?
  `).bind(context.inviteId,new Date().toISOString()).first();
  if(!invite || invite.agreement_sha256!==digest.hash ||
      invite.purchase_order!==source.purchaseOrder || invite.revision!==source.revision ||
      invite.customer_email.toLowerCase()!==context.customerEmail.toLowerCase())
    return reply("Agreement invitation changed or expired.",409);
  if(documentMatch){
    const index=Number(documentMatch[1]);
    if(index>=approved.documents.length)return reply("Document not found.",404);
    const item=approved.documents[index];
    const original=index===0?source.sections13:index===1?source.section4:source.extras[index-2]?.bytes;
    if (!original || item.bytes.length!==original.length ||
        !item.bytes.every((v,i)=>v===original[i]))return reply("Approved document mismatch.",409);
    return new Response(request.method==="HEAD"?null:item.bytes,{headers:{
      ...headers,"Content-Type":"application/pdf",
      "Content-Disposition":'inline; filename="approved-agreement-'+index+'.pdf"'
    }});
  }
  if(reviewing){
    const response=renderPrivateAgreementReview({
      purchaseOrder:source.purchaseOrder,revision:source.revision,
      approvedTotalCents:source.approvedTotalCents,includedHours:source.includedHours,
      manifestSha256:digest.hash,csrfToken:context.csrfToken,
      customerName:context.customerName,documentLabels:approved.documents.map(x=>x.label),
      ndaRequired:(source.extras||[]).some(x=>x.kind==="nda")
    });
    return request.method==="HEAD" ? new Response(null,{status:200,headers:response.headers}) : response;
  }
  if(request.headers.get("Origin")!==url.origin ||
      request.headers.get("Sec-Fetch-Site")==="cross-site")return reply("Request origin rejected.",403);
  const form=await readForm(request);
  if(!form || form.getAll("csrf").length!==1 ||
      form.get("csrf")!==context.csrfToken)return reply("Invalid signing form.",422);
  let parsed;
  try {parsed=parseAgreementReviewSubmission(form,{
    customerName:context.customerName,
    ndaRequired:(source.extras||[]).some(x=>x.kind==="nda")
  });} catch{return reply("Incomplete agreement choices or signature.",422);}
  try {
    const result=await finalizeVerifiedCustomerSignature({
      db:env.ORDERS,inviteId:context.inviteId,token:context.inviteToken,
      emailSessionToken:session,authenticatedEmail:context.customerEmail,
      payload:{...parsed,purchaseOrder:source.purchaseOrder,revision:source.revision,
        agreementSha256:digest.hash,approvedTotalCents:source.approvedTotalCents,
        includedHours:source.includedHours},
      ownerApprovedDocuments:source
    });
    // No signed PDF or token is returned to public pages.
    return new Response("Agreement filed for owner review. No payment was processed.",{
      status:200,headers:{...headers,
        "Content-Type":"text/plain; charset=utf-8",
        "Set-Cookie":"__Host-sbdd-signing=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0",
        "X-Signing-Status":result.status}
    });
  } catch{return reply("Signing could not be completed. Contact support to review the agreement.",409);}
}
