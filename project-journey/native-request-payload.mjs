// Shared, browser-safe formatter for the existing Cloudflare native intake contract.
// This does not calculate prices, assign purchase orders, or claim payment.
const clip=(v,n)=>String(v??"").trim().slice(0,n);
export function formatRequestedWork(services, addOns=[], notes="") {
  if(!Array.isArray(services)||services.length<1||services.length>30)throw new Error("Select a service");
  const ids=new Set(); const lines=[];
  for(const service of services){
    const id=clip(service.id,80),name=clip(service.name,140),qty=Number(service.quantity);
    if(!id||!name||!Number.isInteger(qty)||qty<1||qty>20||ids.has(id))throw new Error("Invalid selected service");
    ids.add(id);lines.push("Service: "+name+" | quantity: "+qty);
    for(const addon of addOns.filter(a=>a.serviceId===id)){
      const title=clip(addon.name,150),amount=Number(addon.quantity);
      if(!title||!Number.isInteger(amount)||amount<1||amount>100)throw new Error("Invalid add-on");
      lines.push("  Add-on for "+name+": "+title+" | quantity: "+amount+(addon.details?" | details: "+clip(addon.details,300):""));
    }
  }
  if(addOns.some(a=>!ids.has(a.serviceId)))throw new Error("Unmatched add-on");
  if(notes.trim())lines.push("Project instructions: "+clip(notes,1500));
  const description=lines.join("\n");
  if(description.length>5000)throw new Error("Please shorten your request");
  return {service:clip(services.map(s=>s.name).join(", "),140),description,
    services:services.map(s=>({id:s.id,name:s.name,quantity:s.quantity,
      addOns:addOns.filter(a=>a.serviceId===s.id).map(a=>({name:a.name,quantity:a.quantity,details:a.details||""}))}))};
}
export function buildNativeIntakeRequest({name,email,requestedDate,submissionKey,turnstileToken,services,addOns,notes}){
  const work=formatRequestedWork(services,addOns,notes);
  return {name:clip(name,100),email:clip(email,254),requestedDate:clip(requestedDate,10),
    submissionKey,turnstileToken,service:work.service,description:work.description,services:work.services};
}
