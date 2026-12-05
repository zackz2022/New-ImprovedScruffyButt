// INTERNAL STAGING HANDLER. Not mounted on a public Worker route.
// The upstream protected router MUST authenticate a private invite-bound
// HttpOnly session and supply context from trusted server-side state.
// Do not accept inviteId, email, PO, revision or csrfToken from URL/body.
import {verifyEmailChallenge} from "./email-verification.mjs";
import {renderPrivateSigningCodePage} from "./signing-code-page.mjs";

const noStore = {
  "Cache-Control":"private, no-store",
  "Referrer-Policy":"no-referrer",
  "X-Content-Type-Options":"nosniff"
};
const safe = (text,status=400) => new Response(text,{status,headers:noStore});
const validContext = c => c && typeof c === "object" &&
  /^[a-f0-9-]{36}$/i.test(c.inviteId ?? "") &&
  /^SBDD-\d{4}-[A-Z0-9]{8}$/.test(c.purchaseOrder ?? "") &&
  Number.isSafeInteger(c.revision) && c.revision > 0 &&
  /^[a-f0-9]{64}$/.test(c.csrfToken ?? "") &&
  typeof c.maskedEmail === "string" && c.maskedEmail.includes("@");
async function readSmallForm(request) {
  if (!request.headers.get("Content-Type")?.toLowerCase().startsWith("application/x-www-form-urlencoded"))
    return null;
  if (Number(request.headers.get("Content-Length") || "0") > 512) return null;
  const reader=request.body?.getReader();
  if (!reader) return null;
  let size=0, chunks=[];
  try {
    while(true) {
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>512) { await reader.cancel(); return null; }
      chunks.push(value);
    }
  } finally {reader.releaseLock();}
  const bytes=new Uint8Array(size);let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  try{return new URLSearchParams(new TextDecoder("utf-8",{fatal:true}).decode(bytes));}
  catch{return null;}
}
export async function handlePrivateCodeVerification(request, env, context) {
  if (!validContext(context) || !env?.ORDERS || !env.SIGNING_CODE_HMAC_SECRET)
    return safe("Private signing access unavailable.",503);
  const url=new URL(request.url);
  if (url.protocol!=="https:" || url.pathname!=="/signing/verify-code")
    return safe("Not found.",404);
  if (request.method==="GET") {
    return renderPrivateSigningCodePage(context);
  }
  if (request.method!=="POST") return new Response("Method not allowed.",{
    status:405,headers:{...noStore,Allow:"GET, POST"}
  });
  if (request.headers.get("Origin")!==url.origin ||
      request.headers.get("Sec-Fetch-Site")==="cross-site")
    return safe("Request origin rejected.",403);
  const body=await readSmallForm(request);
  if (!body || body.getAll("csrf").length!==1 || body.get("csrf")!==context.csrfToken ||
      body.getAll("code").length!==1 || !/^\d{8}$/.test(body.get("code") ?? ""))
    return safe("Invalid verification request.",422);
  let result;
  try {
    result=await verifyEmailChallenge(env.ORDERS,{
      inviteId:context.inviteId,code:body.get("code"),
      hmacSecret:env.SIGNING_CODE_HMAC_SECRET
    });
  } catch {return safe("Verification temporarily unavailable.",503);}
  if (!result) return renderPrivateSigningCodePage({...context,state:"incorrect"});
  // Protect the signing session from query parameters, analytics and scripts.
  // A trusted customer signing handler must also re-check this session in D1.
  const cookie="__Host-sbdd-signing="+result.sessionToken+
    "; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=900";
  return new Response(null,{status:303,headers:{
    ...noStore,"Set-Cookie":cookie,"Location":"/signing/review"
  }});
}
