// PRIVATE STAGING: archive ONE consolidated final record for one order.
// Owner review and fresh PayPal settlement are mandatory server-side gates.
// No public route, scheduler, or provider call is implemented here.
import {buildConsolidatedProjectRecord} from "./master-project-pdf.mjs";
import {sha256Hex} from "./signature-records.mjs";
import {applyAgreementRecordStamp} from "./business-record-stamp.mjs";

const UUID=/^[a-f0-9-]{36}$/i;
export async function archiveFinalMasterRecord({
  db,r2,inviteId,verifiedDocuments,verifyFinalSettlement,now=new Date()
}){
  if(!db||!r2||typeof r2.head!=="function"||typeof r2.put!=="function"||
     !UUID.test(inviteId||"")||typeof verifyFinalSettlement!=="function"||
     !(now instanceof Date)||!Number.isFinite(now.getTime()))
    throw new TypeError("Private final archive dependencies required");
  // Owner-reviewed signed source is mandatory.
  const row=await db.prepare(`
    SELECT s.source_id,s.revision,s.owner_reviewed_at,p.purchase_order,
      c.completed_at
    FROM custom_order_signature_records s
    JOIN custom_order_signature_invites i ON i.source=s.source
      AND i.source_id=s.source_id AND i.revision=s.revision
    JOIN custom_order_project_closeout c ON c.source=s.source
      AND c.source_id=s.source_id AND c.revision=s.revision
    JOIN custom_order_purchase_orders p ON p.source=s.source
      AND p.source_id=s.source_id
    WHERE i.invite_id=? AND s.owner_reviewed_at IS NOT NULL
      AND c.completed_at IS NOT NULL
  `).bind(inviteId).first();
  if(!row||!row.owner_reviewed_at||!Number.isFinite(Date.parse(row.completed_at)))
    throw new Error("Verified project completion and owner review required");
  const settlement=await verifyFinalSettlement({
    sourceId:row.source_id,revision:row.revision,purchaseOrder:row.purchase_order
  });
  if(!settlement || settlement.verified!==true ||
     !["single","split"].includes(settlement.paymentMode) ||
     typeof settlement.finalizedAt!=="string" ||
     !Number.isFinite(Date.parse(settlement.finalizedAt)))
    throw new Error("Final payment is not independently verified");
  // Bind every receipt in the PDF to transaction IDs independently verified
  // by the private PayPal settlement verifier, not browser-supplied flags.
  const receiptIds=settlement.paymentMode==="split"
    ? [verifiedDocuments?.initialPaymentReceipt?.transactionId,
       verifiedDocuments?.finalPaymentReceipt?.transactionId]
    : [verifiedDocuments?.finalPaymentReceipt?.transactionId];
  if(!Array.isArray(settlement.verifiedTransactionIds) ||
     settlement.verifiedTransactionIds.length!==receiptIds.length ||
     receiptIds.some(x=>typeof x!=="string"||
       !settlement.verifiedTransactionIds.includes(x)) ||
     new Set(receiptIds).size!==receiptIds.length)
    throw new Error("Verified payment transactions do not match receipt documents");
  const packet=await buildConsolidatedProjectRecord({
    ...verifiedDocuments,purchaseOrder:row.purchase_order,
    revision:row.revision,paymentMode:settlement.paymentMode,
    finalPaymentVerified:true,ownerReviewCompletedAt:row.owner_reviewed_at,
    generatedAt:row.completed_at
  });
  // Final stamp requires authoritative owner review and verified closeout.
  // Keep the source packet unchanged; the stamped master is a separate copy.
  const finalPdf=await applyAgreementRecordStamp({
    pdfBytes:packet.pdf,record:verifiedDocuments?.businessRecord,
    stage:"completed",signedAt:verifiedDocuments?.signedAt,
    completedAt:row.completed_at,reviewedSignature:true,
    verifiedCompletion:true
  });
  const hashedSource=await sha256Hex("sbdd-master-v1:"+row.source_id);
  const objectKey=`orders/${hashedSource}/v${row.revision}/master-project-record/${finalPdf.sha256}.pdf`;
  const existing=await r2.head(objectKey);
  if(existing){
    if(existing.size!==finalPdf.pdf.length ||
       existing.customMetadata?.sha256!==finalPdf.sha256)
      throw new Error("Master archive object mismatch");
  } else {
    await r2.put(objectKey,finalPdf.pdf,{
      httpMetadata:{contentType:"application/pdf"},
      customMetadata:{sha256:finalPdf.sha256,kind:"master-project-record",
        revision:String(row.revision)}
    });
    const verify=await r2.head(objectKey);
    if(!verify||verify.size!==finalPdf.pdf.length||
       verify.customMetadata?.sha256!==finalPdf.sha256)
      throw new Error("Master archive upload not confirmed");
  }
  const manifestJson=JSON.stringify(packet.componentHashes);
  // D1 batch ties the final master registry to the single backup job.
  // Existing conflicts are detected by a post-write check, never overwritten.
  await db.batch([
    db.prepare(`
      INSERT INTO custom_order_master_archive
      (source,source_id,revision,purchase_order,object_key,sha256,
       byte_length,component_manifest_json,finalized_at)
      VALUES ('tally-live',?,?,?,?,?,?,?,?)
      ON CONFLICT(source,source_id,revision) DO NOTHING
    `).bind(row.source_id,row.revision,row.purchase_order,objectKey,
      finalPdf.sha256,finalPdf.pdf.length,manifestJson,row.completed_at),
    db.prepare(`
      INSERT INTO custom_order_archive_items
      (source,source_id,revision,document_kind,object_key,sha256,
       byte_length,archived_at)
      SELECT source,source_id,revision,'master-project-record',object_key,
        sha256,byte_length,finalized_at
      FROM custom_order_master_archive WHERE source='tally-live'
        AND source_id=? AND revision=? AND sha256=?
      ON CONFLICT DO NOTHING
    `).bind(row.source_id,row.revision,finalPdf.sha256),
    db.prepare(`
      INSERT INTO custom_order_sync_jobs
      (source,source_id,revision,document_kind,destination,status)
      SELECT source,source_id,revision,document_kind,'google-drive','pending'
      FROM custom_order_archive_items WHERE source='tally-live'
        AND source_id=? AND revision=? AND document_kind='master-project-record'
        AND sha256=? ON CONFLICT DO NOTHING
    `).bind(row.source_id,row.revision,finalPdf.sha256),
    db.prepare(`
      INSERT INTO custom_order_sync_jobs
      (source,source_id,revision,document_kind,destination,status)
      SELECT source,source_id,revision,document_kind,'asana','pending'
      FROM custom_order_archive_items WHERE source='tally-live'
        AND source_id=? AND revision=? AND document_kind='master-project-record'
        AND sha256=? ON CONFLICT DO NOTHING
    `).bind(row.source_id,row.revision,finalPdf.sha256)
  ]);
  const saved=await db.prepare(`
    SELECT sha256,object_key,byte_length FROM custom_order_master_archive
    WHERE source='tally-live' AND source_id=? AND revision=?
  `).bind(row.source_id,row.revision).first();
  if(!saved||saved.sha256!==finalPdf.sha256||saved.object_key!==objectKey||
     saved.byte_length!==finalPdf.pdf.length)
    throw new Error("Master archive conflict; owner review required");
  return {purchaseOrder:row.purchase_order,revision:row.revision,
    sha256:finalPdf.sha256,pageCount:packet.pageCount+1,
    queuedForRestrictedDrive:true,status:"final-archive-queued"};
}
