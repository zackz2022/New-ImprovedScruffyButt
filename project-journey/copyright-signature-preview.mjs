export function bindCopyrightSignaturePreview(panel, currentDate = () => new Date(), onChange = () => {}) {
  const canvas = panel.querySelector("canvas");
  const date = panel.querySelector("input[type=date]");
  const clear = panel.querySelector("[data-clear]");
  const apply = panel.querySelector("[data-apply]");
  const status = panel.querySelector("[role=status]");
  const context = canvas.getContext("2d");
  if (!context) return;

  context.lineWidth = 3;
  context.lineCap = "round";
  context.strokeStyle = "#221824";
  let activePointer = null;
  let lastPoint;
  let strokeLength = 0;
  const point = event => {
    const bounds = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - bounds.left) * canvas.width / bounds.width,
      y: (event.clientY - bounds.top) * canvas.height / bounds.height
    };
  };

  canvas.addEventListener("pointerdown", event => {
    if (activePointer !== null || event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    activePointer = event.pointerId;
    lastPoint = point(event);
    apply.disabled = true;
  });
  canvas.addEventListener("pointermove", event => {
    if (event.pointerId !== activePointer) return;
    const next = point(event);
    strokeLength += Math.hypot(next.x - lastPoint.x, next.y - lastPoint.y);
    context.beginPath();
    context.moveTo(lastPoint.x, lastPoint.y);
    context.lineTo(next.x, next.y);
    context.stroke();
    lastPoint = next;
    if (date.value) {
      date.value = "";
      onChange();
    }
    status.textContent = "Drawing changed. Apply the signature to update the date.";
  });
  const finishStroke = event => {
    if (event.pointerId !== activePointer) return;
    activePointer = null;
    apply.disabled = strokeLength < 8;
  };
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"])
    canvas.addEventListener(type, finishStroke);

  clear.addEventListener("click", () => {
    context.clearRect(0, 0, canvas.width, canvas.height);
    activePointer = null;
    strokeLength = 0;
    apply.disabled = true;
    date.value = "";
    status.textContent = "Signature cleared.";
    onChange();
  });
  apply.addEventListener("click", () => {
    if (apply.disabled) return;
    const today = currentDate();
    const pad = value => String(value).padStart(2, "0");
    date.value = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
    status.textContent = "Signature and date applied to the preview.";
    onChange();
  });
}

export async function buildCopyrightPreviewPdf(library, template, fields, signatures, signingCopy = false) {
  const pdf = await library.PDFDocument.load(template, {updateMetadata:!signingCopy});
  const form = pdf.getForm();
  const font = await pdf.embedFont(library.StandardFonts.Helvetica);
  const page = pdf.getPages()[1];
  const { width, height } = page.getSize();
  // Pixel coordinates on page two of the pinned original copyright template.
  const roles = {
    owner: { box: [85, 465, 391, 489], date: "rights_holder_signed_date" },
    client: { box: [88, 543, 387, 569], date: "customer_signed_date" }
  };
  function fill(name, value) {
    const field = form.getTextField(name);
    field.setText(String(value));
    field.updateAppearances(font);
    if (name === "requested_services") {
      field.setFontSize(10);
      field.updateAppearances(font);
    }
  }

  for (const [name, value] of Object.entries(fields)) if (value) fill(name, value);
  for (const { role, image, strokes, date, name } of signatures) {
    const { box: [left, top, right, bottom], date: dateField } = roles[role];
    const availableWidth = (right - left) * width / 475;
    const availableHeight = (bottom - top) * height / 636;
    if (strokes) {
      const scale = Math.min(availableWidth / 640, availableHeight / 180);
      const x = left * width / 475 + (availableWidth - 640 * scale) / 2;
      const y = height - bottom * height / 636 + (availableHeight - 180 * scale) / 2;
      const pdfPoint = ([px, py]) => ({x: x + px * scale, y: y + (180 - py) * scale});
      for (const stroke of strokes) {
        for (let i = 1; i < stroke.length; i++) {
          page.drawLine({start: pdfPoint(stroke[i - 1]), end: pdfPoint(stroke[i]), thickness: 1});
        }
      }
      fill(role === "owner" ? "rights_holder_printed_name" : "customer_printed_name", name);
      fill(dateField, date);
      continue;
    }
    const ink = await pdf.embedPng(image);
    const size = ink.scaleToFit(availableWidth, availableHeight);
    page.drawImage(ink, {
      x: left * width / 475 + (availableWidth - size.width) / 2,
      y: height - bottom * height / 636 + (availableHeight - size.height) / 2,
      width: size.width,
      height: size.height
    });
    fill(dateField, date);
  }
  if (signingCopy) form.flatten({updateFieldAppearances:false});
  pdf.setTitle(signingCopy ? "Copyright Transfer Agreement — Sandbox Signing Copy" : "Copyright Transfer Agreement — Sandbox Preview");
  return pdf.save({ updateFieldAppearances: false });
}

export function copyrightPdfPreview(section, values, buildPdf) {
  const panels = Array.from(section.querySelectorAll("[data-signature-preview]"));
  const output = section.querySelector("[data-pdf-status]");
  const view = section.querySelector("[data-pdf-view]");
  const link = section.querySelector("[data-pdf-download]");
  let generation = 0;
  let template;
  let previewUrl;

  return async (includeUnsigned = false) => {
    const current = ++generation;
    view.hidden = link.hidden = true;
    view.removeAttribute("href");
    link.removeAttribute("href");
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = undefined;
    output.textContent = "Apply a signature to preview or download the PDF.";

    try {
      const signatures = panels.flatMap(panel => {
        const date = panel.querySelector("input[type=date]").value;
        return date ? [{ role: panel.dataset.signaturePreview, date,
          image: panel.querySelector("canvas").toDataURL("image/png") }] : [];
      });
      if (!signatures.length && !includeUnsigned) return;
      output.textContent = "Preparing your PDF preview…";
      if (!globalThis.PDFLib) throw Error("PDF engine unavailable");
      if (!template) {
        const response = await fetch(values.templateUrl, { redirect: "error" });
        if (!response.ok) throw Error("Template unavailable");
        template = await response.arrayBuffer();
      }
      const bytes = await buildPdf(globalThis.PDFLib, template, values.fields, signatures);
      if (current !== generation) return;
      previewUrl = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
      view.href = previewUrl;
      link.href = previewUrl;
      link.download = "copyright-transfer-" + values.purchaseOrder + "-preview.pdf";
      view.hidden = link.hidden = false;
      output.textContent = signatures.length
        ? "Your PDF preview is ready. The sandbox keeps the drawing in this browser."
        : "Your unsigned draft PDF is ready for review.";
    } catch {
      if (current === generation) output.textContent = "Couldn’t prepare the PDF preview. Apply the signature again to retry.";
    }
  };
}

export function bindCopyrightDraftApproval(button, status, url) {
  button.addEventListener("click", async () => {
    if (button.disabled) return;
    button.disabled = true;
    status.textContent = "Saving owner approval…";
    try {
      const reply = await fetch(url, {
        method: "POST", mode: "cors", credentials: "same-origin", redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision: "approve", csrf: button.dataset.csrf })
      });
      if (reply.status === 403 || reply.status === 409) {
        status.textContent = "The draft or session changed. Refresh the page and review the current revision.";
        return;
      }
      if (!reply.ok) throw Error("Approval unavailable");
      const result = await reply.json();
      if (result.approved !== true || !Number.isSafeInteger(result.revision)) throw Error("Approval was not confirmed");
      button.hidden = true;
      status.textContent = "Owner approval recorded for revision " + result.revision + ". The client signature is pending.";
    } catch {
      status.textContent = "Couldn’t confirm the approval. Try again or reload the page to check whether it was saved.";
    } finally {
      button.disabled = button.hidden;
    }
  });
}

export function renderCopyrightSignaturePreview(nonce, values) {
  const panels = [["owner", "Owner or authorized rights holder"], ["client", "Client"]];
  const data = JSON.stringify(values).replace(/</g, "\\u003c");
  const libraryUrl = values.templateUrl.replace("format=preview-template", "format=preview-engine").replace(/&/g, "&amp;");
  return `<section id="copyright-pdf-preview"><h2>Hand-drawn signature preview</h2>
    <p>Draw with a finger, stylus, or mouse. Apply a signature to add its date and prepare the PDF preview.</p>
    <button type="button" data-pdf-unsigned>Prepare unsigned draft PDF</button>
    ${panels.map(([id, name]) => `<fieldset data-signature-preview="${id}"><legend>${name}</legend>
      <canvas width="640" height="180" aria-label="${name} signature drawing area"></canvas>
      <label for="${id}-signature-date">Signature date</label>
      <input id="${id}-signature-date" type="date" readonly>
      <button type="button" data-clear>Clear drawing</button>
      <button type="button" data-apply disabled>Apply signature to preview</button>
      <p role="status"></p></fieldset>`).join("")}
    <p data-pdf-status role="status">Apply a signature to preview or download the PDF.</p>
    <a data-pdf-view target="_blank" rel="noopener" hidden>View PDF preview</a>
    <a data-pdf-download hidden>Download preview PDF</a>
    </section>
    <script nonce="${nonce}" src="${libraryUrl}"></script>
    <script nonce="${nonce}">
      const section = document.getElementById("copyright-pdf-preview");
      const update = (${copyrightPdfPreview})(section, ${data}, (${buildCopyrightPreviewPdf}));
      section.querySelector("[data-pdf-unsigned]").addEventListener("click", () => update(true));
      section.querySelectorAll("[data-signature-preview]").forEach(panel => (${bindCopyrightSignaturePreview})(panel, undefined, update));
      const approve = document.getElementById("copyright-draft-approve");
      if (approve) (${bindCopyrightDraftApproval})(approve, document.getElementById("copyright-approval-status"), location.href);
    </script>`;
}
