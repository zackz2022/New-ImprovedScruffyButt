import assert from "node:assert/strict";
import {projectAgreementData,agreementOfficeLines} from "./native-agreement-data.mjs";
const sample={purchaseOrder:"SBDD-2026-1234ABCD",revision:2,customer:{name:"Fictional Customer",email:"test@example.test",phone:"000-000-0000"},services:[
{id:"website",name:"Website design",quantity:1,addOns:[{name:"Additional page",quantity:2,details:"Sample only"}]},
{id:"logo",name:"Logo design",quantity:1,addOns:[]}
]};
const result=projectAgreementData(sample);
const office=agreementOfficeLines(result);
assert.equal(office.purchaseOrder,sample.purchaseOrder);
assert.deepEqual(office.requestedServices,["Website design","Logo design"]);
assert.deepEqual(office.requestedAddOns,["Website design — Additional page (qty 2) — Sample only"]);
assert.equal(result.payment.balanceDue,null);
assert.equal(result.revision,2);
assert.throws(()=>projectAgreementData({...sample,purchaseOrder:"MANUAL-1"}),/purchase order/);
assert.throws(()=>projectAgreementData({...sample,services:[{id:"x",name:"Test",addOns:[{name:"Invalid",quantity:0}]}]}),/Invalid add-on/);
assert.equal(projectAgreementData({...sample,services:[]}).services.length,0);
console.log("Native agreement data mapping tests passed");
