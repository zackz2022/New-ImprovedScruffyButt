function bindSigningPage(action, csrf) {
  const button = document.querySelector("[data-submit]");
  const status = document.querySelector("[role=status]");
  const canvas = document.querySelector("canvas");
  const strokes = [];
  let activePointer = null;
  let context;
  if (canvas) {
    context = canvas.getContext("2d");
    context.lineWidth = 3;
    context.lineCap = "round";
    const point = event => {
      const bounds = canvas.getBoundingClientRect();
      const clamp = (value, max) => Math.max(0, Math.min(max, Math.round(value)));
      return [clamp((event.clientX - bounds.left) * 640 / bounds.width, 640),
        clamp((event.clientY - bounds.top) * 180 / bounds.height, 180)];
    };
    let count = 0;
    canvas.addEventListener("pointerdown", event => {
      if (activePointer !== null || event.button !== 0 || count >= 1400 || strokes.length >= 48) return;
      canvas.setPointerCapture(event.pointerId);
      activePointer = event.pointerId;
      strokes.push([point(event)]);
      count++;
      button.disabled = true;
    });
    canvas.addEventListener("pointermove", event => {
      if (event.pointerId !== activePointer || count >= 1400) return;
      const stroke = strokes.at(-1);
      const previous = stroke.at(-1);
      const next = point(event);
      if (next[0] === previous[0] && next[1] === previous[1]) return;
      stroke.push(next);
      count++;
      context.beginPath();
      context.moveTo(...previous);
      context.lineTo(...next);
      context.stroke();
    });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
      canvas.addEventListener(type, event => {
        if (event.pointerId !== activePointer) return;
        activePointer = null;
        if (strokes.at(-1)?.length === 1) strokes.pop();
        button.disabled = strokes.length === 0;
      });
    }
    document.querySelector("[data-clear]").addEventListener("click", () => {
      strokes.length = 0;
      count = 0;
      activePointer = null;
      button.disabled = true;
      context.clearRect(0, 0, 640, 180);
    });
  }
  button.addEventListener("click", async () => {
    const body = {action, csrf};
    if (canvas) {
      const form = document.querySelector("form");
      if (!form.reportValidity()) return;
      body.name = form.elements["signer-name"].value.trim();
      body.consent = form.elements["consent"].checked;
      body.strokes = strokes;
    }
    if(action === "verify-download") {
      const form = document.querySelector("form");
      if(!form.reportValidity())return;
      body.receipt=form.elements["receipt"].value.trim();
    }
    button.disabled = true;
    status.textContent = "Saving…";
    try {
      const result = await fetch(location.href, {
        method:"POST", credentials:"same-origin", redirect:"error",
        headers:{"Content-Type":"application/json"}, body:JSON.stringify(body)
      });
      if (!result.ok) {
        const problem = await result.json().catch(() => ({}));
        status.textContent = problem.message || "The action could not be confirmed. Reload to check the saved status.";
        return;
      }
      location.reload();
    } catch {
      status.textContent = "The action could not be confirmed. Reload to check the saved status.";
    } finally {
      button.disabled = false;
    }
  });
}

export function renderCopyrightSigningPage({role, purchaseOrder, nonce, csrf, action, state, invitationDelivered, ownerNoticeDelivered,
  deliveryAvailable, deliveryNotified, downloadServed, downloadVerified, deliveryConfirmed, deliveryAsanaCompleted, paidRecordsAvailable}) {
  const owner = role === "owner";
  const showSignature = action === "sign";
  const route = owner ? "copyright-countersign" : "copyright-sign";
  const url = "/__private/" + route + "?po=" + encodeURIComponent(purchaseOrder);
  const statuses = {
    ready: "The approved agreement is ready to send to the sandbox client.",
    invited: invitationDelivered ? "Resend confirmed delivery of the signing invitation. The client signature is pending."
      : "Resend accepted the signing invitation. Delivery confirmation and the client signature are pending.",
    pending: "Review the signing copy and confirm your consent before adding your signature.",
    clientSigned: "The client signature is saved. Review the signed copy before countersigning.",
    clientDone: "Your signature was saved. The owner’s countersignature is pending.",
    complete: "Both signatures are saved and the completed agreement has been filed.",
    filing: "Both signatures are saved. Filing the completed agreement is pending."
  };
  const label = {
    invite:"Send sandbox signing invitation", sign:owner?"Save countersignature":"Save client signature",
    notify:"Retry countersign notifications", file:"Retry filing and Asana update",
    release:"Release sandbox delivery package", "confirm-delivery":deliveryConfirmed?"Retry Asana closeout":"Confirm delivery and complete project",
    "verify-download":"Verify opened delivery ZIP", "retry-download-notice":"Retry owner completion notice"
  };
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>Sandbox copyright signing</title>
    <style>body{max-width:46rem;margin:2rem auto;padding:0 1rem;background:#18121b;color:#fff;font:1rem/1.6 system-ui,sans-serif}a{color:#ffb8df}canvas{background:white;width:100%;aspect-ratio:32/9;display:block;touch-action:none}button,input{font:inherit}button{min-height:44px;margin:.5rem 0}fieldset{min-width:0}input[type=text]{display:block;max-width:100%;padding:.3rem}</style>
    </head><body><main><h1>Copyright Transfer Agreement</h1><p>Sandbox · ${purchaseOrder}</p>
    <p>${statuses[state]}</p><p><a href="${url}&amp;format=copy" target="_blank" rel="noopener">Open PDF signing copy</a></p>
    ${deliveryAvailable ? `<h2>Project delivery</h2><p><a href="${url}&amp;format=delivery">Download encrypted sandbox delivery ZIP</a></p>` : ""}
    ${action === "verify-download" ? `<p>Unlock the ZIP with your purchase order number. Open download-receipt.txt and enter the code below.</p>
      <form><label>Download receipt code<input name="receipt" type="text" required maxlength="43" autocomplete="off" spellcheck="false"></label></form>` : ""}
    ${owner && deliveryAvailable && !deliveryNotified ? "<p>Resend accepted the delivery notice. Waiting for delivery confirmation.</p>" : ""}
    ${owner && deliveryNotified && !downloadVerified ? (downloadServed?
      "<p>The ZIP was sent to the client’s browser. Waiting for proof it was opened.</p>":
      "<p>Resend confirmed the email arrived. Waiting for the client to open the encrypted ZIP.</p>") : ""}
    ${downloadVerified ? "<p>The client verified they opened the encrypted ZIP.</p>" : ""}
    ${deliveryConfirmed ? (deliveryAsanaCompleted ? "<p>Delivery confirmed. The project and Asana closeout are complete.</p>" :
      "<p>Delivery confirmed. The Asana closeout is pending.</p>") : ""}
    ${paidRecordsAvailable ? `<h2>Filed payment records</h2><p><a href="${url}&amp;format=paid-invoice">Download paid invoice copy</a> ·
      <a href="${url}&amp;format=receipt">Download payment receipt</a></p>` : ""}
    ${owner && state === "clientSigned" ? '<p>Saving your signature also files the completed PDF.</p>'+
      (ownerNoticeDelivered ? '<p>Resend confirmed delivery of the countersign notice.</p>' : "") : ""}
    ${showSignature ? `<form><fieldset><legend>Hand-drawn signature</legend>
      <label>Printed legal name<input name="signer-name" type="text" maxlength="100" autocomplete="name" required></label>
      <p><label><input name="consent" type="checkbox" required> I reviewed this agreement and consent to signing it electronically.</label></p>
      <canvas width="640" height="180" aria-label="Draw your signature"></canvas>
      <button type="button" data-clear>Clear drawing</button>
      <p>The signing date is added automatically when you save.</p></fieldset></form>` : ""}
    ${action ? `<button type="button" data-submit ${showSignature ? "disabled" : ""}>${label[action]}</button>
      <p role="status"></p><script nonce="${nonce}">(${bindSigningPage})(${JSON.stringify(action)},${JSON.stringify(csrf)});</script>` : ""}
    </main></body></html>`;
}
