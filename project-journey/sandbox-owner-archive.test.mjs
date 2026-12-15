import test from "node:test";
import assert from "node:assert/strict";
import zip from "./vendor/zip-core.worker.mjs";
import {buildSandboxDeliveryArchive} from "./sandbox-delivery-archive.mjs";
import {makeSandboxOwnerArchive,restoreSandboxOwnerArchive,ownerArchiveHash,ownerArchiveNames} from "./sandbox-owner-archive.mjs";

const po="SBDD-2026-0000025", revision=1;
const bytes=text=>new TextEncoder().encode(text);
const copyright=bytes("%PDF-1.7\nFictional signed copyright"), media=bytes("<svg>Actual delivered bytes</svg>");
const code="a".repeat(43);
const original=[
  ["signed-copyright-agreement.pdf",copyright],
  ["Graphics/sandbox-project-graphic.svg",media]
];
const fixture=async()=>{
  const files=await Promise.all(original.map(async ([name,data])=>({name,sha256:await ownerArchiveHash(data)})));
  const customerArchive=await buildSandboxDeliveryArchive([...original,["manifest.json",bytes(JSON.stringify({
    purchaseOrder:po,revision,sandbox:true,files
  }))],["download-receipt.txt",bytes(code+"\n")]],po);
  const now="2026-12-14T22:54:00.000Z";
  const evidence={purchaseOrder:po,revision,invoiceId:"SANDBOX-TEST",customerArchiveSHA256:await ownerArchiveHash(customerArchive),
    downloadReceiptSHA256:await ownerArchiveHash(bytes(code)),deliveryNoticeDeliveredAt:now,downloadServedAt:now,
    openedAt:now,ownerNoticeDeliveredAt:now,completedAt:now};
  return {po,revision,customerArchive,copyright,customerAgreement:bytes("%PDF-1.7\nAgreement"),
    liability:bytes("%PDF-1.7\nWaiver"),invoice:bytes("%PDF-1.7\nInvoice"),receipt:bytes("%PDF-1.7\nReceipt"),evidence};
};

test("owner archive restores all eight source files and reuses identical bytes on replay",async ()=>{
  const src=await fixture();
  const archive=await makeSandboxOwnerArchive(src);
  const again=await makeSandboxOwnerArchive(src);
  assert.equal(await ownerArchiveHash(archive),await ownerArchiveHash(again));
  const restored=await restoreSandboxOwnerArchive(archive,po,revision);
  assert.deepEqual([...restored.components.keys()],ownerArchiveNames);
  assert.deepEqual(restored.components.get("Delivery/Graphics/sandbox-project-graphic.svg"),media);
  assert.deepEqual(restored.components.get("Delivery/original-customer-package.zip"),src.customerArchive);
  assert.deepEqual(restored.components.get("Financial/receipt.pdf"),src.receipt);
  await assert.rejects(()=>restoreSandboxOwnerArchive(archive,"SBDD-2026-0000024",revision));
  await assert.rejects(()=>restoreSandboxOwnerArchive(archive,po,2));
  await assert.rejects(()=>restoreSandboxOwnerArchive(src.customerArchive,po,revision));
});

test("rejects missing completion proof and a different copyright PDF",async ()=>{
  const src=await fixture();
  await assert.rejects(()=>makeSandboxOwnerArchive({...src,copyright:bytes("%PDF-1.7\nOther PO")}),/Source delivery bytes/);
  await assert.rejects(()=>makeSandboxOwnerArchive({...src,evidence:{...src.evidence,openedAt:null}}),/Incomplete delivery evidence/);
});

test("rejects a ZIP rebuilt with one modified source file and its original manifest",async ()=>{
  const src=await fixture();
  const archive=await makeSandboxOwnerArchive(src);
  const restored=await restoreSandboxOwnerArchive(archive,po,revision);
  const writer=new zip.ZipWriter(new zip.Uint8ArrayWriter(),{level:0,useWebWorkers:false});
  for(const [name,value] of restored.components)await writer.add(name,new zip.Uint8ArrayReader(
    name==="Financial/receipt.pdf"?bytes("%PDF-1.7\nDifferent receipt"):value));
  await writer.add("manifest.json",new zip.Uint8ArrayReader(bytes(JSON.stringify(restored.manifest))));
  const tampered=await writer.close();
  await assert.rejects(()=>restoreSandboxOwnerArchive(tampered,po,revision),/Restore digest mismatch/);
});
