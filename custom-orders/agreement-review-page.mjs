// PRIVATE STAGING PAGE. Only render after verified email-session lookup in D1.
// Source documents and pricing MUST be owner-approved server-side data.
// No public route is registered by this module.
const escape = value => String(value ?? "").replace(/[&<>"']/g,
  c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const PO=/^SBDD-\d{4}-[A-Z0-9]{8}$/;
const SHA=/^[a-f0-9]{64}$/;
const CSRF=/^[a-f0-9]{64}$/;
const sections=["Project agreement","Payment and invoices","Ownership and permitted use","Privacy and project materials"];
const money = cents => "$"+(cents/100).toFixed(2);
export function renderPrivateAgreementReview({
  purchaseOrder,revision,approvedTotalCents,includedHours,manifestSha256,
  documentLabels,csrfToken,customerName,ndaRequired=false
}) {
  if (!PO.test(purchaseOrder??"") || !Number.isSafeInteger(revision) || revision<1 ||
      !Number.isSafeInteger(approvedTotalCents) || approvedTotalCents<0 ||
      !Number.isSafeInteger(includedHours) || includedHours<0 ||
      !SHA.test(manifestSha256??"") || !CSRF.test(csrfToken??"") ||
      typeof customerName!=="string" || !customerName.trim() || customerName.length>100 ||
      !Array.isArray(documentLabels) || documentLabels.length<2 || documentLabels.length>7 ||
      documentLabels.some(s=>typeof s!=="string"||s.length>90||!s.trim()) ||
      typeof ndaRequired!=="boolean") throw new TypeError("Invalid private agreement review");
  const docs=documentLabels.map((name,i)=>
    `<li><a href="/signing/document/${i}" target="_blank" rel="noopener">${escape(name)} (PDF)</a></li>`).join("");
  const initials=sections.map((name,i)=>`<fieldset>
    <legend>${escape(name)}</legend>
    <label for="initial-${i}">Your initials</label>
    <input id="initial-${i}" name="initial-${i}" maxlength="8" required
      autocomplete="off" pattern="[A-Za-z .'-]{1,8}"></fieldset>`).join("");
  const yesNo=(key,title,help)=>`<fieldset><legend>${title}</legend>
    <p>${help}</p><label><input type="radio" name="${key}" value="yes" required> Yes</label>
    <label><input type="radio" name="${key}" value="no"> No</label></fieldset>`;
  const html=`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow,noarchive">
<title>Review and sign | Scruffy Butt Digital Designs</title>
<style>
:root{color-scheme:dark;font-family:system-ui,sans-serif}*{box-sizing:border-box}
body{margin:0;background:#120b12;color:#fff1f7}main{max-width:760px;margin:2rem auto;padding:0 1rem 3rem}
section{border:1px solid #bb9753;background:#25141e;border-radius:14px;margin:1rem 0;padding:clamp(1rem,3vw,1.5rem)}
h1,h2{color:#ff81bc}a{color:#f5d47e}p,li{line-height:1.6}
fieldset{border:1px solid #9e758b;border-radius:9px;margin:1rem 0;padding:1rem}
legend{font-weight:700;color:#f3d079}label{display:block;margin:.6rem 0}
input:not([type=radio],[type=checkbox]){width:100%;min-height:44px;border:1px solid #c9a66e;border-radius:7px;padding:.65rem;background:#fff;color:#151015;font-size:1rem}
input[type=radio],input[type=checkbox]{width:20px;height:20px;vertical-align:middle;margin-right:.4rem}
button{background:#f680b9;border:0;border-radius:9px;min-height:48px;width:100%;font-weight:800;font-size:1rem}
:focus-visible{outline:3px solid #f5d47e;outline-offset:2px}
.note{font-size:.92rem;color:#eed6e1}
</style></head><body><main><h1>🐾 Review your customer agreement</h1>
<section><h2>1. Your approved project</h2>
<p><strong>Purchase order:</strong> ${escape(purchaseOrder)}<br>
<strong>Agreement revision:</strong> ${revision}<br>
<strong>Customer:</strong> ${escape(customerName)}<br>
<strong>Approved total:</strong> ${money(approvedTotalCents)}<br>
<strong>Included hours:</strong> ${includedHours}<br>
<strong>Additional authorized labor:</strong> $65 per hour, billed only under the agreed terms</p>
<p class="note">The amounts shown are the approved agreement terms, not confirmation of a payment.</p></section>
<section><h2>2. Read every document</h2><p>Open and review the complete agreements before signing:</p>
<ol>${docs}</ol><p class="note">Section 4 is specific to this project. Delivery is agreed separately for each item.
Any required NDA and copyright transfer document must also be reviewed.</p></section>
<section><h2>3. Initial and choose permissions</h2>
<form action="/signing/complete" method="post" autocomplete="off">
<input type="hidden" name="csrf" value="${escape(csrfToken)}">
<label><input type="checkbox" name="all-documents-reviewed" required>
I opened and reviewed every applicable agreement document listed above</label>
${initials}
${yesNo("gallery","Gallery and credit","May we display your completed work in our gallery with credit? Choosing No keeps the work private.")}
${yesNo("ai","AI tools","These tools are necessary for the requested services. Choosing No means we cannot perform the work as proposed.")}
${yesNo("photos","Personal photos with AI","May we use your supplied personal photographs with AI tools?")}
<fieldset><legend>Copyright transfer</legend>
<label><input type="radio" name="rights" value="review" required> Review the separate copyright transfer</label>
<label><input type="radio" name="rights" value="decline"> Decline copyright transfer</label></fieldset>
${ndaRequired?'<label><input type="checkbox" name="nda-reviewed" required> I reviewed the project-specific NDA</label>':""}
<label><input type="checkbox" name="liability-reviewed" required> I reviewed the agreement liability provisions</label>
<h2>4. Your electronic signature</h2>
<label for="printed-name">Printed legal name</label>
<input id="printed-name" name="printedName" maxlength="100" required>
<label for="signature">Type your name as an electronic signature</label>
<input id="signature" name="signature" maxlength="100" required>
<label><input type="checkbox" name="esign-consent" required>
I agree to use an electronic signature on these reviewed documents.</label>
<p class="note">Your signature will be added to the approved agreement PDF and filed for owner review. No payment is processed here.</p>
<button type="submit">Sign reviewed agreement</button>
</form></section></main></body></html>`;
  return new Response(html,{headers:{
    "Content-Type":"text/html; charset=utf-8",
    "Cache-Control":"private, no-store",
    "X-Content-Type-Options":"nosniff",
    "Referrer-Policy":"no-referrer",
    "X-Frame-Options":"DENY",
    "Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
  }});
}
export function parseAgreementReviewSubmission(form,{customerName,ndaRequired=false}) {
  if (!(form instanceof URLSearchParams) || typeof customerName!=="string") throw new TypeError("Invalid signing submission");
  const exact=(key)=>form.getAll(key).length===1?form.get(key):null;
  const checked=key=>exact(key)==="on";
  const printedName=exact("printedName")?.trim();
  const signature=exact("signature")?.trim();
  if (!printedName || printedName.toLowerCase()!==customerName.trim().toLowerCase() ||
      signature?.toLowerCase()!==printedName.toLowerCase() ||
      !checked("liability-reviewed") || !checked("all-documents-reviewed") || !checked("esign-consent") ||
      ndaRequired && !checked("nda-reviewed") ||
      !["yes","no"].includes(exact("gallery")) ||
      exact("ai")!=="yes" ||
      !["yes","no"].includes(exact("photos")) ||
      !["review","decline"].includes(exact("rights"))) throw new TypeError("Agreement consent or signature incomplete");
  const initials=sections.map((section,i)=>{
    const value=exact("initial-"+i)?.trim();
    if (!value || !/^[A-Za-z .'-]{1,8}$/.test(value)) throw new TypeError("Section initials missing");
    return {section,initials:value};
  });
  return {customer:customerName.trim(),printedName,signature,
    signatureType:"typed",electronicSignatureConsent:true,
    initials,gallery:exact("gallery"),ai:"yes",photos:exact("photos"),
    copyrightDecision:exact("rights")};
}
