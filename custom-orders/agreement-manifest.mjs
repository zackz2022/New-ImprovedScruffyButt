// Internal staging: hash the EXACT document set shown to the signer.
// A manifest is bound to one PO, one approved revision and approved totals.
// Never derive these values from an unauthenticated browser request.
import { sha256Hex } from "./signature-records.mjs";

const HEX = /^[a-f0-9]{64}$/;
const PO = /^SBDD-\d{4}-[A-Z0-9]{8}$/;
const MAX_BYTES = 8_000_000;
const isBytes = v => v instanceof Uint8Array && v.length >= 5 && v.length <= MAX_BYTES &&
  new TextDecoder().decode(v.subarray(0, 5)) === "%PDF-";

export async function approvedAgreementManifest({purchaseOrder, revision, sections13, section4,
  extras = [], approvedTotalCents, includedHours}) {
  if (!PO.test(purchaseOrder || "") || !Number.isSafeInteger(revision) || revision < 1 ||
      !Number.isSafeInteger(approvedTotalCents) || approvedTotalCents < 0 ||
      !Number.isSafeInteger(includedHours) || includedHours < 0 || includedHours > 10000 ||
      !isBytes(sections13) || !isBytes(section4) ||
      !Array.isArray(extras) || extras.length > 5) {
    throw new TypeError("Invalid approved agreement source set");
  }
  const documents = [
    {kind:"sections-1-3",bytes:sections13},
    {kind:"section-4",bytes:section4}
  ];
  for (const extra of extras) {
    if (!extra || !["nda","copyright-transfer","other-approved"].includes(extra.kind) ||
        !isBytes(extra.bytes)) throw new TypeError("Invalid approved appendix");
    documents.push({kind:extra.kind,bytes:extra.bytes});
  }
  const entries = [];
  for (const doc of documents) {
    entries.push(Object.freeze({kind:doc.kind,sha256:await sha256Hex(doc.bytes),length:doc.bytes.length}));
  }
  const manifest = Object.freeze({
    schema:"sbdd-agreement-manifest-v1",purchaseOrder,revision,
    approvedTotalCents,includedHours,documents:Object.freeze(entries)
  });
  const hash=await sha256Hex(JSON.stringify(manifest));
  if (!HEX.test(hash)) throw new Error("Manifest hashing failed");
  return {manifest,hash};
}

export function assertManifestMatches(inviteHash, payload, approved) {
  if (!HEX.test(inviteHash || "") || inviteHash !== approved?.hash ||
      payload?.agreementSha256 !== inviteHash ||
      payload?.purchaseOrder !== approved?.manifest?.purchaseOrder ||
      payload?.revision !== approved?.manifest?.revision ||
      payload?.approvedTotalCents !== approved?.manifest?.approvedTotalCents ||
      payload?.includedHours !== approved?.manifest?.includedHours) {
    throw new Error("Signed document or approved terms do not match invitation");
  }
  return true;
}
