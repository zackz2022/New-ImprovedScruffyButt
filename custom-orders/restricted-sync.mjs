// PRIVATE STAGING: provider boundary for owner-approved archival sync.
// There is deliberately no network code, scheduler, token storage, or public
// endpoint here. A later Worker must provide authenticated provider clients,
// access-scoped Drive folder ID and Asana project ID using environment secrets.
const KEY=/^orders\/[a-f0-9]{64}\/v[1-9][0-9]*\/(signed-agreement|final-invoice|payment-receipt|master-project-record)\/[a-f0-9]{64}\.pdf$/;
const PO=/^SBDD-\d{4}-[A-Z0-9]{8}$/;
const SHA=/^[a-f0-9]{64}$/;
function verifyJob(job) {
  if(!job || !KEY.test(job.objectKey||"") || !SHA.test(job.sha256||"") ||
     !PO.test(job.purchaseOrder||"") ||
     !Number.isSafeInteger(job.revision) || job.revision<1 ||
     !["signed-agreement","final-invoice","payment-receipt","master-project-record"].includes(job.kind))
    throw new TypeError("Invalid private archive sync job");
}
export async function planPrivateSync({job,privateBucket,drive,asana,driveFolderId,asanaProjectId}) {
  verifyJob(job);
  // One master backup per completed project. Component PDFs remain private
  // in R2; they are not individually copied to Drive or attached to Asana.
  if(job.kind!=="master-project-record")
    throw new Error("Only the completed master project PDF can be backed up");
  if(!privateBucket || typeof privateBucket.get!=="function" ||
     !drive || typeof drive.findByKey!=="function" || typeof drive.uploadRestrictedPdf!=="function" ||
     !asana || typeof asana.findByKey!=="function" || typeof asana.upsertStatus!=="function" ||
     typeof driveFolderId!=="string" || !/^[A-Za-z0-9_-]{10,200}$/.test(driveFolderId) ||
     typeof asanaProjectId!=="string" || !/^[0-9]{8,30}$/.test(asanaProjectId))
    throw new TypeError("Restricted provider integrations are not configured");
  const file=await privateBucket.get(job.objectKey);
  if(!file || typeof file.arrayBuffer!=="function")
    throw new Error("Private document missing");
  const bytes=new Uint8Array(await file.arrayBuffer());
  const digest=[...new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))]
    .map(n=>n.toString(16).padStart(2,"0")).join("");
  if(digest!==job.sha256 || file.customMetadata?.sha256!==digest)
    throw new Error("Private document integrity mismatch");
  // Stable idempotency keys are scoped to one approved PO, revision, kind.
  const key="sbdd/"+job.purchaseOrder+"/v"+job.revision+"/"+job.kind+"/"+digest;
  const existingDrive=await drive.findByKey({key,folderId:driveFolderId});
  const driveResult=existingDrive || await drive.uploadRestrictedPdf({
    key,folderId:driveFolderId,bytes,
    fileName:job.purchaseOrder+"-v"+job.revision+"-"+job.kind+".pdf",
    mimeType:"application/pdf",shareWithAnyone:false
  });
  if(!driveResult || typeof driveResult.id!=="string" || !driveResult.id)
    throw new Error("Restricted Drive backup unconfirmed");
  // Asana receives metadata, NOT signed PDF bytes, personal photos, signatures,
  // customer email addresses or shareable Google Drive links.
  const existingTask=await asana.findByKey({key,projectId:asanaProjectId});
  const task=await asana.upsertStatus({
    key,projectId:asanaProjectId,
    existingTaskId:existingTask?.id||null,
    title:job.purchaseOrder+" - "+job.kind+" archived",
    status:"Private document backed up",
    details:"Agreement revision "+job.revision+". Private document stored in restricted archive."
  });
  if(!task || typeof task.id!=="string" || !task.id)
    throw new Error("Asana project update unconfirmed");
  return {driveFileId:driveResult.id,asanaTaskId:task.id,sha256:digest};
}
