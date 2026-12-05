// Owner-only, read-only agreement review screen for the isolated Project Journey sandbox.
// This page never sends agreements or modifies orders.
export function renderAgreementReviewPage() {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>Agreement Review | Scruffy Butt</title>
<style>
:root{color-scheme:dark}*{box-sizing:border-box}body{margin:0;font:16px/1.5 system-ui,sans-serif;color:#fff3f9;background:radial-gradient(ellipse at top,#4f1939,#140e1a 65%)}main{max-width:800px;margin:auto;padding:22px 16px 60px}
h1{font-size:clamp(25px,5vw,38px);margin:8px 0}h2{font-size:20px;margin:0 0 12px}.card{padding:22px;background:#251724;border:1px solid #ad819e;border-radius:15px;margin-top:20px}
label{display:block;font-weight:650;margin:14px 0 5px}input,textarea{font:inherit;border:1px solid #b48baa;color:#fff;background:#160d1a;border-radius:9px;padding:12px;width:100%}
textarea{min-height:126px;resize:vertical}input[readonly],textarea[readonly]{background:#302331}button{border:0;border-radius:9px;padding:12px 19px;font:inherit;font-weight:750;background:linear-gradient(100deg,#ff7bbc,#e4bc68);color:#2c1320;cursor:pointer}
button:disabled{opacity:.5;cursor:not-allowed}.tag{color:#e5bd71;font-weight:750}.meta{color:#ead3e0}.notice{background:#42233b;padding:12px;border-radius:9px}.row{display:grid;grid-template-columns:1fr 1fr;gap:14px}
@media(max-width:550px){.row{grid-template-columns:1fr}}:focus-visible{outline:3px solid #e7c477;outline-offset:2px}
</style></head><body><main><div class="tag">SCRUFFY BUTT DIGITAL DESIGNS · OWNER WORKSPACE</div><h1>Customer Agreement Review</h1>
<p class="meta">Private preview. Original customer information is fetched securely using the purchase order. No agreements are sent or signed here.</p>
<div class="card"><h2>Find a project</h2><form id="lookup"><label for="po">Purchase order</label><input id="po" placeholder="SBDD-2026-0000001" maxlength="32" autocomplete="off" required pattern="SBDD-[0-9]{4}-[0-9]{7,8}"><button type="submit">Load request</button></form><p id="status" role="status" aria-live="polite">Enter a purchase order to review.</p></div>
<section class="card" id="draft" hidden><h2>Sections 1–3 · Agreement draft information</h2><p class="notice">Request review only. Start Project approval, approved terms and legal signatures must be verified separately before sending an agreement.</p>
<div class="row"><div><label for="name">Client name</label><input id="name" readonly data-field-id="client.name"></div>
<div><label for="email">Client email</label><input id="email" readonly data-field-id="client.email"></div></div>
<label for="order">Purchase order</label><input id="order" readonly data-field-id="project.purchaseOrder">
<label for="service">Service selected</label><input id="service" readonly data-field-id="project.service">
<label for="description">Original project request</label><textarea id="description" readonly data-field-id="project.description"></textarea>
<label for="date">Requested finish date</label><input id="date" readonly data-field-id="project.requestedDate">
<p class="meta">Any missing request values remain blank. This is not a finalized agreement PDF.</p>
<button type="button" disabled>Send agreement (not enabled)</button>
</section></main><script>
"use strict";
const form=document.getElementById("lookup"),status=document.getElementById("status"),draft=document.getElementById("draft");
const ids=["client.name","client.email","project.purchaseOrder","project.service","project.description","project.requestedDate"];
form.addEventListener("submit",async event=>{
 event.preventDefault();draft.hidden=true;status.textContent="Loading securely…";
 const po=document.getElementById("po").value.trim().toUpperCase();
 if(!/^SBDD-\\d{4}-\\d{7,8}$/.test(po)){status.textContent="Enter a valid purchase order.";return;}
 try{
  const res=await fetch("/__private/agreement-data?purchaseOrder="+encodeURIComponent(po),{credentials:"same-origin",cache:"no-store"});
  if(!res.ok)throw Error("lookup");
  const payload=await res.json();
  if(payload.purchaseOrder!==po||!payload.fields)throw Error("record");
  for(const id of ids){
   const input=Array.from(draft.querySelectorAll("[data-field-id]")).find(el=>el.dataset.fieldId===id);
   if(input)input.value=typeof payload.fields[id]==="string"?payload.fields[id]:"";
  }
  draft.hidden=false;status.textContent="Original request loaded for owner review. No documents sent.";
 }catch{status.textContent="Request unavailable or access not authorized. No changes were made.";}
});
</script></body></html>`;
  return new Response(html,{headers:{
    "Content-Type":"text/html; charset=utf-8","Cache-Control":"private, no-store",
    "X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer",
    "X-Robots-Tag":"noindex, nofollow","Content-Security-Policy":"default-src 'none'; connect-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'"
  }});
}
