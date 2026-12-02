const clientEmail = document.getElementById("client-email").textContent;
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
  deny: "Review denial",
  negotiate: "Draft counteroffer",
  waiting: "Awaiting client response",
  declined: "Declined",
  work: "In progress",
  completed: "Complete"
};

let current;

function resetOrder() {
  current = {
    stage: "lead",
    terms: originalTerms.map(row => [...row]),
    proposal: [],
    version: 1,
    payment: null,
    transfer: false,
    delivered: false,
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

function recordEmail(subject, body) {
  current.email = { subject, body };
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

function recordPayment() {
  current.payment = new Date();
  const reviewDate = new Date(current.payment.getTime() + 72 * 60 * 60 * 1000);
  current.history.push(`Sample payment recorded. Review email is due ${reviewDate.toLocaleString()}.`);
  recordEmail("How was your Scruffy Butt Digital Designs purchase?",
    "Hi Jamie,\n\nThank you for shopping with us. You’re invited to leave a review. You can share a star rating, your feedback, and an optional picture.\n\nScruffy Butt Digital Designs");
  render();
}

function showWork() {
  const paid = button(current.payment ? "Payment recorded" : "Record cleared payment", recordPayment);
  paid.disabled = Boolean(current.payment);
  const delivery = button(current.delivered ? "Design delivered" : "Record design delivery", () => {
    current.delivered = true;
    current.history.push("Final design delivery recorded.");
    render();
  });
  delivery.disabled = current.delivered;
  const copyright = button(current.transfer ? "Rights transfer recorded" : "Record signed rights transfer", () => {
    current.transfer = true;
    current.history.push("Signed copyright transfer recorded.");
    render();
  });
  copyright.disabled = current.transfer || !current.payment;
  const complete = button("Complete order", () => setStage("completed", "Order marked complete."), true);
  complete.disabled = !(current.payment && current.transfer && current.delivered);
  actionPanel.append(paragraph("Record cleared payment, final delivery, and the signed rights transfer before marking the order complete."),
    actions(paid, delivery, copyright, complete));
}

function render() {
  document.getElementById("order-status").textContent = labels[current.stage];
  historyList.replaceChildren(...current.history.map(entry => {
    const item = document.createElement("li");
    item.textContent = entry;
    return item;
  }));
  emailPanel.hidden = !current.email;
  if (current.email) {
    document.getElementById("email-recipient").textContent = `To · ${clientEmail}`;
    document.getElementById("email-subject").textContent = current.email.subject;
    document.getElementById("email-body").textContent = current.email.body;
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
        actions(button("Record sample signature", () => setStage("work", `Sample signature recorded for agreement version ${current.version}.`), true),
          button("Back to agreement", () => setStage("review"))));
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
    case "completed":
      actionPanel.append(paragraph("Final delivery, cleared payment, and signed rights transfer are recorded."));
      break;
    case "declined":
      actionPanel.append(paragraph("The reason and client-facing email are saved in the order record."));
      break;
  }
}

document.getElementById("reset-order").addEventListener("click", resetOrder);
resetOrder();
