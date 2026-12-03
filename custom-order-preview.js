const clientEmail = document.getElementById("client-email").textContent;
const businessEmail = "misshannah@scruffybuttdigitaldesigns.com";
const actionPanel = document.getElementById("order-actions");
const historyList = document.getElementById("order-history");
const emailPanel = document.getElementById("email-panel");

const originalTerms = [
  ["Service or package", "Celebrations & Personalized Gifts"],
  ["Design request", "Illustrated birthday invitation, welcome sign, and coordinating favor tags"],
  ["Style and wording", "Pink and gold with custom photo lettering"],
  ["Quantity and personalization", "30 tags, each with a different name"],
  ["Delivery format", "Print-ready PDF and PNG"],
  ["Due date", "Four days after approval"],
  ["Budget", "$100"],
  ["Revision rounds", "Three"],
  ["Copyright and usage", "Requested copyright transfer for the final paid-for design"]
];

const reasons = [
  ["Schedule", "We are unable to meet the requested deadline."],
  ["Scope", "The requested work falls outside the services we offer."],
  ["Budget", "The budget does not cover the requested scope."],
  ["Rights or permissions", "We would need permissions or rights that are currently unavailable."],
  ["Materials", "The materials needed to take on the project are unavailable."],
  ["Other", ""]
];

const labels = {
  lead: "New lead",
  review: "Reviewing agreement",
  sign: "Ready to sign",
  agreementEmail: "Agreement ready to send",
  clientSigning: "Awaiting client signature",
  returned: "Signed agreement returned",
  queued: "Design queued",
  invoice: "Final invoice draft",
  billed: "Invoice ready for payment",
  tradeoff: "Tradeoff",
  ready: "Ready to complete",
  deny: "Review denial",
  negotiate: "Draft counteroffer",
  waiting: "Awaiting client response",
  declined: "Declined",
  work: "In progress",
  completed: "Complete"
};

let current;
const projectFiles = new Map();

function resetOrder() {
  for (const url of current?.objectUrls ?? []) URL.revokeObjectURL(url);
  projectFiles.clear();
  current = {
    stage: "lead",
    terms: originalTerms.map(row => [...row]),
    proposal: [],
    version: 1,
    payment: null,
    transfer: false,
    rightsPdfs: [],
    rightsRequested: false,
    objectUrls: [],
    completion: null,
    notification: "",
    signingPages: 0,
    signingStartedAt: null,
    returnedPdf: null,
    purchaseOrder: null,
    depositPaid: null,
    notes: [],
    invoice: null,
    history: ["Sample inquiry received"],
    email: null
  };
  render();
}

function setStage(stage, history) {
  current.stage = stage;
  if (history) current.history.push(history);
  render();
}

function button(text, handler, primary = false) {
  const el = document.createElement("button");
  el.type = "button";
  el.className = `btn ${primary ? "btn-primary" : "btn-secondary"}`;
  el.textContent = text;
  el.addEventListener("click", handler);
  return el;
}

function paragraph(text) {
  const p = document.createElement("p");
  p.textContent = text;
  return p;
}

function actions(...buttons) {
  const group = document.createElement("div");
  group.className = "workflow-actions";
  group.append(...buttons);
  return group;
}

function showTerms() {
  const list = document.createElement("dl");
  for (const [label, value] of current.terms) {
    const title = document.createElement("dt");
    title.textContent = label;
    const answer = document.createElement("dd");
    answer.textContent = value;
    list.append(title, answer);
  }
  const link = document.createElement("a");
  link.href = "customer-agreement-center.html";
  link.target = "_blank";
  link.rel = "noopener";
  link.textContent = "Read the current customer agreement";
  actionPanel.append(paragraph(`Submitted terms · version ${current.version}`), list, link);
}

function recordEmail(subject, body, attachment = null, recipient = clientEmail) {
  current.email = { subject, body, attachment, recipient, replyTo: recipient === clientEmail ? businessEmail : null };
}

function showDenial() {
  const form = document.createElement("form");
  const reason = document.createElement("select");
  reason.id = "denial-reason";
  reason.required = true;
  reason.add(new Option("Choose a suggested reason", ""));
  for (const [name] of reasons) reason.add(new Option(name, name));
  const description = document.createElement("textarea");
  description.id = "denial-description";
  description.required = true;
  description.rows = 3;
  reason.addEventListener("change", () => {
    description.value = reasons.find(([name]) => name === reason.value)?.[1] ?? "";
  });
  function label(text, id) {
    const value = document.createElement("label");
    value.htmlFor = id;
    value.textContent = text;
    return value;
  }
  const send = button("Send denial email", () => {}, true);
  send.type = "submit";
  form.append(label("Reason to share with client", reason.id), reason, label("Message to send", description.id), description,
    actions(button("Back to agreement", () => setStage("review")), send));
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (!description.value.trim()) return;
    recordEmail("Update on your custom design inquiry",
      `Hi Jamie,\n\nThank you for sharing your project with us. We’re unable to accept this request.\n\n${description.value.trim()}\n\nScruffy Butt Digital Designs`);
    setStage("declined", `Declined · ${reason.value}. Denial email prepared for ${clientEmail}.`);
  });
  actionPanel.append(form);
}

function showNegotiation() {
  const form = document.createElement("form");
  const fields = current.terms.map(([name, original], index) => {
    const row = document.createElement("div");
    row.className = "workflow-entry";
    const submitted = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = name;
    submitted.append(title, paragraph(original));
    const proposed = document.createElement("div");
    const input = document.createElement("textarea");
    input.id = `proposal-${index}`;
    input.rows = 2;
    input.placeholder = "Leave blank to keep the client’s entry";
    const label = document.createElement("label");
    label.htmlFor = input.id;
    label.textContent = `Will agree to · ${name}`;
    proposed.append(label, input);
    row.append(submitted, proposed);
    form.append(row);
    return input;
  });
  const status = paragraph("");
  status.setAttribute("role", "status");
  const send = button("Send form", () => {}, true);
  send.type = "submit";
  form.append(status, actions(button("Back to agreement", () => setStage("review")), send));
  form.addEventListener("submit", event => {
    event.preventDefault();
    current.proposal = fields.flatMap(({ value }, index) => value.trim() && value.trim() !== current.terms[index][1]
      ? [{ index, original: current.terms[index][1], proposed: value.trim() }]
      : []);
    if (!current.proposal.length) {
      status.textContent = "Enter at least one proposed change.";
      return;
    }
    const changes = current.proposal.map(({ index, original, proposed }) =>
      `${current.terms[index][0]}\nYou requested: ${original}\nWe can agree to: ${proposed}`).join("\n\n");
    recordEmail("Proposed changes to your custom design agreement",
      `Hi Jamie,\n\nWe’d like to propose the following changes. The other terms stay as submitted.\n\n${changes}\n\nPlease review these terms and let us know if they work for you.\n\nScruffy Butt Digital Designs`);
    setStage("waiting", `Counteroffer prepared for ${clientEmail}.`);
  });
  actionPanel.append(paragraph("Add a proposed change beside each term you’d like to negotiate."), form);
}

function acceptSampleCounteroffer() {
  for (const { index, proposed } of current.proposal) current.terms[index][1] = proposed;
  current.version += 1;
  current.proposal = [];
  setStage("review", `Sample client accepted the counteroffer. Agreement version ${current.version} is ready for review.`);
}

function recordPayment(method, amount) {
  const balance = current.invoice.balance;
  if (current.stage !== "billed" || current.payment || balance.credit || amount !== balance.due) return;

  const at = new Date();
  current.payment = { at, method, amount };
  if (amount) {
    const reviewDate = new Date(at.getTime() + 72 * 60 * 60 * 1000);
    current.history.push(`Verified sample payment received · ${usd(amount)} via ${method}. Review email is due ${reviewDate.toLocaleString()}.`);
  } else {
    current.history.push("Confirmed required payment was already covered by cleared payments.");
  }
  current.notification = `${current.purchaseOrder} · ${amount ? `Payment received · ${usd(amount)}` : "Invoice already paid"} · Balance due ${usd(0)}.`;
  setStage("tradeoff", "Invoice settled. Verify copyright assignment paperwork.");
}

const signingPageCount = 4;
const outboundPdf = {
  name: "customer-agreement-sample.pdf",
  url: "preview-assets/customer-agreement-sample.pdf"
};

function labeledField(label, input) {
  const field = document.createElement("label");
  field.append(document.createTextNode(label), input);
  return field;
}

function sendCustomerAgreement() {
  recordEmail("Your customer agreement is ready to sign",
    "Hi Jamie,\n\nYour customer agreement is attached as a PDF. The live workflow will also include a secure signing link. You can review and sign page by page there. If you prefer to use the attachment, complete it and reply with the signed PDF.\n\nScruffy Butt Digital Designs",
    outboundPdf);
  setStage("clientSigning", `Agreement version ${current.version} prepared for ${clientEmail} with its PDF attached.`);
}

function rememberReturnedPdf(file) {
  current.returnedPdf = file;
  current.signingPages = signingPageCount;
  recordEmail("Re: Your customer agreement is ready to sign",
    "Hi, the signed customer agreement is attached. Thank you!", file, businessEmail);
  setStage("returned", "Signed customer agreement received. Ready to create a purchase order.");
}

async function validPdf(file) {
  return file.size <= 10 * 1024 * 1024 && await file.slice(0, 5).text() === "%PDF-";
}

function showClientSigning() {
  const progress = document.createElement("progress");
  progress.max = signingPageCount;
  progress.value = current.signingPages;
  progress.setAttribute("aria-label", "Client agreement signing progress");
  const remaining = signingPageCount - current.signingPages;
  const elapsed = current.signingStartedAt
    ? Math.max(30, (Date.now() - current.signingStartedAt) / 1000)
    : 0;
  const minutesPerPage = current.signingPages ? Math.max(0.5, elapsed / current.signingPages / 60) : 1;
  const estimated = remaining ? `About ${Math.ceil(remaining * minutesPerPage)} min left · estimate` : "All pages completed";
  const next = button("Record sample client page", () => {
    current.signingStartedAt ??= Date.now();
    current.signingPages++;
    render();
  });
  next.disabled = remaining === 0;
  const reply = button("Simulate signed PDF reply", () => rememberReturnedPdf({
    name: "returned-agreement-sample.pdf",
    url: "preview-assets/returned-agreement-sample.pdf"
  }), true);
  reply.disabled = remaining !== 0;
  const upload = document.createElement("input");
  upload.type = "file";
  upload.accept = "application/pdf,.pdf";
  const uploadStatus = paragraph("");
  uploadStatus.setAttribute("role", "status");
  upload.addEventListener("change", async () => {
    const file = upload.files[0];
    if (!file) return;
    if (!await validPdf(file)) {
      uploadStatus.textContent = "Choose a signed PDF up to 10 MB.";
      return;
    }
    if (current.stage !== "clientSigning") return;
    rememberReturnedPdf({ name: file.name, url: keepObjectUrl(file) });
  });
  actionPanel.append(paragraph("Secure signing page"), progress, paragraph(`${current.signingPages} of ${signingPageCount} pages signed · ${estimated}`),
    actions(next, reply), labeledField("Add a signed PDF received by email", upload), uploadStatus);
}

function createPurchaseOrder() {
  current.purchaseOrder = `SBDD-${new Date().getFullYear()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  current.returnedPdf.name = `${current.purchaseOrder}-signed-agreement.pdf`;
  projectFiles.set(current.purchaseOrder, current.returnedPdf);
  setStage("queued", `Purchase order ${current.purchaseOrder} assigned. Signed PDF filed under Customer Projects.`);
}

function showFiledAgreement() {
  const agreement = projectFiles.get(current.purchaseOrder);
  const path = `Customer Projects / ${current.purchaseOrder} / ${agreement.name}`;
  const link = document.createElement("a");
  link.href = agreement.url;
  link.download = agreement.name;
  link.textContent = "Download filed signed agreement";
  actionPanel.append(paragraph(path), link);
}

function showProjectNotes() {
  const box = document.createElement("textarea");
  box.rows = 3;
  const note = button("Save project note", () => {
    if (!box.value.trim()) return;
    current.notes.push(box.value.trim());
    current.history.push("Project note saved.");
    render();
  });
  const message = button("Contact client", () => {
    if (!box.value.trim()) return;
    recordEmail(`A question about your project · ${current.purchaseOrder}`,
      `Hi Jamie,\n\n${box.value.trim()}\n\nScruffy Butt Digital Designs`);
    current.history.push(`Client message prepared for ${clientEmail}.`);
    render();
  });
  actionPanel.append(labeledField("Project note or client message", box), actions(note, message));
  if (current.notes.length) {
    const list = document.createElement("ul");
    for (const text of current.notes) {
      const row = document.createElement("li");
      row.textContent = text;
      list.append(row);
    }
    actionPanel.append(list);
  }
}

const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const usd = cents => currency.format(cents / 100);
const number = value => Number(value) || 0;
const cents = value => Math.round(number(value) * 100);

function numberInput(label, value, max = 100000) {
  const input = document.createElement("input");
  input.type = "number";
  input.min = "0";
  input.max = String(max);
  input.step = "0.01";
  input.value = value;
  return { field: labeledField(label, input), input };
}

function textInput(label, value = "") {
  const input = document.createElement("input");
  input.type = "text";
  input.value = value;
  return { field: labeledField(label, input), input };
}

function invoiceBalance(values, items) {
  const prepCents = Math.round(number(values.prepHours) * cents(values.prepRate));
  const designCents = Math.round(number(values.designHours) * cents(values.designRate));
  const extrasCents = items.reduce((sum, item) => sum + Math.round(number(item.quantity) * cents(item.rate)), 0);
  const subtotal = cents(values.packageAmount) + prepCents + designCents + extrasCents;
  const paid = cents(values.depositPaid) + cents(values.otherPaid);
  return { prepCents, designCents, extrasCents, subtotal, paid, due: Math.max(0, subtotal - paid), credit: Math.max(0, paid - subtotal) };
}

function showInvoice() {
  showFiledAgreement();
  const form = document.createElement("form");
  const last = current.invoice;
  const packageName = textInput("Package or job description", last?.packageName ?? current.terms[0][1]);
  const budget = current.terms.find(([label]) => label === "Budget")[1].trim();
  const samplePrice = /^\$?\d+(?:\.\d{1,2})?$/.test(budget) ? number(budget.replace("$", "")) : 0;
  const fields = {
    packageAmount: numberInput("Package or job price", last?.values.packageAmount ?? samplePrice),
    prepHours: numberInput("Required upfront hours", last?.values.prepHours ?? 0, 1000),
    prepRate: numberInput("Upfront hourly rate", last?.values.prepRate ?? 0),
    designHours: numberInput("Additional design hours", last?.values.designHours ?? 0, 1000),
    designRate: numberInput("Design hourly rate", last?.values.designRate ?? 0),
    depositRequired: numberInput("Deposit requested", last?.values.depositRequired ?? 0),
    depositPaid: numberInput("Cleared deposit paid", last?.values.depositPaid ?? current.depositPaid ?? 0),
    otherPaid: numberInput("Other cleared payments", last?.values.otherPaid ?? 0)
  };
  const fieldsGrid = document.createElement("div");
  fieldsGrid.className = "invoice-grid";
  fieldsGrid.append(...Object.values(fields).map(({ field }) => field));
  const itemsPanel = document.createElement("div");
  const totals = paragraph("");
  totals.className = "workflow-mail";
  totals.setAttribute("aria-live", "polite");
  const inputs = [];

  function collect() {
    const values = Object.fromEntries(Object.entries(fields).map(([key, { input }]) => [key, input.value]));
    const items = inputs.map(item => ({ name: item.name.value.trim(), quantity: item.quantity.value, rate: item.rate.value }))
      .filter(item => item.name);
    return { packageName: packageName.input.value.trim(), values, items, balance: invoiceBalance(values, items) };
  }

  function refreshTotals() {
    const { values, balance } = collect();
    const hours = Number((number(values.prepHours) + number(values.designHours)).toFixed(2));
    totals.textContent = [
      `Total hours · ${hours}`,
      `Upfront labor · ${usd(balance.prepCents)}`,
      `Additional design labor · ${usd(balance.designCents)}`,
      `Package or job · ${usd(cents(values.packageAmount))}`,
      `Extra items · ${usd(balance.extrasCents)}`,
      `Invoice total · ${usd(balance.subtotal)}`,
      `Deposit requested · ${usd(cents(values.depositRequired))}`,
      `Cleared deposit paid · ${usd(cents(values.depositPaid))}`,
      `Other cleared payments · ${usd(cents(values.otherPaid))}`,
      `Total already paid · ${usd(balance.paid)}`,
      balance.credit ? `Credit to resolve · ${usd(balance.credit)}` : `Remaining balance · ${usd(balance.due)}`
    ].join("\n");
  }

  function addItem(item = {}) {
    const name = textInput("Extra item or deliverable", item.name);
    const quantity = numberInput("Quantity", item.quantity ?? 1, 1000);
    const rate = numberInput("Unit price", item.rate ?? 0);
    const row = document.createElement("div");
    row.className = "invoice-grid";
    const entry = { name: name.input, quantity: quantity.input, rate: rate.input };
    inputs.push(entry);
    row.append(name.field, quantity.field, rate.field, button("Remove item", () => {
      inputs.splice(inputs.indexOf(entry), 1);
      row.remove();
      refreshTotals();
    }));
    itemsPanel.append(row);
  }

  for (const item of last?.items ?? []) addItem(item);
  const save = button("Create invoice preview", () => {}, true);
  save.type = "submit";
  packageName.input.required = true;
  form.append(packageName.field,
    paragraph("Use the hourly fields for labor billed separately from the package price. Only cleared payments reduce the balance."),
    fieldsGrid, itemsPanel, button("Add an item", () => addItem()), totals, save);
  form.addEventListener("input", refreshTotals);
  form.addEventListener("submit", event => {
    event.preventDefault();
    current.invoice = collect();
    setStage("billed", `Invoice preview prepared for ${current.purchaseOrder}.`);
  });
  actionPanel.append(form);
  refreshTotals();
}

function showBilled() {
  showFiledAgreement();
  const { packageName, values, items, balance } = current.invoice;
  const breakdown = paragraph([
    `${packageName} · ${usd(cents(values.packageAmount))}`,
    ...items.map(item => `${item.name} · ${item.quantity} × ${usd(cents(item.rate))} = ${usd(Math.round(number(item.quantity) * cents(item.rate)))}`),
    `Total hours · ${Number((number(values.prepHours) + number(values.designHours)).toFixed(2))}`,
    `Upfront labor · ${values.prepHours} hr × ${usd(cents(values.prepRate))} = ${usd(balance.prepCents)}`,
    `Additional design labor · ${values.designHours} hr × ${usd(cents(values.designRate))} = ${usd(balance.designCents)}`,
    `Invoice total · ${usd(balance.subtotal)}`,
    `Deposit requested · ${usd(cents(values.depositRequired))}`,
    `Cleared deposit already paid · ${usd(cents(values.depositPaid))}`,
    `Other cleared payments · ${usd(cents(values.otherPaid))}`,
    balance.credit ? `Credit to resolve · ${usd(balance.credit)}` : `Remaining balance · ${usd(balance.due)}`
  ].join("\n"));
  breakdown.className = "workflow-mail";
  actionPanel.append(breakdown);
  const sendInvoice = button("Prepare invoice email", () => {
    recordEmail(`Invoice for your custom project · ${current.purchaseOrder}`,
      `Hi Jamie,\n\nYour itemized invoice for ${packageName} is ready.\n\n${breakdown.textContent}\n\nThank you,\nScruffy Butt Digital Designs`);
    current.email.checkout = balance.due > 0;
    current.history.push(`Invoice email prepared for ${clientEmail}.`);
    render();
  });
  if (balance.due > 0 && !current.payment) {
    const qr = document.createElement("img");
    qr.src = "preview-assets/invoice-qr-sample.svg";
    qr.width = 132;
    qr.height = 132;
    qr.alt = "Sample checkout QR code for a nonpayable demo link";
    actionPanel.append(paragraph("Payment QR preview"), qr,
      paragraph("Live checkout options depend on merchant setup and buyer eligibility. PayPal and cards use the hosted invoice. Apple Pay and Google Pay can appear on an eligible checkout."));
  }
  const edit = button("Edit invoice", () => setStage("invoice"));
  if (balance.credit) {
    actionPanel.append(actions(edit, sendInvoice),
      paragraph("Resolve the credit before proceeding to project handoff."));
    return;
  }
  if (!balance.due) {
    actionPanel.append(actions(edit, sendInvoice, button("Confirm invoice already paid", () => {
      recordPayment("Cleared payments", 0);
    }, true)));
    return;
  }

  const checkout = document.createElement("details");
  checkout.id = "invoice-checkout";
  const summary = document.createElement("summary");
  summary.textContent = "Open invoice checkout preview";
  const methods = document.createElement("select");
  for (const method of ["PayPal", "Apple Pay", "Google Pay", "Debit card", "Credit card"]) {
    methods.add(new Option(method, method));
  }
  checkout.append(summary, paragraph(`Amount due · ${usd(balance.due)}. The invoice sets the payment amount.`),
    labeledField("Payment method", methods),
    button("Simulate verified payment", () => recordPayment(methods.value, balance.due), true));
  actionPanel.append(actions(edit, sendInvoice), checkout);
}

function keepObjectUrl(blob) {
  const url = URL.createObjectURL(blob);
  current.objectUrls.push(url);
  return url;
}

const rightsSample = { name: "copyright-assignment-sample.pdf", url: "preview-assets/copyright-assignment-sample.pdf" };

function addRightsForms(forms) {
  const folder = `Customer Projects / ${current.purchaseOrder} / Copyright Assignment`;
  for (const form of forms) {
    current.rightsPdfs.push({
      name: `${current.purchaseOrder}-copyright-assignment-${current.rightsPdfs.length + 1}.pdf`,
      url: form.url
    });
  }
  projectFiles.set(`${current.purchaseOrder}/Copyright Assignment`, current.rightsPdfs);
  current.history.push(`Filed ${forms.length} signed form${forms.length === 1 ? "" : "s"} under ${folder}.`);
  render();
}

function fileLink(file, label = file.name) {
  const link = document.createElement("a");
  link.href = file.url;
  link.download = file.name;
  link.textContent = label;
  return link;
}

function showTradeoff() {
  showFiledAgreement();
  const folder = `Customer Projects / ${current.purchaseOrder} / Copyright Assignment`;
  actionPanel.append(paragraph(folder), paragraph("Review every required copyright assignment and confirm all signatures are present."));
  const request = button("Send copyright assignment form", () => {
    current.rightsRequested = true;
    recordEmail(`Copyright assignment for your project · ${current.purchaseOrder}`,
      `Hi Jamie,\n\nPlease review and sign the attached copyright assignment. Reply to this email with the signed PDF so we can file it with purchase order ${current.purchaseOrder}.\n\nScruffy Butt Digital Designs`,
      rightsSample);
    current.history.push("Copyright assignment request prepared for the client.");
    render();
  });
  const receive = button("Simulate client returning signed form", () => {
    recordEmail(`Re: Copyright assignment · ${current.purchaseOrder}`, "Hi, the signed copyright assignment is attached.",
      rightsSample, businessEmail);
    addRightsForms([rightsSample]);
  });
  receive.disabled = !current.rightsRequested || Boolean(current.rightsPdfs.length);
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "application/pdf,.pdf";
  input.multiple = true;
  const uploadStatus = paragraph("");
  uploadStatus.setAttribute("role", "status");
  input.addEventListener("change", async () => {
    const files = Array.from(input.files);
    const order = current;
    if (!files.length) return;
    const checks = await Promise.all(files.map(file => validPdf(file)));
    if (!checks.every(Boolean)) {
      uploadStatus.textContent = "Choose PDF documents up to 10 MB each.";
      return;
    }
    if (current !== order || current.stage !== "tradeoff") return;
    addRightsForms(files.map(file => ({ url: keepObjectUrl(file) })));
  });
  actionPanel.append(actions(request, receive), labeledField("File signed copyright PDFs already received", input), uploadStatus);

  if (current.rightsPdfs.length) {
    const list = document.createElement("ul");
    for (const file of current.rightsPdfs) {
      const item = document.createElement("li");
      item.append(fileLink(file));
      list.append(item);
    }
    actionPanel.append(list, actions(button("Verify all required forms are signed", () => {
      current.transfer = true;
      setStage("ready", "All required copyright forms verified and filed.");
    }, true)));
  }
}

const completionChecks = [
  "Final invoice is paid",
  "All required copyright forms are signed and filed",
  "Final design files were delivered to the client",
  "Client received the agreed files and any usage instructions",
  "Project notes and documents are filed under the purchase order"
];

function showCompletionChecklist() {
  showFiledAgreement();
  const form = document.createElement("form");
  const group = document.createElement("fieldset");
  const legend = document.createElement("legend");
  legend.textContent = "Completion checklist";
  group.append(legend);
  const checks = completionChecks.map(labelText => {
    const check = document.createElement("input");
    check.type = "checkbox";
    check.required = true;
    const label = document.createElement("label");
    label.append(check, document.createTextNode(` ${labelText}`));
    group.append(label);
    return check;
  });
  checks[0].checked = Boolean(current.payment);
  checks[1].checked = current.transfer;
  const work = document.createElement("textarea");
  work.required = true;
  work.rows = 3;
  const delivery = document.createElement("textarea");
  delivery.required = true;
  delivery.rows = 2;
  const followUp = document.createElement("textarea");
  followUp.rows = 2;
  const finish = button("Complete", () => {}, true);
  finish.type = "submit";
  finish.disabled = true;
  form.append(group, labeledField("What work did you complete?", work),
    labeledField("What files did you deliver and how?", delivery),
    labeledField("Any exceptions or follow-up notes? (optional)", followUp), finish);
  form.addEventListener("input", () => {
    finish.disabled = !checks.every(check => check.checked) || !work.value.trim() || !delivery.value.trim();
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (finish.disabled || !current.payment || !current.transfer) return;
    const completedAt = new Date().toISOString();
    const completedNote = `Order marked complete · ${completedAt}`;
    const record = [
      `Purchase order: ${current.purchaseOrder}`,
      `Completed: ${completedAt}`,
      `Invoice total: ${usd(current.invoice.balance.subtotal)}`,
      `Previously cleared credits: ${usd(current.invoice.balance.paid)}`,
      `Final payment: ${usd(current.payment.amount)} · ${current.payment.method}`,
      "Remaining balance: $0.00",
      "", "Signed agreement", projectFiles.get(current.purchaseOrder).name,
      "", "Copyright Assignment", ...current.rightsPdfs.map(file => file.name),
      "", "Completion checklist", ...completionChecks.map(text => `Done · ${text}`),
      "", "Work completed", work.value.trim(), "", "Files and delivery", delivery.value.trim(),
      "", "Follow-up notes", followUp.value.trim(), "", "Project notes", ...current.notes,
      "", "Order history", ...current.history, completedNote
    ].join("\n");
    current.completion = {
      name: `${current.purchaseOrder}-completion-record.txt`,
      url: keepObjectUrl(new Blob([record], { type: "text/plain" }))
    };
    projectFiles.set(`${current.purchaseOrder}/Completed`, current.completion);
    setStage("completed", completedNote);
  });
  actionPanel.append(form);
}

function showWork() {
  showFiledAgreement();
  showProjectNotes();
  actionPanel.append(actions(button("Finish project", () => setStage("invoice", "Project marked finished. Final invoice opened."), true)));
}

function updateWorkflowBanner() {
  const banner = document.getElementById("workflow-banner");
  const latestSignedForm = current.rightsPdfs.at(-1);
  const detail = {
    returned: "The signed agreement is available. Create a purchase order.",
    tradeoff: latestSignedForm ? "The returned copyright paperwork is filed. Verify all signatures to continue." : "",
    ready: "The signed copyright forms are verified. The completion checklist is ready.",
    completed: "The completed workflow record is filed under this purchase order."
  }[current.stage];
  banner.replaceChildren();
  banner.hidden = !detail;
  if (!detail) return;
  const title = document.createElement("strong");
  title.textContent = "Ready to move on";
  banner.append(title, document.createTextNode(` · ${detail}`));
  if (current.stage === "tradeoff") banner.append(fileLink(latestSignedForm, "View filed PDF"));
  if (current.stage === "completed") banner.append(fileLink(current.completion, "View completion record"));
}

function render() {
  document.getElementById("order-status").textContent = labels[current.stage];
  const notification = document.getElementById("payment-notification");
  notification.hidden = !current.notification;
  notification.textContent = current.notification;
  updateWorkflowBanner();
  historyList.replaceChildren(...current.history.map(entry => {
    const item = document.createElement("li");
    item.textContent = entry;
    return item;
  }));
  emailPanel.hidden = !current.email;
  if (current.email) {
    document.getElementById("email-recipient").textContent = `To · ${current.email.recipient}`;
    const replyAddress = document.getElementById("email-reply-to");
    replyAddress.hidden = !current.email.replyTo;
    replyAddress.textContent = current.email.replyTo ? `Reply to · ${current.email.replyTo}` : "";
    document.getElementById("email-subject").textContent = current.email.subject;
    document.getElementById("email-body").textContent = current.email.body;
    document.getElementById("email-checkout-link").hidden = !(current.stage === "billed" && current.email.checkout);
    const emailAttachment = document.getElementById("email-attachment");
    emailAttachment.hidden = !current.email.attachment;
    if (current.email.attachment) {
      emailAttachment.href = current.email.attachment.url;
      emailAttachment.download = current.email.attachment.name;
      emailAttachment.textContent = `PDF attachment · ${current.email.attachment.name}`;
    }
  }
  actionPanel.replaceChildren();
  switch (current.stage) {
    case "lead":
      actionPanel.append(actions(button("Review agreement", () => setStage("review", "Agreement opened for review."), true)));
      break;
    case "review":
      showTerms();
      actionPanel.append(actions(button("Agree", () => setStage("sign"), true), button("Disagree", () => setStage("deny")),
        button("Negotiate", () => setStage("negotiate"))));
      break;
    case "sign":
      showTerms();
      actionPanel.append(paragraph("Use the approved agreement and save the completed signature record here."),
        actions(button("Record sample signature", () => setStage("agreementEmail", `Sample signature recorded for agreement version ${current.version}.`), true),
          button("Back to agreement", () => setStage("review"))));
      break;
    case "agreementEmail":
      actionPanel.append(paragraph("The customer receives a secure signing link and a PDF copy. They may reply with the signed attachment."),
        actions(button("Send customer agreement", sendCustomerAgreement, true)));
      break;
    case "clientSigning":
      showClientSigning();
      break;
    case "returned":
      actionPanel.append(paragraph("The returned PDF is ready to file."),
        actions(button("Create purchase order", createPurchaseOrder, true)));
      break;
    case "queued": {
      showFiledAgreement();
      const deposit = numberInput("Cleared deposit on file", current.depositPaid ?? 0);
      actionPanel.append(deposit.field, actions(button("Record deposit", () => {
        if (!deposit.input.reportValidity()) return;
        current.depositPaid = number(deposit.input.value);
        current.history.push(`Cleared deposit recorded · ${usd(cents(current.depositPaid))}.`);
        render();
      }), button("Start design", () => setStage("work", "Design work started."), true)));
      break;
    }
    case "invoice":
      showInvoice();
      break;
    case "billed":
      showBilled();
      break;
    case "tradeoff":
      showTradeoff();
      break;
    case "ready":
      showCompletionChecklist();
      break;
    case "deny":
      showDenial();
      break;
    case "negotiate":
      showNegotiation();
      break;
    case "waiting":
      actionPanel.append(paragraph("The next step is to collect the client’s response to the revised terms."),
        actions(button("Load sample client acceptance", acceptSampleCounteroffer, true)));
      break;
    case "work":
      showWork();
      break;
    case "completed": {
      const record = projectFiles.get(`${current.purchaseOrder}/Completed`);
      actionPanel.append(paragraph(`Customer Projects / ${current.purchaseOrder} / Completed / ${record.name}`),
        fileLink(record, "Download completion record"));
      break;
    }
    case "declined":
      actionPanel.append(paragraph("The reason and client-facing email are saved in the order record."));
      break;
  }
}

document.getElementById("email-checkout-link").addEventListener("click", () => {
  const checkout = document.getElementById("invoice-checkout");
  if (checkout) checkout.open = true;
});
document.getElementById("reset-order").addEventListener("click", resetOrder);
resetOrder();
