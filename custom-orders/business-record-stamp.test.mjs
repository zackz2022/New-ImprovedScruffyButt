import assert from "node:assert/strict";
import {webcrypto} from "node:crypto";
import {PDFDocument} from "pdf-lib";
import {applyAgreementRecordStamp,validateBusinessAgreementRecord} from "./business-record-stamp.mjs";
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const record={
 purchaseOrder:"SBDD-2026-AB12CD34",revision:3,
 businessName:"Scruffy Butt Digital Designs",businessStructure:"sole proprietorship",
 businessContactName:"Business Owner",businessEmail:"office@example.test",
 businessWebsite:"https://www.scruffybuttdigitaldesigns.com",
 businessCityState:"Pensacola, FL",einMasked:"**-***1234",
 initialRequestAt:"2026-12-01T12:00:00Z",approvedAt:"2026-12-03T12:00:00Z"
};
assert.equal(validateBusinessAgreementRecord(record).businessName,"Scruffy Butt Digital Designs");
const doc=await PDFDocument.create();doc.addPage([612,792]);
const bytes=new Uint8Array(await doc.save());
const draft=await applyAgreementRecordStamp({pdfBytes:bytes,record,stage:"prepared"});
assert.equal(draft.stage,"prepared");
const signed=await applyAgreementRecordStamp({pdfBytes:bytes,record,stage:"signed",
 signedAt:"2026-12-04T11:00:00Z",reviewedSignature:true});
assert.equal(signed.finishedAt,null);
const finished=await applyAgreementRecordStamp({pdfBytes:bytes,record,stage:"completed",
 signedAt:"2026-12-04T11:00:00Z",reviewedSignature:true,
 completedAt:"2026-12-05T12:00:00Z",verifiedCompletion:true});
assert.equal(finished.finishedAt,"2026-12-05T12:00:00Z");
assert.equal((await PDFDocument.load(finished.pdf)).getPageCount(),2);
await assert.rejects(applyAgreementRecordStamp({pdfBytes:bytes,record,stage:"completed",
 signedAt:"2026-12-04T11:00:00Z",reviewedSignature:true,
 completedAt:"2026-12-05T12:00:00Z"}),/verified closeout/);
await assert.rejects(applyAgreementRecordStamp({pdfBytes:bytes,record,stage:"signed",
 signedAt:"2026-12-04T11:00:00Z"}),/Signed record verification/);
assert.throws(()=>validateBusinessAgreementRecord({...record,einMasked:"12-3456789"}),
 /Invalid owner-approved agreement business identity/);
console.log("Business record data and verified signed/final stamps passed");
