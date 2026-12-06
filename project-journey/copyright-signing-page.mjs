import { openSandboxDeliveryArchive } from "./sandbox-delivery-archive.mjs";

function bindSigningPage(action, csrf) {
  const button = document.querySelector("[data-submit]");
  const status = document.querySelector("[data-action-status]");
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
      const form = document.querySelector("[data-signature-form]");
      if (!form.reportValidity()) return;
      body.name = form.elements["signer-name"].value.trim();
      body.consent = form.elements["consent"].checked;
      body.strokes = strokes;
    }
    if(action === "verify-download") {
      const form = document.querySelector("[data-receipt-form]");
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

function bindDeliveryUnlock(zip,openArchive,purchaseOrder,archiveUrl){
  const form=document.querySelector("[data-unlock-form]");
  const downloadList=document.querySelector("[data-unlocked-files]");
  const status=document.querySelector("[data-unlock-status]");
  const receipt=document.querySelector('input[name="receipt"]');
  const button=form.querySelector("button");
  let objectUrls=[];
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    const password=form.querySelector("[data-archive-password]").value.trim();
    button.disabled=true;
    status.textContent="Opening the protected package…";
    try{
      const response=await fetch(archiveUrl,{credentials:"same-origin",redirect:"error"});
      if(!response.ok||response.headers.get("Content-Type")!=="application/zip"){
        status.textContent="The delivery ZIP could not be loaded. Refresh the page and sign in again.";
        return;
      }
      const opened=await openArchive(zip,new Uint8Array(await response.arrayBuffer()),password,purchaseOrder);
      for(const url of objectUrls)URL.revokeObjectURL(url);
      objectUrls=[];
      downloadList.replaceChildren();
      for(const {name,type,file} of opened.files){
        const item=document.createElement("li");
        const link=document.createElement("a");
        link.href=URL.createObjectURL(new Blob([file],{type}));
        objectUrls.push(link.href);
        link.download=name.split("/").at(-1);
        link.textContent="Download "+link.download;
        item.append(link);
        downloadList.append(item);
      }
      if(receipt)receipt.value=opened.receipt;
      form.reset();
      status.textContent=receipt?"Package unlocked. Download the files, then click Verify opened delivery ZIP.":
        "Package unlocked. Your files are ready to download.";
    }catch{
      status.textContent="The package could not be opened. Check the full purchase order number and try again.";
    }finally{button.disabled=false;}
  });
}

function bindSignedIntakeFiling(url,csrf){
  const form=document.querySelector("[data-intake-filing]");
  const button=form.querySelector("button");
  const status=document.querySelector("[data-intake-status]");
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    const data=new FormData(form);
    data.set("csrf",csrf);
    button.disabled=true;
    status.textContent="Filing the signed PDFs…";
    try{
      const response=await fetch(url,{method:"POST",body:data,credentials:"same-origin",redirect:"error"});
      if(!response.ok){
        const result=await response.json().catch(()=>({}));
        status.textContent=result.message||"The files could not be filed. Check your owner session and retry.";
        return;
      }
      location.reload();
    }catch{status.textContent="The files could not be filed. Check your owner session and retry.";}
    finally{button.disabled=false;}
  });
}

function bindSignedAgreementZip(zip){
  const form=document.querySelector("[data-intake-filing]");
  const button=document.querySelector("[data-read-intake-zip]");
  const status=document.querySelector("[data-zip-intake-status]");
  button.addEventListener("click",async ()=>{
    const archive=document.querySelector("[data-intake-zip]").files[0];
    const password=document.querySelector("[data-intake-zip-password]").value;
    if(!archive||archive.size>10000000){
      status.textContent="Choose a ZIP file up to 10 MB.";
      return;
    }
    button.disabled=true;
    status.textContent="Reading the ZIP in this browser…";
    let reader;
    try{
      reader=new zip.ZipReader(new zip.BlobReader(archive),{useWebWorkers:false});
      const entries=(await reader.getEntries()).filter(entry=>!entry.directory&&/\.pdf$/i.test(entry.filename));
      const roles=[
        ["customer-agreement",/customer[ _.-]*agreement/i],
        ["liability-acknowledgment",/liability.*(?:acknowledg|waiver|consent)/i]
      ];
      const selected=[];
      for(const [kind,pattern] of roles){
        const matches=entries.filter(entry=>pattern.test(entry.filename.split(/[\\/]/).at(-1)));
        if(matches.length!==1||matches[0].uncompressedSize>5000000){
          status.textContent="The ZIP needs one identifiable Customer Agreement PDF and one Liability Acknowledgment PDF. If it contains several versions, choose the signed PDFs individually.";
          return;
        }
        const entry=matches[0];
        const bytes=await entry.getData(new zip.Uint8ArrayWriter(),{password,checkSignature:true});
        const transfer=new DataTransfer();
        transfer.items.add(new File([bytes],entry.filename.split(/[\\/]/).at(-1),{type:"application/pdf"}));
        selected.push([kind,transfer.files]);
      }
      for(const [kind,files] of selected)form.elements[kind].files=files;
      form.elements["attestation"].checked=false;
      document.querySelector("[data-intake-zip-password]").value="";
      status.textContent="Both PDFs were selected. Review the signatures, then click File signed agreements.";
    }catch{
      status.textContent="The ZIP could not be opened. Check the ZIP password and try again.";
    }finally{
      if(reader)await reader.close().catch(()=>{});
      button.disabled=false;
    }
  });
}

function renderFileHistory(url,history){
  const date=new Intl.DateTimeFormat("en-US",{timeZone:"America/Chicago",dateStyle:"medium"});
  const filed=value=>value&&Number.isFinite(Date.parse(value))?date.format(new Date(value)):"Not filed";
  const pdfs=[
    ["Signed Customer Agreement","customer-agreement",history.intakeFiledAt],
    ["Signed Liability Acknowledgment","liability-acknowledgment",history.intakeFiledAt],
    ["Signed Copyright Transfer Agreement","copy",history.copyrightFiledAt],
    ["Final invoice · Paid in full","paid-invoice",history.paidFiledAt],
    ["Payment receipt","receipt",history.paidFiledAt]
  ];
  return `<section id="file-history"><h2>File and Form History</h2><p>Revision ${history.revision}</p>
    <ul>${pdfs.map(([name,format,when])=>{
      const file=url+"&amp;format="+format;
      const preview=format==="copy"?file:file+"&amp;preview=1";
      const download=format==="copy"?file+"&amp;download=1":file;
      return `<li><strong>${name}</strong> · ${filed(when)}
        ${when?`<p><a href="${preview}" target="_blank" rel="noopener" aria-label="Preview ${name}">Preview PDF</a> ·
          <a href="${download}" aria-label="Download ${name}">Download PDF</a></p>`:""}</li>`;
    }).join("")}
      <li><strong>Encrypted delivery ZIP</strong> · ${filed(history.deliveryFiledAt)}
        ${history.deliveryFiledAt?`<p><a href="#project-delivery">Open ZIP in browser</a> ·
          <a href="${url}&amp;format=delivery">Download ZIP</a></p>`:""}</li>
    </ul></section>`;
}

export function renderCopyrightSigningPage({role, purchaseOrder, nonce, csrf, action, state, invitationDelivered, ownerNoticeDelivered,
  deliveryAvailable, deliveryNotified, downloadServed, downloadVerified, deliveryConfirmed, deliveryAsanaCompleted,
  intakeFiled, deliveredBeforeIntake, fileHistory}) {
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
    ${fileHistory?renderFileHistory(url,fileHistory):""}
    ${deliveryAvailable ? `<h2 id="project-delivery">Project delivery</h2>${owner?"":`<p><a href="${url}&amp;format=delivery">Download encrypted sandbox delivery ZIP</a></p>`}` : ""}
    ${deliveryAvailable ? `<form data-unlock-form><label>Purchase order number
      <input data-archive-password type="password" required maxlength="17" autocomplete="off"></label>
      <button>Unlock files in browser</button></form>
      <p data-unlock-status role="status"></p><ul data-unlocked-files></ul>
      <script type="module" nonce="${nonce}">
        import zip from ${JSON.stringify(url+"&format=delivery-engine")};
        (${bindDeliveryUnlock})(zip,(${openSandboxDeliveryArchive}),${JSON.stringify(purchaseOrder)},${JSON.stringify(url+"&format=delivery")});
      </script>` : ""}
    ${action === "verify-download" ? `<p>The receipt code fills in after unlocking here. If you opened the ZIP on your computer, use the code from download-receipt.txt.</p>
      <form data-receipt-form><label>Download receipt code<input name="receipt" type="text" required maxlength="43" autocomplete="off" spellcheck="false"></label></form>` : ""}
    ${owner && deliveryAvailable && !deliveryNotified ? "<p>Resend accepted the delivery notice. Waiting for delivery confirmation.</p>" : ""}
    ${owner && deliveryNotified && !downloadVerified ? (downloadServed?
      "<p>The ZIP was sent to the client’s browser. Waiting for proof it was opened.</p>":
      "<p>Resend confirmed the email arrived. Waiting for the client to open the encrypted ZIP.</p>") : ""}
    ${downloadVerified ? "<p>The client verified they opened the encrypted ZIP.</p>" : ""}
    ${deliveryConfirmed ? (deliveryAsanaCompleted ? "<p>Delivery confirmed. The project and Asana closeout are complete.</p>" :
      "<p>Delivery confirmed. The Asana closeout is pending.</p>") : ""}
    ${owner ? `<h2>Signed project agreements</h2>
      ${deliveredBeforeIntake?"<p>The earlier sandbox release went out before both agreements were filed.</p>":""}
      ${intakeFiled ? '<p>Both signed PDFs are filed. <a href="#file-history">View them in File and Form History.</a></p>' :
        `<p>File the two signed PDFs before releasing the project.</p>
        <details><summary>Select the PDFs from a ZIP</summary>
          <p><label>Agreement ZIP <input data-intake-zip type="file" accept=".zip,application/zip"></label></p>
          <p><label>ZIP password, if needed <input data-intake-zip-password type="password" autocomplete="off"></label></p>
          <button type="button" data-read-intake-zip>Read agreement ZIP</button>
          <p data-zip-intake-status role="status"></p>
        </details>
        <form data-intake-filing method="post">
          <p><label>Signed Customer Agreement <input name="customer-agreement" type="file" accept=".pdf,application/pdf" required></label></p>
          <p><label>Signed Liability Acknowledgment <input name="liability-acknowledgment" type="file" accept=".pdf,application/pdf" required></label></p>
          <p><label><input name="attestation" type="checkbox" value="reviewed" required> I reviewed the signatures and confirmed both PDFs belong to this purchase order.</label></p>
          <button>File signed agreements</button></form>
          <p data-intake-status role="status"></p>
          <script nonce="${nonce}">(${bindSignedIntakeFiling})(${JSON.stringify(url+"&format=file-intake-agreements")},${JSON.stringify(csrf)});</script>
          <script type="module" nonce="${nonce}">
            import zip from ${JSON.stringify(url+"&format=delivery-engine")};
            (${bindSignedAgreementZip})(zip);
          </script>`}
      ` : ""}
    ${owner && state === "clientSigned" ? '<p>Saving your signature also files the completed PDF.</p>'+
      (ownerNoticeDelivered ? '<p>Resend confirmed delivery of the countersign notice.</p>' : "") : ""}
    ${showSignature ? `<form data-signature-form><fieldset><legend>Hand-drawn signature</legend>
      <label>Printed legal name<input name="signer-name" type="text" maxlength="100" autocomplete="name" required></label>
      <p><label><input name="consent" type="checkbox" required> I reviewed this agreement and consent to signing it electronically.</label></p>
      <canvas width="640" height="180" aria-label="Draw your signature"></canvas>
      <button type="button" data-clear>Clear drawing</button>
      <p>The signing date is added automatically when you save.</p></fieldset></form>` : ""}
    ${action ? `<button type="button" data-submit ${showSignature ? "disabled" : ""}>${label[action]}</button>
      <p data-action-status role="status"></p><script nonce="${nonce}">(${bindSigningPage})(${JSON.stringify(action)},${JSON.stringify(csrf)});</script>` : ""}
    </main></body></html>`;
}
