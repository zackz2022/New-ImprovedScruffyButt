import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const root=new URL("../",import.meta.url);
const request=readFileSync(new URL("request.html",root),"utf8");
const js=readFileSync(new URL("request-direct.js",root),"utf8");
const config=readFileSync(new URL("request-config.js",root),"utf8");
const worker=readFileSync(new URL("custom-orders/direct-intake-worker.mjs",root),"utf8");
const intake=readFileSync(new URL("custom-orders/direct-website-intake.mjs",root),"utf8");
for(const name of ["clientName","email","serviceSelection","projectDescription",
 "customizations","requestedDeliveryDate"]){
 assert.match(request,new RegExp('name="'+name+'"'));
 assert(js.includes('"'+name+'"'));
}
assert.match(request,/id="direct-request-form"/);
assert.match(request,/id="submission-feedback"/);
assert.match(request,/role="alert"/);
assert.match(request,/type="submit"[^>]*disabled/);
assert.match(request,/request-direct\.js/);
assert.match(config,/enabled:false/);
assert.match(js,/Idempotency-Key/);
assert.match(js,/if\(!configured\|\|busy/);
assert.match(js,/turnstileToken/);
assert.match(js,/captcha\\.dataset\\.action="custom_order"/);
assert.match(intake,/TURNSTILE_HOSTNAMES/);
assert.match(intake,/body\\.action==="custom_order"/);
assert.match(worker,/url\.pathname!=="\/api\/custom-orders"/);
assert.match(intake,/DIRECT_INTAKE_ENABLED!=="true"/);
assert.match(intake,/RECORD_UNCONFIRMED/);
assert.match(intake,/ORDER_LOOKUP_UNAVAILABLE/);
assert.match(intake,/PRIVATE_ORDER_PAYLOADS\.put/);
assert.match(intake,/ORDER_QUEUE/);
assert.doesNotMatch(request,/tally\.so/i);
assert.doesNotMatch(request,/TURNSTILE_SECRET|DEDUP_HMAC_SECRET|INTAKE_INTERNAL_SECRET/);
assert.doesNotMatch(config,/TURNSTILE_SECRET\s*[:=]|DEDUP_HMAC_SECRET\s*[:=]/);
console.log("PASS: accessible first-party request form, fail-closed endpoint flag and no public intake secrets");
