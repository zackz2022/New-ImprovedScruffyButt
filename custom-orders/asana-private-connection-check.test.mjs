import assert from "node:assert/strict";
import { checkAsanaConnection } from "./asana-private-connection-check.mjs";

// All responses mocked. Never call the real Asana API or display secrets.
const env = { ASANA_PAT: "fictional-secret-not-real", ASANA_INTAKE_PROJECT_GID: "1221188616871208" };
const calls = [];
const ok = await checkAsanaConnection(env, async (url, options) => {
  calls.push(url);
  assert.equal(options.method, "GET");
  assert.equal(options.redirect, "error");
  return { status: 200, ok: true };
});
assert.deepEqual(ok, { ok: true, reason: "verified" });
assert.deepEqual(calls, [
  "https://app.asana.com/api/1.0/users/me",
  "https://app.asana.com/api/1.0/projects/1221188616871208"
]);
assert.equal((await checkAsanaConnection({ ASANA_INTAKE_PROJECT_GID: env.ASANA_INTAKE_PROJECT_GID })).reason, "not-configured");
assert.equal((await checkAsanaConnection({ ...env, ASANA_INTAKE_PROJECT_GID: "invalid" })).reason, "not-configured");
assert.equal((await checkAsanaConnection(env, async () => ({ status: 401, ok: false }))).reason, "unauthorized");
assert.equal((await checkAsanaConnection(env, async url => ({ status: url.endsWith("/users/me") ? 200 : 403, ok: url.endsWith("/users/me") }))).reason, "forbidden");
assert.equal((await checkAsanaConnection(env, async () => { throw Error("mock network failure"); })).reason, "network-error");
assert.equal((await checkAsanaConnection(env, async () => ({ status: 500, ok: false }))).reason, "provider-error");
console.log("PASS: 7 mocked private Asana authentication-probe cases; no actual API calls");
