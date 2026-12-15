import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker from "./project-journey-worker.mjs";
import { buildNativeIntakeRequest } from "./native-request-payload.mjs";

const db = new DatabaseSync(":memory:");
db.exec(readFileSync(new URL("./request-rehearsal-schema.sql", import.meta.url), "utf8"));
const D1 = {prepare(sql) {return {bind(...args) { const s=db.prepare(sql);
  return {first:async()=>s.get(...args),all:async()=>({results:s.all(...args)}),run:async()=>({meta:{changes:s.run(...args).changes}})};
}};}, async batch(items) {
  db.exec("BEGIN");
  try {const r=[];for(const s of items)r.push(await s.run());db.exec("COMMIT");return r;}
  catch(e){db.exec("ROLLBACK");throw e;}
}};
const origin="https://production-request.example.test";
const env={JOURNEY_ALLOWED_ORIGIN:origin,JOURNEY_ENABLE_INTAKE:"false",JOURNEY_ENABLE_ASANA:"true",
  JOURNEY_ENABLE_OUTBOUND:"true",JOURNEY_ENABLE_AGREEMENT_DRAFTS:"true",JOURNEY_DB:D1,
  JOURNEY_RATE_LIMIT_SALT:"not-a-real-key-isolated-preflight-only",
  TURNSTILE_SECRET:"test-secret",TURNSTILE_EXPECTED_HOSTNAME:new URL(origin).hostname,
  ASANA_PAT:"fixture-only",ASANA_INTAKE_PROJECT_GID:"111111",
  RESEND_API_KEY:"fixture-only",RESEND_FROM:"Project Journey <notice@example.test>",
  JOURNEY_OWNER_EMAIL:"owner@example.test"};
const tasks=[],notices=[],tokens=[];
const network=globalThis.fetch;
globalThis.fetch=async(url,opts)=>{
  const dest=new URL(url);
  assert.equal(opts.method,"POST");
  if(dest.hostname==="challenges.cloudflare.com"){
    const token=opts.body.get("response");tokens.push(token);
    return Response.json({success:!tokens.slice(0,-1).includes(token),hostname:token==="wrong-host"?"unexpected.example.test":new URL(origin).hostname});
  }
  if(dest.origin==="https://app.asana.com"){
    assert.equal(dest.pathname,"/api/1.0/tasks");
    tasks.push(JSON.parse(opts.body).data);return Response.json({data:{gid:"222222"}},{status:201});
  }
  if(dest.origin==="https://api.resend.com"){
    assert.equal(dest.pathname,"/emails");
    notices.push({...JSON.parse(opts.body),key:opts.headers["Idempotency-Key"]});return Response.json({id:"33333333-3333-4333-8333-333333333333"});
  }
  assert.fail("Unexpected network destination: "+dest.origin);
};
const body=buildNativeIntakeRequest({name:"Fictional production preflight",email:"request@example.test",
  submissionKey:"12345678-1234-4234-8234-123456789012",turnstileToken:"none",services:[{id:"site",name:"Fictional Website Design",quantity:1}],addOns:[],notes:"Owner-only test"});
const send=(turnstileToken,source=origin)=>worker.fetch(new Request(origin+"/api/project-journey/intake",
  {method:"POST",headers:{origin:source,"Content-Type":"application/json"},body:JSON.stringify({...body,turnstileToken})}),env);
try{
  assert.equal((await send("disabled")).status,503);
  env.JOURNEY_ENABLE_INTAKE="true";
  assert.equal((await send("blocked-origin","https://wrong.example.test")).status,403);
  assert.equal((await send("wrong-host")).status,403);
  assert.equal(db.prepare("SELECT count(*) n FROM journey_orders").get().n,0);
  const advance=()=>db.prepare("UPDATE journey_access_attempts SET next_allowed_at=?").run("2000-01-01T00:00:00.000Z");
  advance();
  const first=await send("first");
  assert.equal(first.status,202);
  const {purchaseOrder:po}=await first.json();
  assert.match(po,/^SBDD-20\d{2}-[1-9]\d{6}$/);
  advance();
  const replay=await send("second");
  assert.equal(replay.status,202);
  assert.equal((await replay.json()).purchaseOrder,po);
  assert.equal(tasks.length,1);
  assert.deepEqual(tasks[0].projects,["111111"]);
  assert.match(tasks[0].name,new RegExp(po));
  assert.equal(notices.length,1);
  assert.deepEqual(notices[0].to,["owner@example.test"]);
  assert.equal(notices[0].key,"journey-owner-"+po);
  const saved=db.prepare("SELECT stage,purchase_order,asana_task_gid,owner_email_id FROM journey_orders").all();
  assert.equal(saved.length,1);
  assert.equal(saved[0].purchase_order,po);
  assert.equal(saved[0].stage,"agreement");
  assert.equal(saved[0].asana_task_gid,"222222");
  assert.equal(saved[0].owner_email_id,"33333333-3333-4333-8333-333333333333");
  assert.equal(db.prepare("SELECT count(*) n FROM journey_agreement_drafts").get().n,2);
  console.log("Production Request handler: private local preflight, one PO, one Asana task, one owner-only Resend notice after replay. All providers simulated.");
} finally {globalThis.fetch=network;db.close();}
