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
button:disabled{opacity:.5;cursor:not-allowed}.tag{color:#e5bd71;font-weight:750}.meta{color:#ead3e0}.notice{background:#42233b;padding:12px;border-radius:9px}.row{display:grid;grid-template-columns:1fr 1fr;gap:14px}.option{display:flex;align-items:flex-start;gap:12px;padding:11px;margin:8px 0;background:#322035;border-radius:8px}.option input{width:auto;min-width:20px;height:20px;margin-top:3px}.subform{padding:18px;border:1px solid #9e7494;border-radius:10px;background:#1b1420;margin-top:16px}.subform h3{font-size:18px;color:#f4d58f;margin:0}.subform p{color:#ead5e4}.subform[hidden]{display:none}small{display:block;color:#e9c9da;margin-top:6px}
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
<div class="card" style="margin:18px 0;background:#1e1421">
<h2>Additional forms · show when selected</h2>
<p class="meta">Choose only what this project needs. Checked options open their matching internal draft automatically. Nothing is sent, signed or charged here.</p>
<label class="option"><input type="checkbox" data-extra-trigger="agreement.requestNda">Request a separate confidentiality agreement (NDA)</label>
<label class="option"><input type="checkbox" data-extra-trigger="agreement.thirdPartyPhoto">A photo requires permission from another person</label>
<label class="option"><input type="checkbox" data-extra-trigger="agreement.commercialUse">Business/commercial use requires a separate written license</label>
<label class="option"><input type="checkbox" data-extra-trigger="agreement.copyrightTransferRequested">Customer requests eventual copyright transfer (Section 4, after final invoice)</label>
<p class="meta" id="extra-status" aria-live="polite">No additional forms selected.</p>
<section class="subform" data-extra-form="nda" hidden>
<h3>Separate Confidentiality Agreement (NDA) · DRAFT</h3>
<p>For owner and customer review; requires its own approved terms and signatures.</p>
<label>Customer name<input readonly data-field-id="client.name"></label>
<label>Customer email<input readonly data-field-id="client.email"></label>
<label>Purchase order<input readonly data-field-id="project.purchaseOrder"></label>
<label>What must stay confidential?<textarea placeholder="Information, concepts, artwork, files and discussions to protect"></textarea></label>
<label>Who may receive the information?<textarea placeholder="Approved people or service providers"></textarea></label>
<label>How long must it stay confidential?<input placeholder="Period to negotiate and approve"></label>
<p class="meta">Draft must also address permitted disclosures, legal exceptions, effective date and signatures before use.</p>
</section>
<section class="subform" data-extra-form="photoRelease" hidden>
<h3>Permission to use another person's photograph · DRAFT</h3>
<label>Customer name<input readonly data-field-id="client.name"></label>
<label>Purchase order<input readonly data-field-id="project.purchaseOrder"></label>
<label>Name of person pictured<input placeholder="Person providing permission"></label>
<label>Pictures and permitted use<textarea placeholder="Identify specific images and how they may be used"></textarea></label>
<label>Authorization status<input readonly value="Separate signed permission not yet received"></label>
<p class="meta">Use a separate authorization from the pictured person or authorized guardian, and confirm any photographer's copyright permission. No personal picture may be uploaded to AI tools without the separately chosen permission.</p>
</section>
<section class="subform" data-extra-form="commercialLicense" hidden>
<h3>Business / commercial use details · DRAFT</h3>
<label>Customer name<input readonly data-field-id="client.name"></label>
<label>Purchase order<input readonly data-field-id="project.purchaseOrder"></label>
<label>Which finished designs?<textarea placeholder="Identify designs and versions"></textarea></label>
<label>Allowed business uses<textarea placeholder="Advertising, merchandise, resale, channels or modifications (if approved)"></textarea></label>
<label>Limits and excluded materials<textarea placeholder="Stock, fonts, templates, term, territory and sharing limits"></textarea></label>
<p class="meta">The owner must approve specific license terms; this is not a copyright transfer.</p>
</section>
<section class="subform" data-extra-form="copyrightTransfer" hidden>
<h3>Copyright transfer · Later-stage checklist only</h3>
<label>Customer name<input readonly data-field-id="client.name"></label>
<label>Purchase order<input readonly data-field-id="project.purchaseOrder"></label>
<p class="notice">Section 4 is NOT created or sent at this stage. After design work and the final invoice, review the exact completed designs, owned rights, exclusions, payment conditions and required signatures before preparing the transfer.</p>
</section>
</div>
<p class="meta">Any missing request values remain blank. This is not a finalized agreement PDF.</p>
<button type="button" disabled>Send agreement (not enabled)</button>
</section></main><script>
"use strict";
const form=document.getElementById("lookup"),status=document.getElementById("status"),draft=document.getElementById("draft");
const ids=["client.name","client.email","project.purchaseOrder","project.service","project.description","project.requestedDate"];
const extraChoices=Array.from(draft.querySelectorAll("[data-extra-trigger]"));
const extraStatus=document.getElementById("extra-status");
const extraRules={"agreement.requestNda":"nda","agreement.thirdPartyPhoto":"photoRelease","agreement.commercialUse":"commercialLicense","agreement.copyrightTransferRequested":"copyrightTransfer"};
let loadedFields=null;
function redrawExtraForms(){
  const selected=extraChoices.filter(c=>c.checked).map(c=>extraRules[c.dataset.extraTrigger]);
  for(const section of draft.querySelectorAll("[data-extra-form]")){
    const active=selected.includes(section.dataset.extraForm);
    section.hidden=!active;
    if(active && loadedFields){
      for(const el of section.querySelectorAll("[data-field-id]")){
        if(typeof loadedFields[el.dataset.fieldId]==="string")el.value=loadedFields[el.dataset.fieldId];
      }
    }
  }
  extraStatus.textContent=selected.length?selected.length+" additional form(s) selected for owner review.":"No additional forms selected.";
}
extraChoices.forEach(choice=>choice.addEventListener("change",redrawExtraForms));
form.addEventListener("submit",async event=>{
 event.preventDefault();draft.hidden=true;loadedFields=null;extraChoices.forEach(c=>c.checked=false);for(const el of draft.querySelectorAll("[data-extra-form] input, [data-extra-form] textarea")){el.value="";}redrawExtraForms();status.textContent="Loading securely…";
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
  loadedFields=payload.fields;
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
