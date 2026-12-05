// Native Project Journey payment evidence. This is not a webhook endpoint.
// Only use this validator after authenticating the PayPal webhook AND fetching
// the invoice independently from PayPal using server-side sandbox credentials.
// Never accept a client-provided purchase order, status, or amount as payment proof.
const cents=value=>{
  if(typeof value!=="string"||!/^(0|[1-9][0-9]{0,8})(\\.[0-9]{1,2})?$/.test(value))return null;
  const [d,f=""]=value.split(".");
  const n=Number(d)*100+Number(f.padEnd(2,"0"));
  return Number.isSafeInteger(n)?n:null;
};
const usd=value=>value?.currency_code==="USD"?cents(value.value):null;
export function verifyNativePaidInvoice(invoice,expected){
  if(!expected||typeof expected.purchaseOrder!=="string"||
     !/^SBDD-[0-9]{4}-[0-9]{7,}$/.test(expected.purchaseOrder)||
     !/^INV2-[A-Z0-9-]{8,60}$/.test(expected.invoiceId||"")||
     !Number.isSafeInteger(expected.amountCents)||expected.amountCents<=0)return null;
  if(invoice?.id!==expected.invoiceId||invoice?.detail?.reference!==expected.purchaseOrder||
     invoice.status!=="PAID"||usd(invoice.amount)!==expected.amountCents||
     (invoice.due_amount!==undefined&&usd(invoice.due_amount)!==0)||
     usd(invoice.payments?.paid_amount)!==expected.amountCents)return null;
  if(invoice.refunds?.refund_amount&&usd(invoice.refunds.refund_amount)!==0)return null;
  const transactions=invoice.payments?.transactions;
  if(!Array.isArray(transactions)||transactions.length===0)return null;
  const refs=[];let paid=0;
  for(const t of transactions){
    if(t?.type!=="PAYPAL"||!/^[A-Z0-9]{1,22}$/.test(t.payment_id||""))return null;
    const value=usd(t.amount);
    if(value===null||value<=0)return null;
    refs.push(t.payment_id);paid+=value;
  }
  if(paid!==expected.amountCents||new Set(refs).size!==refs.length)return null;
  return {purchaseOrder:expected.purchaseOrder,invoiceId:expected.invoiceId,
    amountCents:expected.amountCents,transactionIds:refs};
}
export function selectNativePaymentEvent(event){
  // Notification alone never marks an order paid.
  if(event?.event_type!=="INVOICING.INVOICE.PAID")return null;
  const ids=[event.resource?.id,event.resource?.invoice?.id]
    .filter(id=>typeof id==="string"&&/^INV2-[A-Z0-9-]{8,60}$/.test(id));
  return ids.length===1||new Set(ids).size===1?ids[0]:null;
}
