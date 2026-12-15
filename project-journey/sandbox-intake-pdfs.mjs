import pdf from "./vendor/pdf-lib.worker.mjs";
const titles = {
  "customer-agreement": "Customer Agreement (Sections 1–3)",
  "liability-acknowledgment": "Liability Acknowledgment"
};
export const intakeKinds = Object.keys(titles);
export const intakeConsent = "I have reviewed both fictional documents and adopt my typed name as my sandbox test signature. This is not a real agreement.";
export function cleanIntakeName(value) {
  const name = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  return /^[\p{L}\p{M}][\p{L}\p{M} .’'-]{0,79}$/u.test(name) ? name : null;
}
export function intakePacket(po, rows, description) {
  if (!/^SBDD-20\d{2}-\d{7}$/.test(po) || rows.length !== 2 ||
      !intakeKinds.every(kind => rows.some(row => row.template_id === kind && row.revision === 1)))
    return null;
  let customer, liability;
  try {
    customer = JSON.parse(rows.find(row => row.template_id === intakeKinds[0]).values_json);
    liability = JSON.parse(rows.find(row => row.template_id === intakeKinds[1]).values_json);
  } catch { return null; }
  if (customer?.purchaseOrder !== po || liability?.purchaseOrder !== po ||
      customer.revision !== 1 || liability.revision !== 1) return null;
  // These are explicitly nonbinding rehearsal terms, not approved real-customer paperwork.
  const services = Array.isArray(customer.services) ? customer.services.map(s => String(s.name ?? "") + " x" + String(s.quantity ?? 1)).join(", ") : "";
  const project = typeof customer.projectDescription === "string" ? customer.projectDescription : description;
  return {po, revision:1, specs: intakeKinds.map(kind => ({
    kind, title:titles[kind], lines:[
      "SANDBOX TEST ONLY — NOT A LEGAL AGREEMENT",
      "Purchase order: " + po + " | Intake revision: 1",
      "Project: " + (project || "Fictional design project"),
      ...(kind === "customer-agreement" ? [
        "1. Services: " + (services || "Fictional design services"),
        "2. Fees: No live invoice, payment, or service is authorized by this test.",
        "3. Approval: This tests owner-first review and client acceptance of the same document revision."
      ] : [
        "This rehearses the client acknowledging the limitations of a fictional digital design project.",
        "The acknowledgment does not waive any actual rights or limit liability."
      ])
    ]
  }))};
}
export async function renderIntakePdf(spec, signers, hash) {
  const doc = await pdf.PDFDocument.create();
  const date = new Date(signers.at(-1)?.signed_at ?? "2000-01-01T00:00:00Z");
  doc.setCreationDate(date); doc.setModificationDate(date);
  doc.setTitle(spec.title + " | Sandbox");
  const font = await doc.embedFont(pdf.StandardFonts.Helvetica);
  const bold = await doc.embedFont(pdf.StandardFonts.HelveticaBold);
  let page = doc.addPage(), y = 775;
  function line(value, f = font, size = 11) {
    // Standard Helvetica is WinAnsi. Use visible code points if a name contains
    // unsupported glyphs rather than omitting or changing the signed name.
    const safe = Array.from(String(value), c => {
      try { f.encodeText(c); return c; } catch { return "[U+" + c.codePointAt(0).toString(16).toUpperCase() + "]"; }
    }).join("");
    let wrapped = "";
    const draw = row => {
      if (y < 52) { page = doc.addPage(); y = 775; }
      page.drawText(row, {x:45,y,font:f,size});
      y -= size + 6;
    };
    for (const c of safe) {
      if (wrapped && f.widthOfTextAtSize(wrapped+c,size) > 510) { draw(wrapped); wrapped = ""; }
      wrapped += c;
    }
    draw(wrapped);
  }
  line(spec.title, bold, 18);
  for (const value of spec.lines) line(value);
  line("Document packet SHA-256: " + hash);
  for (const signer of signers) {
    line((signer.role === "owner" ? "Sandbox owner" : "Sandbox client") + ": " + signer.signer_name, bold);
    line("Signed at (UTC): " + signer.signed_at);
    line(intakeConsent);
  }
  if (signers.length !== 2) line("DRAFT — NOT FULLY SIGNED", bold);
  return doc.save({useObjectStreams:false});
}
