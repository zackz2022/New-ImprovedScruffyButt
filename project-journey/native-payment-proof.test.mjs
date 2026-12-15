import assert from "node:assert/strict";
import {verifyNativePaidInvoice,selectNativePaymentEvent} from "./native-payment-proof.mjs";
const expected={purchaseOrder:"SBDD-2026-0000006",invoiceId:"INV2-1234ABCD",amountCents:23000};
const invoice={id:expected.invoiceId,detail:{reference:expected.purchaseOrder},status:"PAID",
 amount:{currency_code:"USD",value:"230.00"},due_amount:{currency_code:"USD",value:"0.00"},
 payments:{paid_amount:{currency_code:"USD",value:"230.00"},
 transactions:[{type:"PAYPAL",payment_id:"AAAA1234",amount:{currency_code:"USD",value:"230.00"}}]}};
assert.equal(verifyNativePaidInvoice(invoice,expected)?.amountCents,23000);
assert.equal(verifyNativePaidInvoice({...invoice,status:"PARTIALLY_PAID"},expected),null);
assert.equal(verifyNativePaidInvoice({...invoice,detail:{reference:"OTHER"}},expected),null);
assert.equal(verifyNativePaidInvoice({...invoice,due_amount:{currency_code:"USD",value:"1.00"}},expected),null);
assert.equal(verifyNativePaidInvoice({...invoice,amount:{currency_code:"EUR",value:"230.00"}},expected),null);
assert.equal(verifyNativePaidInvoice({...invoice,payments:{...invoice.payments,paid_amount:{currency_code:"USD",value:"200.00"}}},expected),null);
assert.equal(verifyNativePaidInvoice({...invoice,refunds:{refund_amount:{currency_code:"USD",value:"2.00"}}},expected),null);
const usd=value=>({currency_code:"USD",value});
const tippedExpected={...expected,amountCents:91500};
const tipped={...invoice,amount:usd("960.75"),gratuity:usd("45.75"),
  payments:{paid_amount:usd("960.75"),transactions:[
    {type:"PAYPAL",payment_id:"TIPPED123",amount:usd("960.75")}
  ]}};
const tippedProof=verifyNativePaidInvoice(tipped,tippedExpected);
assert.equal(tippedProof?.amountCents,91500);
assert.equal(tippedProof?.tipCents,4575);
assert.equal(tippedProof?.grossCents,96075);
assert.equal(verifyNativePaidInvoice({...tipped,amount:usd("915.00")},tippedExpected)?.tipCents,4575);
assert.equal(verifyNativePaidInvoice({...tipped,gratuity:undefined},tippedExpected),null);
assert.equal(verifyNativePaidInvoice({...tipped,gratuity:usd("40.00")},tippedExpected),null);
assert.equal(verifyNativePaidInvoice({...tipped,gratuity:{currency_code:"EUR",value:"45.75"}},tippedExpected),null);
assert.equal(verifyNativePaidInvoice({...tipped,due_amount:usd("1.00")},tippedExpected),null);
assert.equal(verifyNativePaidInvoice({...tipped,amount:usd("823.50")},tippedExpected),null);
assert.equal(verifyNativePaidInvoice({...tipped,payments:{...tipped.payments,transactions:[
  {...tipped.payments.transactions[0],type:"EXTERNAL"}
]}},tippedExpected),null);
assert.equal(verifyNativePaidInvoice({...tipped,payments:{...tipped.payments,transactions:[
  {...tipped.payments.transactions[0],amount:usd("915.00")}
]}},tippedExpected),null);
assert.equal(selectNativePaymentEvent({event_type:"INVOICING.INVOICE.PAID",resource:{id:expected.invoiceId}}),expected.invoiceId);
assert.equal(selectNativePaymentEvent({event_type:"INVOICING.INVOICE.PAID",resource:{id:"INV2-1234ABCD",invoice:{id:"INV2-DIFFERENT"}}}),null);
console.log("Native PayPal invoice evidence tests passed");
