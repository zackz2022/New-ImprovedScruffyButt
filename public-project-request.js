import {serviceCatalog} from "./pricing.js";
import {buildNativeIntakeRequest} from "./native-request-payload.mjs";

const endpoint="https://request-api.scruffybuttdigitaldesigns.com/api/project-journey/intake";
const siteKey="0x4AAAAAAGgwpr8UR5OhpwXB";
const packageNames=new Set(["Specialized Project Consultation","Individual Design Services",
  "Business Brand Launch","Creator & Merch Launch","Celebrations & Personalized Gifts",
  "Digital Product Launch","Personalized Apparel & Accessories","Memorial & Keepsake"]);
const form=document.querySelector("#native-project-request");
const status=document.querySelector("#request-status");
const button=document.querySelector("#submit-request");
const query=new URLSearchParams(location.search);
const packageName=query.get("package");
let services=[];
let cartTransfer=null;
if(query.get("from")==="cart"){
  try {
    const key="scruffy-request-cart-handoff-v1";
    try {
      const saved=JSON.parse(sessionStorage.getItem(key)||"null");
      if(Number.isFinite(saved?.at)&&Date.now()>=saved.at&&Date.now()-saved.at<30*60*1000)cartTransfer=saved;
    } catch { /* Still try the saved cart. */ }
    const cart=cartTransfer?.cart||JSON.parse(localStorage.getItem("scruffy-creative-cart-v1")||"{}");
    services=Object.entries(cart).filter(([id,n])=>serviceCatalog.has(id)&&Number.isInteger(n)&&n>=1&&n<=20)
      .map(([id,quantity])=>({id,name:serviceCatalog.get(id).name,quantity}));
  } catch { /* No stored cart; use general request. */ }
}
if(!services.length){
  services=[{id:packageNames.has(packageName)?"selected-package":"design-request",
    name:packageNames.has(packageName)?packageName:"Custom Design Request",quantity:1}];
}
if(cartTransfer&&services.some(item=>item.id!=="design-request")){
  const type=cartTransfer.projectType;
  if(type==="corporate"||type==="individual")form.elements.projectType.value=type;
  const pages=cartTransfer.pages;
  if(Number.isSafeInteger(pages)&&pages>=1&&pages<=999)form.elements.websitePages.value=String(pages);
  if(typeof cartTransfer.notes==="string")form.elements.notes.value=cartTransfer.notes.slice(0,1400);
}
for(const item of services){
  const p=document.createElement("p");
  p.textContent=item.name+" × "+item.quantity;
  document.querySelector("#selected-services").append(p);
}
const addOnsBox=document.querySelector("#add-ons");
document.querySelector("#add-customization").addEventListener("click",()=>{
  const wrap=document.createElement("div");wrap.className="addon";
  const service=document.createElement("select");
  for(const item of services)service.add(new Option(item.name,item.id));
  const name=document.createElement("input");name.required=true;name.maxLength=150;
  const quantity=document.createElement("input");
  quantity.type="number";quantity.min=1;quantity.max=100;quantity.value="1";quantity.required=true;
  const details=document.createElement("textarea");details.maxLength=300;
  const remove=document.createElement("button");remove.type="button";remove.textContent="Remove add-on";
  remove.addEventListener("click",()=>wrap.remove());
  for(const [caption,field,cls] of [["Service",service,"addon-service"],["Add-on",name,"addon-name"],
      ["Quantity",quantity,"addon-qty"],["Details (optional)",details,"addon-details"]]){
    const label=document.createElement("label");label.textContent=caption;
    field.className=cls;label.append(field);wrap.append(label);
  }
  wrap.append(remove);addOnsBox.append(wrap);name.focus();
});

let token="", inFlight=false, finished=false, widget, submissionKey="";
const storageKey="scruffy-public-request-key";
function updateButton(){button.disabled=!token||inFlight||finished;}
function reset(){token="";updateButton();if(widget!==undefined)globalThis.turnstile.reset(widget);}
const script=document.createElement("script");
script.src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
script.async=true;
const verificationError=()=>{
  token="";updateButton();
  if(!inFlight&&!finished)status.textContent="Verification couldn’t load. Refresh or email the studio.";
};
script.onerror=verificationError;
script.onload=()=>{
  try{
    widget=globalThis.turnstile.render("#turnstile-widget",{sitekey:siteKey,action:"project_request",
      callback:value=>{token=value;updateButton();if(!finished&&!inFlight&&status.textContent.startsWith("Loading"))status.textContent="Ready to submit.";},
      "expired-callback":()=>{token="";updateButton();},"error-callback":verificationError});
  } catch {verificationError();}
};
document.head.append(script);
form.addEventListener("submit",async event=>{
  event.preventDefault();
  if(!token||inFlight||finished||!form.reportValidity())return;
  let payload;
  try{
    if(!submissionKey){
      try{submissionKey=sessionStorage.getItem(storageKey)||"";}catch{}
      submissionKey ||= crypto.randomUUID();
      try{sessionStorage.setItem(storageKey,submissionKey);}catch{}
    }
    const addOns=[...addOnsBox.querySelectorAll(".addon")].map(row=>({
      serviceId:row.querySelector(".addon-service").value,name:row.querySelector(".addon-name").value.trim(),
      quantity:Number(row.querySelector(".addon-qty").value),details:row.querySelector(".addon-details").value.trim()
    }));
    const projectType=form.elements.projectType.value==="corporate"?"Corporate":"Individual / non-corporate";
    const pages=form.elements.websitePages.value;
    const scope=["Project type: "+projectType,...(pages?["Website pages: "+pages]:[])].join("\n");
    const notes=form.elements.notes.value.trim();
    if(services[0].id==="design-request"&&!notes){
      status.textContent="Add a short description of the work you’d like.";
      form.elements.notes.focus();return;
    }
    payload=buildNativeIntakeRequest({name:form.elements.name.value,email:form.elements.email.value,
      requestedDate:form.elements.requestedDate.value,submissionKey,turnstileToken:token,services,addOns,
      notes:[scope,notes].filter(Boolean).join("\n")});
  }catch(err){status.textContent=err.message;return;}
  inFlight=true;updateButton();status.textContent="Submitting request…";
  try{
    const response=await fetch(endpoint,{method:"POST",credentials:"omit",redirect:"error",
      headers:{"Content-Type":"application/json"},body:JSON.stringify(payload),signal:AbortSignal.timeout(20000)});
    const result=await response.json();
    if(response.status===202&&result.received===true&&/^SBDD-20\d{2}-[1-9]\d{6}$/.test(result.purchaseOrder||"")){
      finished=true;
      try{sessionStorage.removeItem(storageKey);sessionStorage.removeItem("scruffy-request-cart-handoff-v1");}catch{}
      status.textContent="Request received. Your reference is "+result.purchaseOrder+". No payment was taken.";
    }else if(response.status===503&&/^SBDD-20\d{2}-[1-9]\d{6}$/.test(result.purchaseOrder||"")){
      status.textContent="Your request was saved as "+result.purchaseOrder+", but delivery isn’t confirmed. Try again without changing the details.";
    }else if(response.status===429){
      status.textContent="Please wait a little before retrying the same request.";
    }else{
      status.textContent="We couldn’t confirm your request. Try again without changing the details, or email the studio.";
    }
  }catch{
    status.textContent="We couldn’t confirm your request. Try again without changing the details.";
  }finally{
    inFlight=false;if(!finished)reset();else updateButton();
  }
});
