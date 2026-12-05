import assert from "node:assert/strict";
import {renderPrivateAgreementReview,parseAgreementReviewSubmission} from "./agreement-review-page.mjs";
const approved={purchaseOrder:"SBDD-2026-AB12CD34",revision:2,
  approvedTotalCents:150000,includedHours:24,manifestSha256:"a".repeat(64),
  csrfToken:"b".repeat(64),customerName:"Jamie Example",
  documentLabels:["Approved Sections 1-3","Private Section 4"],ndaRequired:true};
const response=renderPrivateAgreementReview(approved);
const html=await response.text();
assert.equal(response.status,200);
assert.match(html,/\$1500\.00/);
assert.match(html,/\/signing\/document\/0/);
assert.match(html,/name="esign-consent"/);
assert.match(html,/name="nda-reviewed"/);
assert.match(html,/name="ai"/);
assert.equal(response.headers.get("Cache-Control"),"private, no-store");
assert.doesNotMatch(html,/name="approvedTotalCents"/);
assert.doesNotMatch(html,/manifestSha256/);
const base=new URLSearchParams({
  printedName:"Jamie Example",signature:"Jamie Example",
  "liability-reviewed":"on","all-documents-reviewed":"on","esign-consent":"on","nda-reviewed":"on",
  gallery:"no",ai:"yes",photos:"no",rights:"decline",
  "initial-0":"JE","initial-1":"JE","initial-2":"JE","initial-3":"JE"
});
const result=parseAgreementReviewSubmission(base,{customerName:"Jamie Example",ndaRequired:true});
assert.equal(result.initials.length,4);
assert.equal(result.signatureType,"typed");
assert.equal(result.copyrightDecision,"decline");
for (const [key,value] of [["ai","no"],["signature","Someone Else"],["initial-0",""]]) {
 const tampered=new URLSearchParams(base);tampered.set(key,value);
 assert.throws(()=>parseAgreementReviewSubmission(tampered,{customerName:"Jamie Example",ndaRequired:true}));
}
const duplicate=new URLSearchParams(base);duplicate.append("ai","yes");
assert.throws(()=>parseAgreementReviewSubmission(duplicate,{customerName:"Jamie Example",ndaRequired:true}));
assert.throws(()=>renderPrivateAgreementReview({...approved,purchaseOrder:"invalid"}));
const injected=await renderPrivateAgreementReview({...approved,customerName:'<script>alert(1)</script>'}).text();
assert.doesNotMatch(injected,/<script>/);
console.log("Private customer review form, consent checks and HTML escaping passed");
