// PRIVATE STAGING ONLY: archive an owner-reviewed signed agreement in R2.
// This module does not create a public route or call external providers.
// The R2 bucket MUST remain private, without public URL/custom domain access.
import {sha256Hex} from "./signature-records.mjs";

const KINDS=new Set(["signed-agreement"]);
const UUID=/^[a-f0-9-]{36}$/i;
const validDigest=x=>typeof x==="string" && /^[a-f0-9]{64}$/.test(x);
const toBytes=x=>x instanceof Uint8Array?x:
  x instanceof ArrayBuffer?new Uint8Array(x):null;
function verifyPdf(b) {
  if(!b || b.byteLength<5 || b.byteLength>10_000_000 ||
    new TextDecoder().decode(b.subarray(0,5))!=="%PDF-")
    throw new TypeError("Invalid private signed agreement PDF");
}
export async function archiveReviewedSignedAgreement({db,r2,inviteId,now=new Date()}) {
  if(!db || !r2 || typeof r2.head!=="function" ||
    typeof r2.put!=="function" || !UUID.test(inviteId||"") ||
    !(now instanceof Date) || !Number.isFinite(now.getTime()))
    throw new TypeError("Private archive dependencies required");
  const record=await db.prepare(`
    SELECT s.source_id,s.revision,s.pdf_sha256,s.signed_pdf,s.owner_reviewed_at
    FROM custom_order_signature_records s
    JOIN custom_order_signature_invites i ON i.source=s.source
      AND i.source_id=s.source_id AND i.revision=s.revision
    WHERE i.invite_id=? AND s.owner_reviewed_at IS NOT NULL
      AND s.signed_pdf IS NOT NULL
  `).bind(inviteId).first();
  if(!record || !validDigest(record.pdf_sha256))
    throw new Error("Owner-reviewed signed document is not ready to archive");
  const bytes=toBytes(record.signed_pdf);
  verifyPdf(bytes);
  const actual=await sha256Hex(bytes);
  if(actual!==record.pdf_sha256)throw new Error("Signed PDF hash mismatch");
  const sourceDigest=await sha256Hex("sbdd-archive-source-v1:"+record.source_id);
  const kind="signed-agreement";
  if(!KINDS.has(kind) || !Number.isSafeInteger(record.revision) || record.revision<1)
    throw new TypeError("Invalid archive record");
  const objectKey=`orders/${sourceDigest}/v${record.revision}/${kind}/${actual}.pdf`;
  const existing=await r2.head(objectKey);
  if(existing) {
    // Do not overwrite any existing object: require a matching length and hash.
    if(existing.size!==bytes.byteLength ||
       existing.customMetadata?.sha256!==actual)
      throw new Error("Existing archive object has unexpected integrity metadata");
  } else {
    await r2.put(objectKey,bytes,{
      httpMetadata:{contentType:"application/pdf"},
      customMetadata:{sha256:actual,kind,revision:String(record.revision)}
    });
    const persisted=await r2.head(objectKey);
    if(!persisted || persisted.size!==bytes.byteLength ||
       persisted.customMetadata?.sha256!==actual)
      throw new Error("Private R2 archive write not verified");
  }
  const archivedAt=now.toISOString();
  // D1 metadata and outbox insert are transactional. R2 is not part of a D1
  // transaction; a retry reuses the same content-addressed key.
  const result=await db.batch([
    db.prepare(`
      INSERT INTO custom_order_archive_items
      (source,source_id,revision,document_kind,object_key,sha256,byte_length,archived_at)
      VALUES ('tally-live',?,?,?,?,?,?,?)
      ON CONFLICT(source,source_id,revision,document_kind) DO NOTHING
    `).bind(record.source_id,record.revision,kind,objectKey,
      actual,bytes.byteLength,archivedAt),
    db.prepare(`
      INSERT INTO custom_order_sync_jobs
      (source,source_id,revision,document_kind,destination,status)
      SELECT source,source_id,revision,document_kind,'google-drive','pending'
      FROM custom_order_archive_items
      WHERE source='tally-live' AND source_id=? AND revision=?
        AND document_kind=? AND object_key=? AND sha256=?
      ON CONFLICT DO NOTHING
    `).bind(record.source_id,record.revision,kind,objectKey,actual),
    db.prepare(`
      INSERT INTO custom_order_sync_jobs
      (source,source_id,revision,document_kind,destination,status)
      SELECT source,source_id,revision,document_kind,'asana','pending'
      FROM custom_order_archive_items
      WHERE source='tally-live' AND source_id=? AND revision=?
        AND document_kind=? AND object_key=? AND sha256=?
      ON CONFLICT DO NOTHING
    `).bind(record.source_id,record.revision,kind,objectKey,actual)
  ]);
  const saved=await db.prepare(`
    SELECT object_key,sha256,byte_length FROM custom_order_archive_items
    WHERE source='tally-live' AND source_id=? AND revision=? AND document_kind=?
  `).bind(record.source_id,record.revision,kind).first();
  if(!saved || saved.object_key!==objectKey ||
     saved.sha256!==actual || saved.byte_length!==bytes.byteLength)
    throw new Error("R2 archive registry conflict; manual review required");
  return Object.freeze({archived:true,kind,sha256:actual,
    documentLength:bytes.byteLength,queuedDestinations:["google-drive","asana"]});
}
