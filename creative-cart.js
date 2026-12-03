import { estimateServiceCart, serviceCatalog } from "./service-pricing.mjs";

const key = "scruffy-creative-cart-v1";
const scopeKey = "scruffy-creative-cart-scope-v1";
const cart = {};
let projectType = "individual";
let pageCount;
try {
  const saved = JSON.parse(localStorage.getItem(key) || "{}");
  for (const [id, quantity] of Object.entries(saved)) {
    if (serviceCatalog.has(id) && Number.isInteger(quantity) && quantity >= 1 && quantity <= 20) {
      cart[id] = quantity;
    }
  }
  const scope = JSON.parse(localStorage.getItem(scopeKey) || "{}");
  if (scope?.projectType === "corporate") projectType = "corporate";
  if (Number.isSafeInteger(scope?.pageCount) && scope.pageCount >= 1) pageCount = scope.pageCount;
} catch {
  // Invalid or unavailable storage starts with an empty cart.
}

const money = cents => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const $ = id => document.getElementById(id);
let step = 0;

function save() {
  try {
    localStorage.setItem(key, JSON.stringify(cart));
    localStorage.setItem(scopeKey, JSON.stringify({ projectType, pageCount }));
    document.dispatchEvent(new Event("scruffy-cart-change"));
    $("cart-storage").textContent = "Selections saved on this device.";
  } catch {
    $("cart-storage").textContent = "Device storage unavailable; selections are temporary.";
  }
}

function render() {
  const entries = Object.entries(cart);
  const estimate = entries.length
    ? estimateServiceCart(entries.map(([id, quantity]) => ({ id, quantity })), { projectType, pageCount })
    : { subtotal: 0, hours: 0, labor: 0, deposit: 0, initial: 0, remaining: 0, minimumTotal: 0 };

  const { subtotal, hours, labor, deposit, initial, remaining, minimumTotal } = estimate;
  $("cart-website-scope").hidden = !estimate.websitePages;
  if (estimate.websitePages) {
    $("cart-page-count").min = estimate.minimumWebsitePages;
    $("cart-page-count").value = estimate.websitePages;
  } else {
    pageCount = undefined;
  }
  const lines = entries.map(([id, quantity]) => {
    const service = serviceCatalog.get(id);
    return service.name + " × " + quantity + " — " + money(service.price * 100 * quantity);
  });
  $("cart-summary").value = [
    "Project type: " + (estimate.corporate || projectType === "corporate" ? "Corporate" : "Individual / non-corporate"),
    ...(estimate.websitePages ? ["Website pages: " + estimate.websitePages] : []),
    ...lines,
    "Subtotal: " + money(subtotal),
    "35% service deposit: " + money(deposit),
    "Required labor: " + hours + " hours / " + money(labor),
    "Due upfront: " + money(initial),
    "Remaining base balance: " + money(remaining),
    "Minimum total: " + money(minimumTotal),
    "Estimate only. Prepaid labor is $100/hour. Final approval required."
  ].join("\n");
  $("cart-totals").textContent = "Subtotal " + money(subtotal) + " | Due upfront " + money(initial) +
    " | Remaining base " + money(remaining) + " | Prepaid labor " + hours + " hrs (" + money(labor) +
    ") | Minimum total " + money(minimumTotal);

  $("cart-items").replaceChildren();
  for (const [id, quantity] of entries) {
    const service = serviceCatalog.get(id);
    const row = document.createElement("div");
    const label = document.createElement("label");
    const input = document.createElement("input");
    const remove = document.createElement("button");
    label.textContent = service.name + " — " + money(service.price * 100) + " × ";
    input.type = "number";
    input.min = "1";
    input.max = "20";
    input.value = quantity;
    input.addEventListener("change", () => {
      const nextQuantity = Number(input.value);
      if (Number.isInteger(nextQuantity) && nextQuantity >= 1 && nextQuantity <= 20) {
        cart[id] = nextQuantity;
      }
      render();
    });
    label.append(input);
    remove.type = "button";
    remove.textContent = "Remove";
    remove.addEventListener("click", () => {
      delete cart[id];
      render();
    });
    row.append(label, remove);
    $("cart-items").append(row);
  }

  $("cart-next").disabled = !entries.length;
  $("cart-inquiry").hidden = step !== 2 || !entries.length;
  for (let index = 0; index < 3; index++) {
    $("cart-step-" + index).hidden = index !== step;
  }
  $("cart-back").disabled = step === 0;
  $("cart-next").hidden = step === 2;
  $("cart-stage").textContent = ["Customize", "Review", "Payment review"][step];
  save();
}

for (const [id, service] of serviceCatalog) {
  const option = document.createElement("option");
  option.value = id;
  option.textContent = service.name + " — " + money(service.price * 100);
  $("cart-catalog").append(option);
}

$("cart-project-type").value = projectType;
$("cart-project-type").addEventListener("change", () => {
  projectType = $("cart-project-type").value;
  render();
});
$("cart-page-count").addEventListener("change", () => {
  const pages = $("cart-page-count").valueAsNumber;
  if (Number.isSafeInteger(pages) && pages >= 1) pageCount = pages;
  render();
});

$("cart-add").addEventListener("click", () => {
  const id = $("cart-catalog").value;
  if (!serviceCatalog.has(id)) return;
  if (id.startsWith("p:")) {
    const prefix = id.slice(0, id.lastIndexOf(":") + 1);
    for (const existingId of Object.keys(cart)) {
      if (existingId !== id && existingId.startsWith(prefix)) delete cart[existingId];
    }
  }
  cart[id] = Math.min(20, (cart[id] || 0) + 1);
  render();
});
$("cart-back").onclick = () => {
  step = Math.max(0, step - 1);
  render();
};
$("cart-next").onclick = () => {
  if (Object.keys(cart).length) {
    step = Math.min(2, step + 1);
    render();
  }
};
$("cart-clear").onclick = () => {
  for (const id of Object.keys(cart)) delete cart[id];
  projectType = "individual";
  $("cart-project-type").value = projectType;
  step = 0;
  render();
};
$("cart-copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText($("cart-summary").value + "\nSpecifications: " + $("cart-notes").value);
    $("cart-status").textContent = "Copied. Paste into your inquiry.";
  } catch {
    $("cart-summary").focus();
    $("cart-summary").select();
    $("cart-status").textContent = "Copy summary manually; include specifications separately.";
  }
};
render();
