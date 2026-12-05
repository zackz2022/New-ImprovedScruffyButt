import assert from "node:assert/strict";
import { ADDITIONAL_FORMS, requiredAdditionalForms, conditionalFormDraft } from "./conditional-agreement-forms.mjs";
const choices={"agreement.requestNda":true,"agreement.thirdPartyPhoto":false,
 "agreement.commercialUse":true,"agreement.copyrightTransferRequested":true};
assert.deepEqual(requiredAdditionalForms(choices).map(x=>x.id),["nda","commercialLicense","copyrightTransfer"]);
assert.deepEqual(requiredAdditionalForms({}),[]);
const fieldRecord={version:1,fields:{"client.name":"Fictional Customer","client.email":"test@example.invalid",
 "project.purchaseOrder":"SBDD-2026-0000003","project.description":"Sample design"}};
const nda=conditionalFormDraft("nda",fieldRecord,choices);
assert.equal(nda.sourcePurchaseOrder,"SBDD-2026-0000003");
assert.equal(nda.status,"owner-review-required");
assert.deepEqual(nda.fieldRecord.fields,fieldRecord.fields);
const rights=conditionalFormDraft("copyrightTransfer",fieldRecord,choices);
assert.equal(rights.status,"deferred-final-invoice-review");
assert.equal(rights.stage,"after-final-invoice");
assert.throws(()=>conditionalFormDraft("photoRelease",fieldRecord,choices),/not selected/);
assert.throws(()=>conditionalFormDraft("nda",{version:1,fields:{}},choices),/context/);
assert.throws(()=>requiredAdditionalForms(null),/Choices/);
assert.equal(Object.keys(ADDITIONAL_FORMS).length,4);
console.log("PASS conditional forms: NDA, photo permissions, commercial license, deferred transfer and field prefill");
