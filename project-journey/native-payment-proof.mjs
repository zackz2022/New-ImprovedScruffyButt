// Native Project Journey payment evidence. This is not a webhook endpoint.
// Only use this validator after authenticating the PayPal webhook AND fetching
// the invoice independently from PayPal using server-side sandbox credentials.
// Never accept a client-provided purchase order, status, or amount as payment proof.
const cents=value=>{
  if(typeof value!=="string"||!/^(0|[1-9][0-9]{0,8})(\.[0-9]{1,2})?$/.test(value))return null;
  const [d,f=""]=value.split(".");
  const n=Number(d)*100+Number(f.padEnd(2,"0"));
  return Number.isSafeInteger(n)?n:null;
};
export const paypalUsdCents=value=>value?.currency_code==="USD"?cents(value.value):null;

export function matchPayPalInvoiceAmounts(invoice,approvedCents){
  if(!Number.isSafeInteger(approvedCents)||approvedCents<=0)return null;
  const tipCents=invoice?.gratuity===undefined?0:paypalUsdCents(invoice.gratuity);
  const totalCents=paypalUsdCents(invoice?.amount);
  if(tipCents===null||totalCents===null||(tipCents>0&&invoice.status!=="PAID"))return null;
  const grossCents=approvedCents+tipCents;
  // PayPal may include the separately reported gratuity in the invoice total.
  if(totalCents!==approvedCents&&totalCents!==grossCents)return null;
  return {tipCents,grossCents};
}

export function verifyNativePaidInvoice(invoice,expected){
  if(!expected||typeof expected.purchaseOrder!=="string"||
     !/^SBDD-[0-9]{4}-[0-9]{7,}$/.test(expected.purchaseOrder)||
     !/^INV2-[A-Z0-9-]{8,60}$/.test(expected.invoiceId||"")||
     !Number.isSafeInteger(expected.amountCents)||expected.amountCents<=0)return null;
  if(invoice?.id!==expected.invoiceId||invoice?.detail?.reference!==expected.purchaseOrder||
     invoice.status!=="PAID")return null;
  const amounts=matchPayPalInvoiceAmounts(invoice,expected.amountCents);
  if(!amounts||((invoice.due_amount!==undefined||amounts.tipCents>0)&&paypalUsdCents(invoice.due_amount)!==0)||
     paypalUsdCents(invoice.payments?.paid_amount)!==amounts.grossCents)return null;
  if(invoice.refunds?.refund_amount&&paypalUsdCents(invoice.refunds.refund_amount)!==0)return null;
  const transactions=invoice.payments?.transactions;
  if(!Array.isArray(transactions)||transactions.length===0)return null;
  const refs=[];let paid=0;
  for(const t of transactions){
    if(t?.type!=="PAYPAL"||!/^[A-Z0-9]{1,22}$/.test(t.payment_id||""))return null;
    const value=paypalUsdCents(t.amount);
    if(value===null||value<=0)return null;
    refs.push(t.payment_id);paid+=value;
  }
  if(paid!==amounts.grossCents||new Set(refs).size!==refs.length)return null;
  return {purchaseOrder:expected.purchaseOrder,invoiceId:expected.invoiceId,
    amountCents:expected.amountCents,...amounts,transactionIds:refs};
}
export function selectNativePaymentEvent(event){
  // Notification alone never marks an order paid.
  if(event?.event_type!=="INVOICING.INVOICE.PAID")return null;
  const ids=[event.resource?.id,event.resource?.invoice?.id]
    .filter(id=>typeof id==="string"&&/^INV2-[A-Z0-9-]{8,60}$/.test(id));
  return ids.length===1||new Set(ids).size===1?ids[0]:null;
}
