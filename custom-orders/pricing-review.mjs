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
