// Small, dependency-free PDF for OWNER-ONLY order/invoice summaries.
// This is NOT the legally signed Sections 1-4 agreement packet.
const encoder = new TextEncoder();
const isCents = n => Number.isSafeInteger(n) && n >= 0;
const money = n => "$" + (n / 100).toFixed(2);
const ascii = x => String(x ?? "").normalize("NFKD")
  .replace(/[^\x20-\x7E]/g, "?").replace(/\s+/g, " ").trim();
function pdfLiteral(str) {
  return "(" + ascii(str).replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(").replace(/\)/g, "\\)") + ")";
}
function requireText(name, value, limit = 150) {
  if (typeof value !== "string" || !value.trim() || value.length > limit)
    throw new TypeError("Invalid " + name);
  return value;
}
/** Creates an invoice snapshot from owner-approved order data and verified
 * server-side PayPal receipts. Never pass browser-claimed payment values.
 * Supports one US-letter page with intentionally bounded, ASCII-only entries.
 */
export function buildOwnerInvoicePdf(data) {
  if (!data || typeof data !== "object") throw new TypeError("Invoice is required");
  const po = requireText("purchase order", data.purchaseOrder, 50);
  if (!/^SBDD-\d{4}-[A-Za-z0-9]{8}$/.test(po)) throw new TypeError("Invalid purchase order");
  if (!Number.isSafeInteger(data.revision) || data.revision < 1) throw new TypeError("Invalid revision");
  if (!isCents(data.totalCents) || !isCents(data.verifiedUpfrontCents) ||
      !isCents(data.verifiedFinalCents)) throw new TypeError("Invalid invoice totals");
  if (!["Paid","Balance Due","Unpaid","Final Payment Pending"].includes(data.status))
    throw new TypeError("Invalid payment status");
  if (data.verifiedUpfrontCents + data.verifiedFinalCents > Number.MAX_SAFE_INTEGER)
    throw new RangeError("Payment total overflow");
  const paid = data.verifiedUpfrontCents + data.verifiedFinalCents;
  const balance = Math.max(0, data.totalCents - paid);
  const expected = balance === 0 ? "Paid" : paid === 0 ? "Unpaid" :
    data.finalPaymentPending ? "Final Payment Pending" : "Balance Due";
  if (data.status !== expected) throw new TypeError("Inconsistent payment status");
  const printedAt = requireText("generated date", data.generatedAt, 50);
  if (!Number.isFinite(Date.parse(printedAt))) throw new TypeError("Invalid generated date");
  const upfrontId = data.upfrontInvoiceId ? requireText("PayPal upfront invoice",data.upfrontInvoiceId,80) : "Not registered";
  const finalId = data.finalInvoiceId ? requireText("PayPal final invoice",data.finalInvoiceId,80) : "Not registered";
  if (data.verifiedUpfrontCents && upfrontId === "Not registered" ||
      data.verifiedFinalCents && finalId === "Not registered") throw new TypeError("Unlinked payment");
  const text = [
    "SCRUFFY BUTT DIGITAL DESIGNS",
    "PRIVATE OWNER INVOICE SUMMARY - PAYPAL SANDBOX",
    "",
    "Purchase order: " + po,
    "Approved agreement revision: " + data.revision,
    "Generated: " + printedAt,
    "",
    "Approved project total: " + money(data.totalCents),
    "Verified upfront payment credit: " + money(data.verifiedUpfrontCents),
    "Verified final payment credit: " + money(data.verifiedFinalCents),
    "Total verified payment credit: " + money(paid),
    "Remaining balance: " + money(balance),
    "Payment status: " + data.status,
    "",
    "PayPal upfront invoice: " + upfrontId,
    "PayPal final invoice: " + finalId,
    "",
    "Payment details are subject to fresh PayPal verification.",
    "This summary is not an agreement, signature certificate,",
    "proof of legal transfer, or a receipt for an unverified payment."
  ];
  if (data.agreementVerifiedAt) {
    const verifiedAt = requireText("agreement verification",data.agreementVerifiedAt,50);
    if (!Number.isFinite(Date.parse(verifiedAt))) throw new TypeError("Invalid agreement verification");
    text.splice(6,0,"Agreement owner review: " + verifiedAt);
  }
  if (text.some(line => ascii(line).length > 115)) throw new RangeError("PDF line too long");
  const draw = ["BT","/F1 10 Tf","45 735 Td","14 TL"];
  for (const line of text) draw.push(pdfLiteral(line)+" Tj","T*");
  draw.push("ET");
  const stream = draw.join("\n")+"\n";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Length "+encoder.encode(stream).length+" >>\nstream\n"+stream+"endstream"
  ];
  let doc="%PDF-1.4\n",offsets=[0];
  for(let i=0;i<objects.length;i++){
    offsets.push(encoder.encode(doc).length);
    doc+=(i+1)+" 0 obj\n"+objects[i]+"\nendobj\n";
  }
  const xref=encoder.encode(doc).length;
  doc+="xref\n0 "+(objects.length+1)+"\n0000000000 65535 f \n";
  for(const offset of offsets.slice(1))doc+=String(offset).padStart(10,"0")+" 00000 n \n";
  doc+="trailer\n<< /Root 1 0 R /Size "+(objects.length+1)+" >>\nstartxref\n"+xref+"\n%%EOF\n";
  return encoder.encode(doc);
}
