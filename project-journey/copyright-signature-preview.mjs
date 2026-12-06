export function bindCopyrightSignaturePreview(panel, currentDate = () => new Date()) {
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
    date.value = "";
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
  });
  apply.addEventListener("click", () => {
    if (apply.disabled) return;
    const today = currentDate();
    const pad = value => String(value).padStart(2, "0");
    date.value = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
    status.textContent = "Signature and date applied to the preview.";
  });
}

export function renderCopyrightSignaturePreview(nonce) {
  const panels = [["owner", "Owner or authorized rights holder"], ["client", "Client"]];
  return `<section><h2>Hand-drawn signature preview</h2>
    <p>Draw with a finger, stylus, or mouse. Applying a signature fills its date. Preview entries are temporary.</p>
    ${panels.map(([id, name]) => `<fieldset data-signature-preview><legend>${name}</legend>
      <canvas width="640" height="180" aria-label="${name} signature drawing area"></canvas>
      <label for="${id}-signature-date">Signature date</label>
      <input id="${id}-signature-date" type="date" readonly>
      <button type="button" data-clear>Clear drawing</button>
      <button type="button" data-apply disabled>Apply signature to preview</button>
      <p role="status"></p></fieldset>`).join("")}</section>
    <script nonce="${nonce}">
      document.querySelectorAll("[data-signature-preview]").forEach(panel => (${bindCopyrightSignaturePreview})(panel));
    </script>`;
}
