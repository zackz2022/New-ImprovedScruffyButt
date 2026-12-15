// Shared server-only review primitives. No payment or PO creation here.
export function reviewReasons(catalog, selections) {
  const services = new Map(catalog.services.map(s => [s.id,s]));
  let packages=0, websites=0, designs=0, kits=0;
  const reasons=new Set();
  for (const line of selections) {
    const s=services.get(line.item_id);
    if (!s) { reasons.add("unknown-service"); continue; }
    if (s.requiresReview) reasons.add("custom-quote");
    if (s.isPackage) packages+=line.quantity;
    else if (["single","standard","complex","website","corporate"].includes(s.type)||s.isEcommerce) websites+=line.quantity;
    else if (s.type==="branding"||s.isBrandingKit) kits+=line.quantity;
    else if (s.type==="design") designs+=line.quantity;
  }
  if (packages>=2) reasons.add("package-discount-review");
  if (websites>1) reasons.add("multi-site-review");
  if (websites&&(designs||kits||packages)) reasons.add("combined-scope-review");
  if (designs>=2) reasons.add("customization-classification-review");
  return [...reasons].sort();
}
export async function savePendingReview(db,{submissionKey,clientEmail,calculated,reasons}) {
  if (!db || typeof submissionKey!=="string" || !submissionKey || typeof clientEmail!=="string" || !clientEmail || !reasons.length) throw new Error("Review unavailable");
  const cart=JSON.stringify(calculated.selections);
  const quote=JSON.stringify({summary:calculated.summary,reasons});
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(cart+"\n"+quote));
  const digest=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
  const now=new Date(), id=crypto.randomUUID();
  await db.prepare("INSERT OR IGNORE INTO pricing_reviews (review_id,submission_key,cart_digest,cart_json,quote_json,client_email,created_at,updated_at,expires_at) VALUES (?,?,?,?,?,?,?,?,?)").bind(id,submissionKey,digest,cart,quote,clientEmail,now.toISOString(),now.toISOString(),new Date(now.getTime()+45*86400000).toISOString()).run();
  const row=await db.prepare("SELECT review_id,cart_digest,client_email,status,expires_at FROM pricing_reviews WHERE submission_key=?").bind(submissionKey).first();
  if (!row || row.cart_digest!==digest || row.client_email!==clientEmail || row.expires_at<=now.toISOString()) throw new Error("New review required");
  return {reviewId:row.review_id,status:row.status};
}

export async function notifyPricingOwner(env, reviewId) {
  if (env.PRICING_REVIEW_ENABLE_OUTBOUND !== "true") return false;
  if (!env.PRICING_REVIEW_DB || !env.RESEND_API_KEY || !env.RESEND_FROM || !env.JOURNEY_OWNER_EMAIL || !env.PRICING_REVIEW_ADMIN_URL) throw new Error("Review notification not configured");
  const db=env.PRICING_REVIEW_DB;
  const row=await db.prepare("SELECT review_id,status,notification_id FROM pricing_reviews WHERE review_id=?").bind(reviewId).first();
  if (!row || row.status!=="pending" || row.notification_id) return false;
  const url=new URL(env.PRICING_REVIEW_ADMIN_URL);
  if(url.protocol!=="https:") throw new Error("Secure admin URL required");
  url.searchParams.set("reviewId",reviewId);
  const response=await fetch("https://api.resend.com/emails",{
    method:"POST",headers:{"Authorization":"Bearer "+env.RESEND_API_KEY,"Content-Type":"application/json","Idempotency-Key":"pricing-review-"+reviewId},
    body:JSON.stringify({from:env.RESEND_FROM,to:[env.JOURNEY_OWNER_EMAIL],subject:"Scruffy Butt: pricing approval required",text:"A cart is awaiting your review. No payment has been collected. Review reference: "+reviewId+"\nOpen the authenticated owner portal: "+url.href})
  });
  if(!response.ok) throw new Error("Review notification failed");
  const result=await response.json();
  if(typeof result.id!=="string"||!result.id) throw new Error("Missing notification ID");
  await db.prepare("UPDATE pricing_reviews SET notification_id=?,updated_at=? WHERE review_id=? AND notification_id IS NULL").bind(result.id,new Date().toISOString(),reviewId).run();
  return true;
}
