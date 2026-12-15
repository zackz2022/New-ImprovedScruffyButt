import fs from "node:fs";
export function adapt(s){
const replace=(from,to)=>{if(s.split(from).length!==2)throw Error("Release baseline moved: "+from.slice(0,70));s=s.replace(from,()=>to);};
replace('const requestRehearsalPath="/__private/agreement-forms";','const requestRehearsalPath="/__private/agreement-forms";\nconst productionRehearsalHost="journey-request-check.scruffybuttdigitaldesigns.com";');
replace('  if(url.hostname!==resendSandboxHost||env.JOURNEY_ENABLE_SANDBOX_WEBSITE_REQUEST!=="true"||','  const production=env.JOURNEY_REQUEST_REHEARSAL_ONLY==="true";\n  if(url.hostname!==(production?productionRehearsalHost:resendSandboxHost)||env.JOURNEY_ENABLE_SANDBOX_WEBSITE_REQUEST!=="true"||');
replace('  if(!await validOwnerAccessJwt(request,env))return invalid(403,request,env);\n  const key=env.JOURNEY_WEBSITE_REQUEST_REHEARSAL_KEY;',
'  if(!await validOwnerAccessJwt(request,env))return invalid(403,request,env);\n  if(production&&(!env.RESEND_API_KEY||!env.RESEND_FROM||!env.JOURNEY_OWNER_EMAIL||env.JOURNEY_OWNER_EMAIL!==env.JOURNEY_ALLOWED_OWNER_EMAIL||env.JOURNEY_SECOND_OWNER_EMAIL||env.JOURNEY_ENABLE_WEBHOOKS!=="false"))return response({message:"Owner-only Asana and Resend setup is incomplete."},503,request,env);\n  const key=env.JOURNEY_WEBSITE_REQUEST_REHEARSAL_KEY;');
replace('name:"Fictional website Request rehearsal",email:sandboxFixtureEmail,','name:production?"Fictional production Request rehearsal":"Fictional website Request rehearsal",email:sandboxFixtureEmail,');
replace('    return intake(request,env,data);','    return intake(request,env,data,production);');
replace("'<p>It does not reopen PO 25, send email, create an invoice or charge anything.</p>'+","(production?'<p>It sends one labeled test email to the owner only. It does not create an invoice, charge anything, or change the public site.</p>':'<p>It does not reopen PO 25, send email, create an invoice or charge anything.</p>')+");
replace('d.asanaLinked?"Asana linked":"Asana not yet linked")));','d.asanaLinked?"Asana linked":"Asana not yet linked")+(typeof d.ownerNoticeAccepted==="boolean"?(d.ownerNoticeAccepted?" · Owner email accepted":" · Owner email not yet verified"):"")));');
replace('async function intake(request,env,fixtureData) {','async function intake(request,env,fixtureData,productionRehearsal=false) {');
replace('TURNSTILE_EXPECTED_HOSTNAME:resendSandboxHost}:env;','TURNSTILE_EXPECTED_HOSTNAME:productionRehearsal?productionRehearsalHost:resendSandboxHost}:env;');
replace('const fingerprint=await sha((fixture?"isolated-website-rehearsal|":"")+key+"|"+email);','const fingerprint=await sha((productionRehearsal?"production-owner-request-rehearsal|":fixture?"isolated-website-rehearsal|":"")+key+"|"+email);');
replace('  if (!fixture && asanaTask && env.JOURNEY_ENABLE_OUTBOUND==="true" && env.RESEND_API_KEY && !order.owner_email_id) {',
'  if ((productionRehearsal||(!fixture&&env.JOURNEY_ENABLE_OUTBOUND==="true")) && asanaTask && env.RESEND_API_KEY && !order.owner_email_id) {');
replace('const emailId=await sendOwnerNotification(env,order);','const emailId=await sendOwnerNotification(productionRehearsal?{...env,JOURNEY_ENABLE_OUTBOUND:"true"}:env,order);');
replace('...(fixture?{asanaLinked:!!asanaTask,asanaTask:asanaTask??null}:{})','...(fixture?{asanaLinked:!!asanaTask,asanaTask:asanaTask??null}:{}),\n    ...(productionRehearsal?{ownerNoticeAccepted:!!(await loadOrder())?.owner_email_id}:{})');
replace('  const subject=startProjectSubject(order.purchase_order,simulate);','  const subject=(env.JOURNEY_REQUEST_REHEARSAL_ONLY==="true"?"[PRIVATE PRODUCTION REHEARSAL] ":"")+startProjectSubject(order.purchase_order,simulate);');
replace('  const html=(simulate?"<p>Fictional sandbox request.</p>":"<p>A new project request was received.</p>")+','  const html=(env.JOURNEY_REQUEST_REHEARSAL_ONLY==="true"?"<p>Fictional production Request rehearsal. No customer action.</p>":simulate?"<p>Fictional sandbox request.</p>":"<p>A new project request was received.</p>")+');
replace('    // Provider endpoints bypass browser Origin checks but require authenticated signatures.',
'    if(env.JOURNEY_REQUEST_REHEARSAL_ONLY==="true"){\n      if(url.hostname!==productionRehearsalHost||url.pathname!==requestRehearsalPath||url.searchParams.get("flow")!=="request-rehearsal")return invalid(404,request,env);\n      try{return await sandboxWebsiteRequest(request,env,url);}catch{return invalid(503,request,env);}\n    }\n    // Provider endpoints bypass browser Origin checks but require authenticated signatures.');
return s;
}
