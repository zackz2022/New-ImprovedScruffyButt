import assert from "node:assert/strict";
import {finalizeVerifiedCustomerSignature} from "./finalize-signature.mjs";

const fakeDb={prepare(){throw new Error("Database should not be reached");}};
const base={
 db:fakeDb,inviteId:"00000000-0000-4000-8000-000000000000",
 token:"a".repeat(64),emailSessionToken:"b".repeat(64),authenticatedEmail:"jamie@example.test",
 payload:{},ownerApprovedDocuments:{}
};
await assert.rejects(
  finalizeVerifiedCustomerSignature({...base,authenticatedEmail:"not-an-email"}),
  /Authenticated signing session required/
);
await assert.rejects(
  finalizeVerifiedCustomerSignature({...base,token:"invalid"}),
  /Authenticated signing session required/
);
await assert.rejects(
  finalizeVerifiedCustomerSignature({...base,emailSessionToken:"bad"}),
  /Authenticated signing session required/
);
await assert.rejects(
  finalizeVerifiedCustomerSignature(base),
  /Invalid signature payload/
);
console.log("Signature finalization rejects invalid identity, tokens and payloads");
