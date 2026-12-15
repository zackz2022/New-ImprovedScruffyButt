import preview from "./project-journey/sandbox-tracking-preview.mjs";
import release from "./project-journey/project-journey-private-release.mjs";
const releaseHost="journey-request-check.scruffybuttdigitaldesigns.com";
export default {fetch(request,env,ctx){
 const u=new URL(request.url);
 if(u.hostname!==releaseHost)return preview.fetch(request,env,ctx);
 if (u.pathname!=="/__private/agreement-forms"||u.searchParams.get("flow")!=="request-rehearsal")
   return new Response(null,{status:404,headers:{"Cache-Control":"no-store","X-Robots-Tag":"noindex,nofollow"}});
 const c=JSON.parse(env.JOURNEY_RELEASE_CHECK_CONFIG);
 return release.fetch(request,{
  JOURNEY_REQUEST_REHEARSAL_ONLY:"true",
  JOURNEY_DB:env.JOURNEY_RELEASE_CHECK_DB,
  JOURNEY_ACCESS_AUD:c.aud,
  JOURNEY_ACCESS_ISS:env.JOURNEY_ACCESS_ISS,
  JOURNEY_RATE_LIMIT_SALT:env.JOURNEY_RELEASE_CHECK_SALT,
  JOURNEY_ALLOWED_ORIGIN:"https://"+releaseHost,
  JOURNEY_ALLOWED_OWNER_EMAIL:c.owner,
  JOURNEY_OWNER_EMAIL:c.owner,
  JOURNEY_WEBSITE_REQUEST_SITEKEY:c.sitekey,
  JOURNEY_WEBSITE_REQUEST_REHEARSAL_KEY:c.key,
  JOURNEY_WEBSITE_REQUEST_TURNSTILE_SECRET:env.JOURNEY_RELEASE_CHECK_TURNSTILE,
  JOURNEY_ENABLE_PRIVATE_TEST:"true",
  JOURNEY_ENABLE_SANDBOX_WEBSITE_REQUEST:"true",
  JOURNEY_ENABLE_INTAKE:"false",
  JOURNEY_ENABLE_ASANA:"false",
  JOURNEY_ENABLE_OUTBOUND:"false",
  JOURNEY_ENABLE_WEBHOOKS:"false",
  JOURNEY_PAYPAL_ENVIRONMENT:"sandbox",
  ASANA_PAT:env.ASANA_PAT,
  ASANA_INTAKE_PROJECT_GID:env.ASANA_INTAKE_PROJECT_GID,
  JOURNEY_ASANA_SMOKE_WORKSPACE_GID:env.JOURNEY_ASANA_SMOKE_WORKSPACE_GID,
  JOURNEY_ASANA_SMOKE_SECTION_GID:env.JOURNEY_ASANA_SMOKE_SECTION_GID,
  RESEND_API_KEY:env.RESEND_API_KEY,
  RESEND_FROM:env.RESEND_FROM
 },ctx);
}};
