import assert from "node:assert/strict";
import {handlePrivateCodeVerification} from "./signing-code-route.mjs";
const context={
  inviteId:"00000000-0000-4000-8000-000000000000",
  purchaseOrder:"SBDD-2026-AB12CD34",revision:1,
  maskedEmail:"j***@example.test",csrfToken:"a".repeat(64)
};
const env={ORDERS:{prepare(){throw Error("DB should not be reached for malformed requests")}},
 SIGNING_CODE_HMAC_SECRET:"x".repeat(64)};
const url="https://orders.example.test/signing/verify-code";
const get=await handlePrivateCodeVerification(new Request(url),env,context);
assert.equal(get.status,200);
assert.match(await get.text(),/name="code"/);
const missing=await handlePrivateCodeVerification(new Request(url),env,null);
assert.equal(missing.status,503);
const external=await handlePrivateCodeVerification(new Request(url,{
 method:"POST",headers:{Origin:"https://evil.example",
 "Content-Type":"application/x-www-form-urlencoded"},
 body:"csrf="+context.csrfToken+"&code=12345678"
}),env,context);
assert.equal(external.status,403);
const bad=await handlePrivateCodeVerification(new Request(url,{
 method:"POST",headers:{Origin:"https://orders.example.test",
 "Content-Type":"application/x-www-form-urlencoded"},
 body:"csrf=bad&code=12345678"
}),env,context);
assert.equal(bad.status,422);
const huge=await handlePrivateCodeVerification(new Request(url,{
 method:"POST",headers:{Origin:"https://orders.example.test",
 "Content-Type":"application/x-www-form-urlencoded"},
 body:"code="+ "9".repeat(600)
}),env,context);
assert.equal(huge.status,422);
const wrongMethod=await handlePrivateCodeVerification(new Request(url,{method:"PUT"}),env,context);
assert.equal(wrongMethod.status,405);
const http=await handlePrivateCodeVerification(new Request("http://orders.example.test/signing/verify-code"),env,context);
assert.equal(http.status,404);
console.log("Private signing code route rejects invalid sessions, CSRF and origins");
