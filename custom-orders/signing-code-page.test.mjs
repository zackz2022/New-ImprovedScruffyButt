import assert from "node:assert/strict";
import {renderPrivateSigningCodePage} from "./signing-code-page.mjs";
const base={purchaseOrder:"SBDD-2026-AB12CD34",revision:1,
 maskedEmail:"j***@example.test",csrfToken:"a".repeat(64)};
const response=renderPrivateSigningCodePage(base);
const html=await response.text();
assert.equal(response.status,200);
assert.match(html,/inputmode="numeric"/);
assert.match(html,/autocomplete="one-time-code"/);
assert.match(html,/name="csrf"/);
assert.match(html,/form method="post"/);
assert.match(html,/name="code"/);
assert.equal(response.headers.get("Cache-Control"),"private, no-store");
assert.match(response.headers.get("Content-Security-Policy"),/form-action 'self'/);
assert.doesNotMatch(html,/invite_id|sessionToken|token_sha256/);
for(const state of ["expired","locked","verified"]){
  const locked=await renderPrivateSigningCodePage({...base,state}).text();
  assert.doesNotMatch(locked,/<form/);
}
const retry=await renderPrivateSigningCodePage({...base,state:"incorrect"}).text();
assert.match(retry,/could not be verified/);
assert.throws(()=>renderPrivateSigningCodePage({...base,csrfToken:"bad"}),/Invalid private/);
assert.throws(()=>renderPrivateSigningCodePage({...base,action:"https:\/\/evil.example\/submit"}),/Invalid private/);
const escaped=await renderPrivateSigningCodePage({...base,maskedEmail:'<img src=x onerror=alert(1)>@example.test'}).text();
assert.doesNotMatch(escaped,/<img/);
assert.match(escaped,/&lt;img/);
console.log("Private verification page security and accessible states passed");
