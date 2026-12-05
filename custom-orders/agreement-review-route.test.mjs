import assert from "node:assert/strict";
import {handlePrivateAgreementReview} from "./agreement-review-route.mjs";
const context={
  inviteId:"00000000-0000-4000-8000-000000000000",
  inviteToken:"a".repeat(64),csrfToken:"b".repeat(64),
  customerEmail:"jamie@example.test",customerName:"Jamie Example"
};
const db={prepare(){throw Error("Private DB must not be called for unverified requests");}};
const env={ORDERS:db};
const url="https://orders.example.test/signing/review";
const unavailable=await handlePrivateAgreementReview(new Request(url),env,null,()=>{throw Error("No document access");});
assert.equal(unavailable.status,503);
const noSession=await handlePrivateAgreementReview(new Request(url),env,context,()=>{throw Error("No document access");});
assert.equal(noSession.status,403);
const invalidSession=await handlePrivateAgreementReview(new Request(url,{
  headers:{Cookie:"__Host-sbdd-signing=invalid"}
}),env,context,()=>{throw Error("No document access");});
assert.equal(invalidSession.status,403);
const postWithoutSession=await handlePrivateAgreementReview(new Request("https://orders.example.test/signing/complete",{
 method:"POST",headers:{Origin:"https://orders.example.test","Content-Type":"application/x-www-form-urlencoded"},
 body:"csrf="+context.csrfToken+"&signature=Jamie+Example"
}),env,context,()=>{throw Error("No document access");});
assert.equal(postWithoutSession.status,403);
const badMethod=await handlePrivateAgreementReview(new Request(url,{method:"POST"}),env,context,()=>null);
assert.equal(badMethod.status,405);
const plainHttp=await handlePrivateAgreementReview(new Request("http://orders.example.test/signing/review"),env,context,()=>null);
assert.equal(plainHttp.status,404);
const other=await handlePrivateAgreementReview(new Request("https://orders.example.test/private"),env,context,()=>null);
assert.equal(other.status,404);
console.log("Signing review route rejects unauthenticated requests before accessing private documents");
