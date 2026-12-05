// Staging-only server-side signed packet builder.
// Requires: npm install pdf-lib. Never call from the public GitHub Pages site.
// The caller MUST independently authenticate the signer, verify the current
// agreement revision and document hashes, and fetch approved PDFs privately.
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

const enc = new TextEncoder();
const money = cents => "$" + (cents / 100).toFixed(2);
const validText = (value, max = 150) => typeof value === "string" &&
  value.trim().length > 0 && value.length <= max && !/[\x00-\x08\x0e-\x1f]/.test(value);
const approvedName = text => validText(text, 100) && text === text.trim();
const sha256 = async bytes => [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
  .map(byte => byte.toString(16).padStart(2,"0")).join("");

function checkPayload(record) {
  if (!record || typeof record !== "object" ||
      !/^SBDD-\d{4}-[A-Z0-9]{8}$/.test(record.purchaseOrder ?? "") ||
      !Number.isSafeInteger(record.revision) || record.revision < 1 ||
      !approvedName(record.printedName) || !approvedName(record.customer) ||
      record.customer.toLowerCase() !== record.printedName.toLowerCase() ||
      record.electronicSignatureConsent !== true ||
      !Array.isArray(record.initials) || record.initials.length !== 4 ||
      record.initials.some(v => !validText(v?.section, 80) || !validText(v?.initials, 8)) ||
      !["yes","no"].includes(record.gallery) ||
      record.ai !== "yes" || !["yes","no"].includes(record.photos) ||
      !["review","decline"].includes(record.copyrightDecision) ||
      !["typed","drawn"].includes(record.signatureType) ||
      !validText(record.signature, 160000) ||
      !Number.isFinite(Date.parse(record.signedAt)) ||
      !Number.isSafeInteger(record.approvedTotalCents) || record.approvedTotalCents < 0 ||
      !Number.isSafeInteger(record.includedHours) || record.includedHours < 0 ||
      record.signatureType === "typed" && record.signature.toLowerCase() !== record.printedName.toLowerCase()) {
    throw new TypeError("Invalid approved signing record");
  }
  if (record.signatureType === "drawn" &&
      !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(record.signature)) {
    throw new TypeError("Invalid drawn signature");
  }
}
const clean = value => String(value).normalize("NFKD")
  .replace(/[^\x20-\x7e]/g,"?").slice(0,150);
const limitLine = (value, max=95) => clean(value).slice(0,max);

export async function createSignedAgreementPacket({
  approvedSections13Pdf, approvedSection4Pdf, approvedExtras = [],
  expectedSections13Sha256, expectedSection4Sha256, record
}) {
  checkPayload(record);
  if (!(approvedSections13Pdf instanceof Uint8Array) ||
      !(approvedSection4Pdf instanceof Uint8Array) ||
      approvedSections13Pdf.length > 8_000_000 || approvedSection4Pdf.length > 5_000_000 ||
      !Array.isArray(approvedExtras) || approvedExtras.length > 5 ||
      !/^[a-f0-9]{64}$/.test(expectedSections13Sha256 || "") ||
      !/^[a-f0-9]{64}$/.test(expectedSection4Sha256 || "")) {
    throw new TypeError("Missing or oversized approved agreement documents");
  }
  if (await sha256(approvedSections13Pdf) !== expectedSections13Sha256 ||
      await sha256(approvedSection4Pdf) !== expectedSection4Sha256) {
    throw new Error("Approved agreement hash mismatch");
  }
  const sourcePdf = await PDFDocument.create();
  const addDocument = async bytes => {
    const existing = await PDFDocument.load(bytes, { updateMetadata: false });
    if (existing.isEncrypted || existing.getPageCount() < 1 || existing.getPageCount() > 150)
      throw new Error("Unsupported agreement PDF");
    const pages = await sourcePdf.copyPages(existing, existing.getPageIndices());
    for (const page of pages) sourcePdf.addPage(page);
  };
  await addDocument(approvedSections13Pdf);
  await addDocument(approvedSection4Pdf);
  for (const extra of approvedExtras) {
    if (!(extra?.pdf instanceof Uint8Array) || extra.pdf.length > 5_000_000 ||
        !/^[a-f0-9]{64}$/.test(extra.sha256 || "") ||
        await sha256(extra.pdf) !== extra.sha256) throw new Error("Invalid extra agreement");
    await addDocument(extra.pdf);
  }

  const page = sourcePdf.addPage([612,792]);
  const regular = await sourcePdf.embedFont(StandardFonts.Helvetica);
  const bold = await sourcePdf.embedFont(StandardFonts.HelveticaBold);
  const italic = await sourcePdf.embedFont(StandardFonts.HelveticaOblique);
  const ink = rgb(0.13,0.10,0.13), gold = rgb(0.55,0.40,0.16);
  let y = 741;
  const line = (label,value,heading=false) => {
    const message = limitLine(label + (value===undefined ? "" : ": " + value), 100);
    const font = heading ? bold : regular;
    page.drawText(message,{x:48,y,size:heading?13:10,font,color:heading?gold:ink,maxWidth:515});
    y -= heading ? 27 : 20;
  };
  line("SCRUFFY BUTT DIGITAL DESIGNS",undefined,true);
  line("Electronic execution record",undefined,true);
  line("Purchase order",record.purchaseOrder);
  line("Agreement revision",String(record.revision));
  line("Customer",record.customer);
  line("Signed (UTC)",record.signedAt);
  line("Approved project amount",money(record.approvedTotalCents));
  line("Included hours",String(record.includedHours));
  line("Additional approved billable labor","$65/hour");
  y-=5;
  line("Policy initials",undefined,true);
  for (const item of record.initials) line(item.section,item.initials);
  y -= 5;
  line("Gallery authorization",record.gallery);
  line("AI use authorization",record.ai);
  line("Personal photo AI authorization",record.photos);
  line("Copyright assignment choice",record.copyrightDecision);
  line("Electronic signature consent","Accepted");
  y -= 10;
  line("Printed legal name",record.printedName);
  if (record.signatureType === "drawn") {
    const pngBytes=Uint8Array.from(atob(record.signature.split(",")[1]),c=>c.charCodeAt(0));
    if (pngBytes.length > 250000) throw new RangeError("Signature image too large");
    const image=await sourcePdf.embedPng(pngBytes);
    const scale=Math.min(250/image.width,70/image.height,1);
    page.drawImage(image,{x:48,y:y-45,width:image.width*scale,height:image.height*scale});
    y -= 90;
    line("Signature method","Drawn electronically");
  } else {
    page.drawText(limitLine(record.signature,55),{x:48,y:y-10,size:24,font:italic,color:ink});
    y -= 60;
    line("Signature method","Typed electronically");
  }
  page.drawText("Signed pages were assembled with the approved agreement PDFs.",{
    x:48,y:62,size:9,font:regular,color:ink,maxWidth:515
  });
  page.drawText("Identity, consent and document approval must be verified before filing.",{
    x:48,y:46,size:9,font:regular,color:ink,maxWidth:515
  });
  sourcePdf.setTitle("Signed agreement - "+record.purchaseOrder);
  sourcePdf.setSubject("Agreement revision "+record.revision+" - electronic execution");
  sourcePdf.setCreator("Scruffy Butt Digital Designs private signing workflow");
  const pdf = await sourcePdf.save({useObjectStreams:false});
  if (pdf.length>10_000_000) throw new RangeError("Signed packet exceeds storage limit");
  return {pdf:new Uint8Array(pdf),sha256:await sha256(pdf),pages:sourcePdf.getPageCount()};
}
