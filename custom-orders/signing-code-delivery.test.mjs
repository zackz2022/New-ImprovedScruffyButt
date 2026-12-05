import assert from "node:assert/strict";
import {sendSandboxSigningCode} from "./signing-code-delivery.mjs";

await assert.rejects(
  sendSandboxSigningCode({}, {inviteId:"00000000-0000-4000-8000-000000000000"}),
  /not configured/
);
await assert.rejects(
  sendSandboxSigningCode({
    ORDERS:{prepare(){throw Error("Database should not run");}},
    RESEND_API_KEY:"placeholder",
    SIGNING_CODE_HMAC_SECRET:"a".repeat(40),
    SIGNING_EMAIL_SANDBOX_ENABLED:"true",
    RESEND_TEST_RECIPIENT:"customer@example.com",
    RESEND_PROJECT_FROM:"business@example.com"
  },{inviteId:"00000000-0000-4000-8000-000000000000"}),
  /Restricted Resend test recipient/
);
console.log("Signing email delivery fails closed outside the restricted sandbox");
