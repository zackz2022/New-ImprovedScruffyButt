// INTERNAL-ONLY staging D1 adapter. Owner auth and PDF review MUST happen
// before saving; customer requests must never call saveApprovedDocuments.
// A saved set is immutable for that revision. Negotiate a new revision to
// change documents, price, included hours, or requested appendices.
import {approvedAgreementManifest} from "./agreement-manifest.mjs";
import {sha256Hex} from "./signature-records.mjs";

const UUID=/^[a-f0-9-]{36}$/i;
const LABEL=/^[\x20-\x7e]{1,90}$/;
const PO=/^SBDD-\d{4}-[A-Z0-9]{8}$/;
const MAX_DOCUMENT=1_500_000;
function bytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return null;
}
function asBlob(value) {
  const b=bytes(value);
  if (!b || b.length<5 || b.length>MAX_DOCUMENT ||
      new TextDecoder().decode(b.subarray(0,5))!=="%PDF-")
    throw new TypeError("Invalid approved PDF");
  return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);
}
function sourceRows(source,labels){
  const extras=source.extras||[];
  const inputs=[
    {kind:"sections-1-3",data:source.sections13},
    {kind:"section-4",data:source.section4},
    ...extras.map(e=>({kind:e.kind,data:e.bytes}))
  ];
  if(!Array.isArray(labels) || labels.length!==inputs.length ||
     inputs.length<2 || inputs.length>7 ||
     labels.some(x=>typeof x!=="string" || !LABEL.test(x) || x!==x.trim()))
    throw new TypeError("Invalid approved PDF labels");
  return inputs.map((v,index)=>({
    index,kind:v.kind,label:labels[index],blob:asBlob(v.data)
  }));
}
export async function saveOwnerApprovedDocuments(db,{sourceId,revision,
  ownerApprovedSource,documentLabels}) {
  if(!db || typeof sourceId!=="string" || !/^[A-Za-z0-9_-]{1,100}$/.test(sourceId) ||
     !Number.isSafeInteger(revision) || revision<1 || !ownerApprovedSource ||
     revision!==ownerApprovedSource.revision)
    throw new TypeError("Invalid owner-approved order");
  const rows=sourceRows(ownerApprovedSource,documentLabels);
  const approved=await approvedAgreementManifest(ownerApprovedSource);
  const po=ownerApprovedSource.purchaseOrder;
  if(!PO.test(po))throw new TypeError("Invalid purchase order");
  const statements=[db.prepare(`
    INSERT INTO custom_order_approved_document_sets
      (source,source_id,revision,purchase_order,approved_total_cents,
       included_hours,manifest_sha256,approved_at)
    SELECT 'tally-live',?,?,?,?,?,?,? FROM custom_order_lead_decisions AS d
    JOIN custom_order_purchase_orders AS p ON p.source=d.source AND p.source_id=d.source_id
    WHERE d.source='tally-live' AND d.source_id=? AND d.revision=?
      AND d.decision='approve' AND p.purchase_order=?
      AND d.revision=(SELECT MAX(revision) FROM custom_order_lead_decisions
       WHERE source=d.source AND source_id=d.source_id)
      AND NOT EXISTS (SELECT 1 FROM custom_order_signature_invites i
       WHERE i.source=d.source AND i.source_id=d.source_id AND i.revision=d.revision)
  `).bind(sourceId,revision,po,ownerApprovedSource.approvedTotalCents,
    ownerApprovedSource.includedHours,approved.hash,new Date().toISOString(),
    sourceId,revision,po)];
  for (const row of rows) {
    const digest=await sha256Hex(new Uint8Array(row.blob));
    statements.push(db.prepare(`
      INSERT INTO custom_order_approved_documents
      (source,source_id,revision,document_index,document_kind,document_label,sha256,pdf)
      VALUES ('tally-live',?,?,?,?,?,?,?)
    `).bind(sourceId,revision,row.index,row.kind,row.label,digest,row.blob));
  }
  // D1 batch is atomic. A rejected first insert must also prevent all
  // document rows through the foreign-key check (PRAGMA foreign_keys=ON).
  const results=await db.batch(statements);
  if(results[0]?.meta?.changes!==1 || results.slice(1).some(x=>x?.meta?.changes!==1))
    throw new Error("Approved documents were not filed; review private database state");
  return {purchaseOrder:po,revision,manifestSha256:approved.hash,documents:rows.length};
}

export async function loadOwnerApprovedDocuments(db,inviteId) {
  if(!db || !UUID.test(inviteId||""))throw new TypeError("Invalid private invitation");
  const set=await db.prepare(`
    SELECT a.source_id,a.revision,a.purchase_order,a.approved_total_cents,
      a.included_hours,a.manifest_sha256
    FROM custom_order_approved_document_sets a
    JOIN custom_order_signature_invites i ON i.source=a.source
      AND i.source_id=a.source_id AND i.revision=a.revision
    JOIN custom_order_lead_decisions d ON d.source=a.source
      AND d.source_id=a.source_id AND d.revision=a.revision
    WHERE i.invite_id=? AND i.consumed_at IS NULL AND i.revoked_at IS NULL
      AND i.expires_at>? AND d.decision='approve'
      AND a.manifest_sha256=i.agreement_sha256
      AND d.revision=(SELECT MAX(revision) FROM custom_order_lead_decisions
        WHERE source=d.source AND source_id=d.source_id)
  `).bind(inviteId,new Date().toISOString()).first();
  if(!set)return null;
  const {results}=await db.prepare(`
    SELECT document_index,document_kind,document_label,sha256,pdf
    FROM custom_order_approved_documents
    WHERE source='tally-live' AND source_id=? AND revision=?
    ORDER BY document_index
  `).bind(set.source_id,set.revision).all();
  if(!Array.isArray(results) || results.length<2 || results.length>7)
    throw new Error("Approved document set incomplete");
  const docs=[];
  for(let i=0;i<results.length;i++){
    const row=results[i];
    if(row.document_index!==i || !LABEL.test(row.document_label) ||
       !row.pdf || row.document_kind!==(
        i===0?"sections-1-3":i===1?"section-4":row.document_kind
       ))throw new Error("Approved document set malformed");
    const b=bytes(row.pdf);
    const blob=asBlob(b);
    if(await sha256Hex(new Uint8Array(blob))!==row.sha256)
      throw new Error("Approved PDF integrity failed");
    docs.push({label:row.document_label,kind:row.document_kind,bytes:new Uint8Array(blob)});
  }
  const source={
    purchaseOrder:set.purchase_order,revision:set.revision,
    approvedTotalCents:set.approved_total_cents,includedHours:set.included_hours,
    sections13:docs[0].bytes,section4:docs[1].bytes,
    extras:docs.slice(2).map(x=>({kind:x.kind,bytes:x.bytes}))
  };
  const check=await approvedAgreementManifest(source);
  if(check.hash!==set.manifest_sha256)throw new Error("Approved manifest integrity failed");
  return {purchaseOrder:source.purchaseOrder,revision:source.revision,
    source,documents:docs};
}
