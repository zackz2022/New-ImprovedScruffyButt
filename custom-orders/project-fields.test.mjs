import assert from "node:assert/strict";
import { REQUEST_FIELDS, canonicalRequest, legacyRequestPayload, readRequestForm, fillMatchingFields } from "./project-fields.mjs";
import { prepareInternalAgreementDraft } from "./internal-agreement-prefill.mjs";

const input={name:"Sample Client",email:"sample@example.invalid",service:"Website design",
  description:"Three-page fictional site",requestedDate:"2027-01-15"};
const record=canonicalRequest(input);
assert.deepEqual(Object.keys(record.fields),REQUEST_FIELDS.map(f=>f.id));
assert.deepEqual(legacyRequestPayload(record),input);
const controls=Object.fromEntries(REQUEST_FIELDS.map(f=>[f.id,{value:input[f.legacy]}]));
const root={
  querySelector:selector=>controls[selector.match(/data-field-id="([^"]+)"/)?.[1]]||null,
  querySelectorAll:selector=> {
    const el=controls[selector.match(/data-field-id="([^"]+)"/)?.[1]];
    return el?[el]:[];
  }
};
assert.deepEqual(readRequestForm(root),record);
for(const control of Object.values(controls)) control.value="";
assert.equal(fillMatchingFields(root,record),REQUEST_FIELDS.length);
assert.deepEqual(readRequestForm(root),record);
const order={purchase_order:"SBDD-2026-12050001",client_name:input.name,client_email:input.email,
  service:input.service,description:input.description,requested_date:input.requestedDate};
const draft=prepareInternalAgreementDraft(order,{decision:"approve",revision:2,details:{scope:"fictional"}});
assert.deepEqual(draft.fieldRecord.fields,{"client.name":input.name,"client.email":input.email,
  "project.service":input.service,"project.description":input.description,
  "project.requestedDate":input.requestedDate,"project.purchaseOrder":order.purchase_order});
assert.equal(draft.status,"owner-review-required");
assert.throws(()=>prepareInternalAgreementDraft(order,{decision:"decline",revision:2}),/Approved revision/);
assert.throws(()=>canonicalRequest({...input,email:"not an email"}),/email/);
assert.throws(()=>canonicalRequest({...input,description:""}),/description/);
assert.throws(()=>canonicalRequest({...input,requestedDate:"tomorrow"}),/date/);
console.log("PASS: five request fields, legacy API payload, prefill, same PO, approval and invalid input");
