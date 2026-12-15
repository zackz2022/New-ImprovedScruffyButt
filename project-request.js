import {serviceCatalog} from "./pricing.js";
import {buildNativeIntakeRequest} from "./project-journey/native-request-payload.mjs";
const form=document.querySelector("#native-project-request");
const selectionBox=document.querySelector("#selected-services");
const addOnsBox=document.querySelector("#add-ons");
const status=document.querySelector("#request-status");
const button=document.querySelector("#submit-request");
const config=globalThis.SCRUFFY_PROJECT_INTAKE || null;
const chosen=(()=>{try {const cart=JSON.parse(localStorage.getItem("scruffy-creative-cart-v1")||"{}");
  return Object.entries(cart).filter(([id,qty])=>serviceCatalog.has(id)&&Number.isInteger(qty)&&qty>=1&&qty<=20)
    .map(([id,quantity])=>({id,name:serviceCatalog.get(id).name,quantity}));}catch{return [];}})();
for(const s of chosen){const item=document.createElement("p");item.textContent=s.name+" × "+s.quantity;selectionBox.append(item);}
if(!chosen.length){selectionBox.textContent="No selected services. Return to Creative Cart first.";}
let addonId=0;
document.querySelector("#add-customization").addEventListener("click",()=>{
 if(!chosen.length)return;
 const wrap=document.createElement("div");wrap.className="addon";wrap.dataset.addon=String(++addonId);
 const service=document.createElement("select");service.required=true;service.setAttribute("aria-label","Service receiving the add-on");
 for(const s of chosen)service.add(new Option(s.name,s.id));
 const name=document.createElement("input");name.required=true;name.maxLength=150;name.placeholder="Add-on or customization";
 const qty=document.createElement("input");qty.type="number";qty.min=1;qty.max=100;qty.value="1";qty.required=true;
 const details=document.createElement("textarea");details.maxLength=300;details.placeholder="Details (optional)";
 const remove=document.createElement("button");remove.type="button";remove.textContent="Remove";remove.addEventListener("click",()=>wrap.remove());
 for(const [labelText,field] of [["Requested service",service],["Customization / add-on",name],["Quantity",qty],["Details",details]]){
  const label=document.createElement("label");label.textContent=labelText;label.append(field);wrap.append(label);}
 for(const [el,cls] of [[service,"addon-service"],[name,"addon-name"],[qty,"addon-qty"],[details,"addon-details"]])el.classList.add(cls);
 wrap.append(remove);addOnsBox.append(wrap);
});
const configured=Boolean(config?.enabled===true&&/^https:\/\//.test(config.endpoint||"")&&config?.siteKey&&chosen.length);
if(configured){
 const script=document.createElement("script");script.src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";script.async=true;
 script.onload=()=>{turnstile.render("#turnstile-widget",{sitekey:config.siteKey,callback:()=>{button.disabled=false;status.textContent="Ready to submit."}, "expired-callback":()=>{button.disabled=true}});};
 document.head.append(script);
}else status.textContent="Preview only — Cloudflare intake and anti-bot verification have not been enabled.";
form.addEventListener("submit",async event=>{
 event.preventDefault();if(!configured||!form.reportValidity()||button.disabled)return;
 const addOns=[...addOnsBox.querySelectorAll(".addon")].map(row=>({
   serviceId:row.querySelector(".addon-service").value,
   name:row.querySelector(".addon-name").value.trim(),
   quantity:Number(row.querySelector(".addon-qty").value),
   details:row.querySelector(".addon-details").value.trim()
 }));
 const token=globalThis.turnstile?.getResponse?.();
 if(!token){status.textContent="Complete the verification challenge.";return;}
 let submissionKey=sessionStorage.getItem("scruffy-native-request-key");
 if(!submissionKey){submissionKey=crypto.randomUUID();sessionStorage.setItem("scruffy-native-request-key",submissionKey);}
 let payload;
 try{payload=buildNativeIntakeRequest({name:form.elements.name.value,email:form.elements.email.value,requestedDate:form.elements.requestedDate.value,
   submissionKey,turnstileToken:token,services:chosen,addOns,notes:form.elements.notes.value});}
 catch(err){status.textContent=err.message;return;}
 button.disabled=true;status.textContent="Submitting request...";
 try{const response=await fetch(config.endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
   if(!response.ok)throw Error("Request not accepted. Check the configured intake and verification.");
   const result=await response.json();if(!/^SBDD-/.test(result.purchaseOrder||""))throw Error("Missing order reference.");
   sessionStorage.removeItem("scruffy-native-request-key");
   status.textContent="Request received. Your purchase order is "+result.purchaseOrder+".";
 }catch(err){status.textContent=err.message;button.disabled=false;}
});
