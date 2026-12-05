// INTERNAL ONLY. This adapter connects the protected review handler
// to immutable owner-approved D1 document storage. Do not mount on the
// public Worker before the invite-bound session bootstrap is completed.
import {handlePrivateAgreementReview} from "./agreement-review-route.mjs";
import {loadOwnerApprovedDocuments} from "./approved-documents.mjs";

export async function reviewFromPrivateDatabase(request,env,authenticatedContext) {
  if (!env?.ORDERS) return new Response("Private order database unavailable.",{status:503});
  return handlePrivateAgreementReview(request,env,authenticatedContext,
    inviteId=>loadOwnerApprovedDocuments(env.ORDERS,inviteId));
}
