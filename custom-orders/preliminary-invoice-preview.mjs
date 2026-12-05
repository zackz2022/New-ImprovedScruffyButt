// Customer-facing preliminary invoice summary, generated only for a confirmed accepted PO.
// This is NOT a PayPal invoice, price quote, payment request or signed agreement.
export function preliminaryInvoiceFields(po, request) {
  if (typeof po !== "string" || !/^SBDD-\d{4}-\d{7,8}$/.test(po)) throw Error("Valid purchase order required");
  const fields=["name","email","service","description","requestedDate"];
  const out={purchaseOrder:po};
  for(const k of fields){
    if (typeof request?.[k]!=="string") throw Error("Missing request field "+k);
    out[k]=request[k].trim();
  }
  if(!out.name || !out.email || !out.service || !out.description) throw Error("Incomplete request");
  return out;
}
export function showPreliminaryInvoice(section,po,request) {
  const data=preliminaryInvoiceFields(po,request);
  if(!section || typeof section.querySelector!=="function") throw Error("Summary container required");
  for(const [id,value] of Object.entries({
    "preview-po":data.purchaseOrder,
    "preview-name":data.name,
    "preview-email":data.email,
    "preview-service":data.service,
    "preview-description":data.description,
    "preview-date":data.requestedDate||"Not specified",
    "preview-cost":"To be determined after review",
    "preview-due":"$0.00 due at request submission"
  })){
    const el=section.querySelector("#"+id);
    if(!el)throw Error("Missing summary element "+id);
    el.textContent=value;
  }
  section.hidden=false;
}
