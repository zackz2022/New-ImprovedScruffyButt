const $ = id => document.getElementById(id);
const form = $("sign-form");
const usd = new Intl.NumberFormat("en-US", {style:"currency",currency:"USD"});
const terms = [
 ["Project agreement","Services, included hours, additional billable work and individually agreed delivery terms."],
 ["Payment and invoices","Approved price, verified PayPal credits, payment status and remaining balance."],
 ["Ownership and permitted use","Copyright and licensing, including the separate transfer decision."],
 ["Privacy and project materials","Customer information, gallery approval, personal photos and AI permissions."]
];
const initials = $("initial-sections");
for (const [i,[heading,description]] of terms.entries()) {
 const fieldset=document.createElement("fieldset"), legend=document.createElement("legend"), paragraph=document.createElement("p"), label=document.createElement("label"), input=document.createElement("input");
 legend.textContent=heading;paragraph.textContent=description;label.textContent="Initial this section: ";input.id="initial-"+i;input.required=true;input.maxLength=8;input.autocomplete="off";label.append(input);fieldset.append(legend,paragraph,label);initials.append(fieldset);
}
const canvas=$("signature-canvas"), ctx=canvas.getContext("2d");
let drawn=false, drawing=false, finalized=false;
function resetDrawing() {
 const ratio=Math.min(devicePixelRatio||1,3);
 canvas.width=Math.round(canvas.getBoundingClientRect().width*ratio);
 canvas.height=Math.round(160*ratio);
 ctx.setTransform(ratio,0,0,ratio,0,0);
 ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width/ratio,160);
 ctx.strokeStyle="#171017";ctx.lineWidth=2.4;ctx.lineCap="round";ctx.lineJoin="round";
 drawn=false;
}
resetDrawing();
$("clear-signature").addEventListener("click",resetDrawing);
function coords(event){const r=canvas.getBoundingClientRect();return {x:(event.clientX-r.left)*canvas.width/r.width/(Math.min(devicePixelRatio||1,3)),y:(event.clientY-r.top)*canvas.height/r.height/(Math.min(devicePixelRatio||1,3))};}
canvas.addEventListener("pointerdown",event=>{canvas.setPointerCapture(event.pointerId);drawing=true;drawn=true;const p=coords(event);ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineTo(p.x+.1,p.y+.1);ctx.stroke();});
canvas.addEventListener("pointermove",event=>{if(!drawing)return;const p=coords(event);ctx.lineTo(p.x,p.y);ctx.stroke();});
for(const type of ["pointerup","pointercancel","lostpointercapture"])canvas.addEventListener(type,()=>{drawing=false;});
function signatureMode(){const typed=form.elements["sig-style"].value==="typed";$("typed-box").hidden=!typed;$("drawn-box").hidden=typed;}
for(const input of form.elements["sig-style"])input.addEventListener("change",signatureMode);
$("typed-signature").addEventListener("input",()=>{$("typed-display").textContent=$("typed-signature").value;});
function updateServices(){
 const selected=[...form.querySelectorAll('[name="service"]:checked')].map(el=>el.value);
 $("nda-section").hidden=!selected.includes("confidential");
 $("nda-ack").required=selected.includes("confidential");
 const needed=["Customer Agreement Sections 1–3","Project-specific Section 4","Liability provisions"];
 if(selected.includes("confidential"))needed.push("NDA — separate approved document");
 needed.push("Copyright transfer agreement — presented unless declined");
 $("forms-needed").textContent="Applicable documents: "+needed.join("; ")+".";
}
for(const checkbox of form.querySelectorAll('[name="service"]'))checkbox.addEventListener("change",updateServices);
updateServices();
function updateInvoice(){
 const total=Math.round(Number($("approved-total").value)*100),credit=Math.round(Number($("paid-credit").value)*100);
 if(!Number.isSafeInteger(total)||!Number.isSafeInteger(credit)||total<0||credit<0){$("invoice-total").textContent="Enter valid non-negative amounts.";return;}
 $("invoice-total").textContent="Estimated approved amount: "+usd.format(total/100)+" · Demonstration credit: "+usd.format(credit/100)+" · Remaining: "+usd.format(Math.max(total-credit,0)/100)+(credit>total?" · Overpayment requires review":"");
}
for(const id of ["approved-total","paid-credit"])$(id).addEventListener("input",updateInvoice);
updateInvoice();
form.addEventListener("input",()=>{if(finalized){finalized=false;$("result-panel").hidden=true;$("print-preview").disabled=true;}});
form.addEventListener("change",()=>{if(finalized){finalized=false;$("result-panel").hidden=true;$("print-preview").disabled=true;}});
form.addEventListener("submit",event=>{
 event.preventDefault();
 if(!form.reportValidity())return;
 const services=[...form.querySelectorAll('[name="service"]:checked')].map(el=>el.value);
 if(!services.length){$("status-message").textContent="Choose at least one requested service.";return;}
 if(form.elements["ai"].value==="no"){$("status-message").textContent="AI use is not authorized. This project cannot proceed as proposed; review the request before signing.";return;}
 const name=$("printed-name").value.trim();
 const customer=$("customer-name").value.trim();
 if(!name||!customer||name.toLocaleLowerCase()!==customer.toLocaleLowerCase()){$("status-message").textContent="Printed legal name must match the customer name.";return;}
 const typed=form.elements["sig-style"].value==="typed";
 if((typed&&$("typed-signature").value.trim().toLocaleLowerCase()!==name.toLocaleLowerCase())||(!typed&&!drawn)){$("status-message").textContent="Complete the selected electronic signature.";return;}
 const total=Math.round(Number($("approved-total").value)*100),credit=Math.round(Number($("paid-credit").value)*100);
 if(!Number.isSafeInteger(total)||!Number.isSafeInteger(credit)||total<0||credit<0||credit>total){$("status-message").textContent="Correct the invoice amounts before proceeding.";return;}
 const record={
  environment:"DEMONSTRATION ONLY — no signed contract or verified PayPal payment",
  purchaseOrder:$("po").value,revision:Number($("revision").value),
  customer,customerEmail:$("customer-email").value,
  services,requiredDocuments:["Approved Sections 1–3","Private Section 4","Liability provisions",...(services.includes("confidential")?["NDA"]:[]),...(form.elements["rights"].value==="review"?["Copyright transfer for review"]:[])],
  initials:terms.map(([title],i)=>({section:title,initials:$("initial-"+i).value.trim()})),
  gallery:form.elements["gallery"].value,ai:form.elements["ai"].value,
  photos:form.elements["photos"].value,copyrightDecision:form.elements["rights"].value,
  approvedTotalCents:total,demonstrationCreditCents:credit,balanceCents:total-credit,
  includedHours:Number($("included-hours").value),additionalHourlyRate:65,
  printedName:name,signatureType:typed?"typed-cursive":"drawn",signaturePreview:typed?$("typed-signature").value.trim():"Drawn on this device",
  electronicSignatureConsent:$("esign-consent").checked,
  previewedAt:new Date().toISOString()
 };
 $("preview-result").textContent=JSON.stringify(record,null,2);
 $("result-panel").hidden=false;$("print-preview").disabled=false;finalized=true;
 $("status-message").textContent="Demonstration reviewed. Nothing was filed or sent.";
 $("result-panel").scrollIntoView({behavior:"smooth",block:"start"});
});
$("print-preview").addEventListener("click",()=>{if(finalized)window.print();});
