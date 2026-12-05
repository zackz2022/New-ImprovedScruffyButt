// STAGING-ONLY bridge. Invoke AFTER trusted recipient authentication, CSRF,
// expiry/replay checks and an owner-approved PO/revision lookup. This is not
// itself an HTTP endpoint and does not store personal data or send emails.
import { approvedAgreementManifest, assertManifestMatches } from "./agreement-manifest.mjs";
import { validateSigningPayload } from "./signature-records.mjs";
import { createSignedAgreementPacket } from "./signed-packet.mjs";

export async function assembleAuthenticatedPacket({
  invitedManifestSha256, payload, ownerApprovedDocuments, now = new Date()
}) {
  validateSigningPayload(payload);
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new TypeError("Invalid server time");
  if (!ownerApprovedDocuments || typeof ownerApprovedDocuments !== "object")
    throw new TypeError("Approved documents are required");
  const { sections13, section4, extras = [], purchaseOrder, revision,
    approvedTotalCents, includedHours } = ownerApprovedDocuments;
  const approved = await approvedAgreementManifest({
    sections13, section4, extras, purchaseOrder, revision, approvedTotalCents, includedHours
  });
  assertManifestMatches(invitedManifestSha256, payload, approved);
  const record = {
    ...payload,
    purchaseOrder, revision, approvedTotalCents, includedHours,
    // A browser-supplied signing timestamp is never authoritative.
    signedAt: now.toISOString()
  };
  const result = await createSignedAgreementPacket({
    approvedSections13Pdf:sections13,
    approvedSection4Pdf:section4,
    approvedExtras:extras.map((extra,index) => ({
      pdf:extra.bytes,
      sha256:approved.manifest.documents[index+2].sha256
    })),
    expectedSections13Sha256:approved.manifest.documents[0].sha256,
    expectedSection4Sha256:approved.manifest.documents[1].sha256,
    record
  });
  return { ...result, record, manifestSha256:approved.hash };
}
