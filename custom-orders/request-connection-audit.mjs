// Private connection audit for signed intake and future direct website requests.
// A Cloudflare edge IP on a Tally webhook identifies the WEBHOOK PROVIDER,
// never the original browser/customer. Do not trust X-Forwarded-For.
// No global queue, IP-based PO allocation or artificial 1-second delay.
const SUBMISSION=/^[A-Za-z0-9_-]{1,100}$/;
const IP4=/^(?:\d{1,3}\.){3}\d{1,3}$/;
const IP6=/^[0-9a-f:]+(?:%[0-9a-z]+)?$/i;
function edgeIp(request){
 const raw=request.headers.get("CF-Connecting-IP")||"";
 if(raw.length>64||(!IP4.test(raw)&&!IP6.test(raw)))return null;
 if(IP4.test(raw)&&raw.split(".").some(o=>Number(o)>255))return null;
 return raw;
}
export function startConnectionAudit(request,{source="tally-live",at=Date.now()}={}){
 if(!Number.isFinite(at)||at<0||!["tally-live","website-direct"].includes(source))
  throw new TypeError("Invalid connection audit context");
 const connectionIp=edgeIp(request);
 return Object.freeze({
  id:crypto.randomUUID(),source,
  // Seconds are used for the 1.0s timing bucket; duration is recorded in ms.
  startedAt:new Date(at).toISOString(),secondBucket:Math.floor(at/1000),
  connectionIp,ipRole:source==="tally-live"?"webhook-provider":"website-visitor",
  startedMs:at
 });
}
export async function recordConnectionAudit(db,audit,{
 sourceId,resultCode,endedAt=Date.now()
}={}){
 if(!db||!audit||!SUBMISSION.test(sourceId||"")||
    typeof resultCode!=="string"||!/^[A-Z0-9_]{2,60}$/.test(resultCode)||
    !Number.isFinite(endedAt)||endedAt<audit.startedMs)
  throw new TypeError("Invalid connection audit entry");
 const durationMs=Math.round(endedAt-audit.startedMs);
 await db.prepare(`INSERT INTO custom_order_request_connections
   (request_id,source,source_id,received_at,second_bucket,duration_ms,
    connection_ip,ip_role,result_code)
   VALUES (?,?,?,?,?,?,?,?,?)`).bind(
   audit.id,audit.source,sourceId,audit.startedAt,
   audit.secondBucket,durationMs,audit.connectionIp,audit.ipRole,resultCode
 ).run();
 return {requestId:audit.id,durationMs};
}
export async function recordConnectionAuditSafely(db,audit,info){
 try{return await recordConnectionAudit(db,audit,info);}
 catch{return null;}
}
