import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import worker from "./project-journey-worker.mjs";
import {buildNativeIntakeRequest} from "./native-request-payload.mjs";

const db=new DatabaseSync(":memory:");
db.exec(readFileSync(new URL("./request-rehearsal-schema.sql",import.meta.url),"utf8"));
const binding={prepare(sql){return {bind(...args){const s=db.prepare(sql);
  return {first:async()=>s.get(...args),all:async()=>({results:s.all(...args)}),run:async()=>({meta:{changes:s.run(...args).changes}})};
}}},async batch(items){
  db.exec("BEGIN");
  try{const result=[];for(const entry of items)result.push(await entry.run());db.exec("COMMIT");return result;}
  catch(err){db.exec("ROLLBACK");throw err;}
}};
const origin="https://www.scruffybuttdigitaldesigns.com";
const api="https://request-api.scruffybuttdigitaldesigns.com";
const endpoint=api+"/api/project-journey/intake";
const env={JOURNEY_PRODUCTION_REQUEST_DB:binding,TURNSTILE_SECRET:"fixture-only",
  ASANA_PAT:"fixture-only",ASANA_INTAKE_PROJECT_GID:"1221188616871208",
  JOURNEY_RATE_LIMIT_SALT:"fixture-only-isolated-example-at-least-32",JOURNEY_ENABLE_OUTBOUND:"true",
  RESEND_API_KEY:"must-not-be-used"};
let asanaPosts=0;
let task;

const realFetch=globalThis.fetch;
globalThis.fetch=async(url,opts)=>{
  const u=new URL(url);
  if(u.host==="challenges.cloudflare.com"){
    const action=opts.body.get("response")==="wrong-action"?"wrong":"project_request";
    return Response.json({success:true,hostname:new URL(origin).hostname,action});
  }
  assert.equal(u.origin,"https://app.asana.com","No invoicing or email provider calls");
  if(opts.method==="POST"){
    asanaPosts++;
    task={...JSON.parse(opts.body).data,gid:"222222"};
    throw new Error("Provider response lost");
  }
  assert.match(u.pathname,/^\/api\/1\.0\/projects\/1221188616871208\/tasks$/);
  return Response.json({data:[task]});
};
const body=buildNativeIntakeRequest({name:"Fictional requester",email:"request@example.test",
  submissionKey:"a2345678-1234-4234-8234-123456789012",turnstileToken:"valid",
  services:[{id:"design-request",name:"Custom Design Request",quantity:1}],addOns:[],notes:"Project type: Corporate\nWebsite pages: 11\nFixture note: lavender lighthouse"});
const send=(overrides={},source=origin)=>worker.fetch(new Request(endpoint,{method:"POST",
  headers:{Origin:source,"Content-Type":"application/json"},body:JSON.stringify({...body,...overrides})}),env);
const advance=()=>db.exec("UPDATE journey_access_attempts SET next_allowed_at='2000-01-01T00:00:00.000Z'");
try{
  const preflight=await worker.fetch(new Request(endpoint,{method:"OPTIONS",headers:{Origin:origin,"Access-Control-Request-Method":"POST"}}),env);
  assert.equal(preflight.status,204);
  assert.equal(preflight.headers.get("Access-Control-Allow-Origin"),origin);
  assert.equal((await send({},"https://other.example")).status,403);
  assert.equal((await send({turnstileToken:"wrong-action"})).status,403);
  assert.equal((await worker.fetch(new Request(api+"/__private/agreement-forms"),env)).status,404);
  assert.equal((await worker.fetch(new Request("https://journey-request-check.scruffybuttdigitaldesigns.com/__private/live-request-review?po=SBDD-2026-2345678"),env)).status,403);
  advance();
  const first=await send();
  assert.equal(first.status,503);
  const pending=await first.json();
  assert.equal(pending.received,false);
  assert.match(pending.purchaseOrder,/^SBDD-20[0-9]{2}-[1-9][0-9]{6}$/);
  assert.deepEqual(task.memberships,[{project:"1221188616871208",section:"1221188403998553"}]);
  assert.match(task.notes,/__private\/live-request-review/);
  assert.doesNotMatch(task.notes,/request@example|Fictional requester/);
  advance();
  const second=await send();
  assert.equal(second.status,202);
  assert.deepEqual(await second.json(),{received:true,purchaseOrder:pending.purchaseOrder});
  assert.equal(asanaPosts,1);
  const rows=db.prepare("SELECT asana_task_gid,description FROM journey_orders").all();
  assert.equal(rows.length,1);
  assert.equal(rows[0].asana_task_gid,"222222");
  assert.match(rows[0].description,/Project type: Corporate\nWebsite pages: 11\nFixture note: lavender lighthouse/);
  advance();
  assert.equal((await send({name:"Changed request"})).status,409);
}finally{globalThis.fetch=realFetch;db.close();}
