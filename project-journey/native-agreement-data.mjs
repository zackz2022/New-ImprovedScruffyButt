/**
 * Native website request -> agreement display projection.
 * This module DOES NOT accept/allocate purchase orders, verify payments,
 * sign agreements, or send data to Asana. Those actions belong on the
 * authenticated Cloudflare server after the request is saved.
 */
const clean=(value,max=200)=>typeof value==="string"?value.trim().slice(0,max):"";
const asArray=value=>Array.isArray(value)?value:[];
export function projectAgreementData(savedOrder){
  if(!savedOrder||typeof savedOrder!=="object")throw new TypeError("Saved order required");
  // These fields must be read from the trusted Cloudflare record, not from the browser.
  const purchaseOrder=clean(savedOrder.purchaseOrder,80);
  if(!/^SBDD-[0-9]{4}-[A-Za-z0-9-]{4,40}$/.test(purchaseOrder))throw new TypeError("Invalid server-assigned purchase order");
  const contact=savedOrder.customer||{};
  const services=asArray(savedOrder.services).slice(0,50).map((service,index)=>{
    const id=clean(service?.id,100);
    const title=clean(service?.name||service?.title,160);
    if(!id||!title)throw new TypeError("Invalid service at "+index);
    const addons=asArray(service.addOns||service.addons).slice(0,50).map((addon,i)=>{
      const name=clean(addon?.name||addon?.title,160);
      const quantity=Number(addon?.quantity??1);
      if(!name||!Number.isInteger(quantity)||quantity<1||quantity>999)throw new TypeError("Invalid add-on at "+i);
      return {name,quantity,details:clean(addon?.details,1000)};
    });
    return {id,name:title,quantity:Number.isInteger(service.quantity)&&service.quantity>0?service.quantity:1,addOns:addons};
  });
  return {
    purchaseOrder,
    customer:{name:clean(contact.name,140),email:clean(contact.email,200),phone:clean(contact.phone,40)},
    services,
    // A client-side choice is not proof of a successful transaction.
    payment:{status:"Pending verified payment status",balanceDue:null},
    revision:Number.isInteger(savedOrder.revision)&&savedOrder.revision>0?savedOrder.revision:1
  };
}
export function agreementOfficeLines(data){
  return {
    purchaseOrder:data.purchaseOrder,
    requestedServices:data.services.map(s=>s.name+(s.quantity>1?" (qty "+s.quantity+")":"")),
    requestedAddOns:data.services.flatMap(s=>s.addOns.map(a=>s.name+" — "+a.name+" (qty "+a.quantity+")"+(a.details?" — "+a.details:"")))
  };
}
