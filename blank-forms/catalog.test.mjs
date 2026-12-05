import assert from "node:assert/strict";
import {blankForms,createBlankForm,listBlankForms} from "./catalog.mjs";
assert.equal(listBlankForms().length,7);
for(const templateId of listBlankForms()){
 const a=createBlankForm(templateId);
 const b=createBlankForm(templateId);
 assert.equal(a.status,"blank");
 assert.equal(a.signatureCaptured,false);
 assert.equal(a.attachedCustomerRecord,false);
 assert.notStrictEqual(a,b);
 assert.notStrictEqual(a.values,b.values);
 for(const field of blankForms[templateId].fields)
  assert.equal(a.values[field],null);
 a.values[blankForms[templateId].fields[0]]="fictional customer entry";
 assert.equal(b.values[blankForms[templateId].fields[0]],null);
}
assert.ok(!blankForms["customer-agreement"].fields.includes("businessEinForCopyrightTermsOnly"));
assert.ok(blankForms["copyright-transfer"].fields.includes("businessEinForCopyrightTermsOnly"));
assert.throws(()=>createBlankForm("unknown"),/Unknown blank form/);
console.log("All blank templates are independent and contain no customer data");
