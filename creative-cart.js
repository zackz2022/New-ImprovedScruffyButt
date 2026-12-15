import { estimateServiceCart, serviceCatalog } from "./pricing.js";

const key = "scruffy-creative-cart-v1";
const scopeKey = "scruffy-creative-cart-scope-v1";
let cart = {};
let projectType = "individual";
let pageCount;

function restoreCart() {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || "{}") ?? {};
    cart = Object.fromEntries(Object.entries(saved).filter(([id, quantity]) =>
      serviceCatalog.has(id) && Number.isInteger(quantity) && quantity >= 1 && quantity <= 20
    ));
  } catch {
    // Continue with the in-memory selections when storage is unavailable.
  }
}

function restoreScope() {
  try {
    const scope = JSON.parse(localStorage.getItem(scopeKey) || "{}");
    projectType = scope?.projectType === "corporate" ? "corporate" : "individual";
    pageCount = Number.isSafeInteger(scope?.pageCount) && scope.pageCount >= 1 ? scope.pageCount : undefined;
  } catch {
    // Continue with the in-memory project scope when storage is unavailable.
  }
}

const money = cents => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const $ = id => document.getElementById(id);
let step = 0;

function save(storageKey, value) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(value));
    if (storageKey === key) document.dispatchEvent(new Event("scruffy-cart-change"));
    $("cart-storage").textContent = "Selections saved on this device.";
  } catch {
    $("cart-storage").textContent = "Device storage unavailable; selections are temporary.";
  }
}

function render({ updateRows = true } = {}) {
  const entries = Object.entries(cart);
  const estimate = entries.length
    ? estimateServiceCart(entries.map(([id, quantity]) => ({ id, quantity })), { projectType, pageCount })
    : { subtotal: 0, hours: 0, labor: 0, deposit: 0, initial: 0, remaining: 0, minimumTotal: 0 };

  const { subtotal, hours, labor, deposit, initial, remaining, minimumTotal, brandingFee = 0, discount = 0, laborTier = "none" } = estimate;
  const billedHours = Math.max(hours, estimate.prepaidHours || 0);
  $("cart-project-type").value = projectType;
  $("cart-website-scope").hidden = !estimate.websitePages;
  if (estimate.websitePages) {
    $("cart-page-count").min = estimate.minimumWebsitePages;
    $("cart-page-count").value = estimate.websitePages;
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
    "35% base deposit (when applicable): " + money(deposit),
    "Agreed labor allowance: " + billedHours + " hours / " + money(labor) + " (" + laborTier + ")",
    "Branding-kit nonrefundable fees: " + money(brandingFee),
    "Eligible discount: " + money(discount),
    "Due upfront: " + money(initial),
    "Remaining agreed project balance: " + money(remaining),
    "Estimated project total: " + money(minimumTotal),
    "Estimate only. Hourly labor is $65/hour for non-package services. Flat-price packages include no automatic labor charge. Final scope approval required."
  ].join("\n");
  $("cart-totals").textContent = "Subtotal " + money(subtotal) + " | Due upfront " + money(initial) +
    " | Remaining balance " + money(remaining) + " | Agreed labor " + billedHours + " hrs (" + money(labor) +
    ") | Branding fees " + money(brandingFee) + " | Discount " + money(discount) + " | Project total " + money(minimumTotal);

  if (updateRows) renderRows(entries);

  $("cart-next").disabled = !entries.length;
  if (!entries.length && step > 0) step = 0;
  const showInquiry = step === 2 && entries.length > 0;
  $("cart-inquiry").hidden = !showInquiry;
  $("cart-inquiry-help").hidden = !showInquiry;
  for (let index = 0; index < 3; index++) {
    $("cart-step-" + index).hidden = index !== step;
  }
  $("cart-back").disabled = step === 0;
  $("cart-next").hidden = step === 2;
  $("cart-stage").textContent = ["Customize", "Review", "Request a quote"][step];
}

$("cart-inquiry").addEventListener("click", () => {
  const estimate = estimateServiceCart(Object.entries(cart).map(([id, quantity]) => ({id, quantity})),
    {projectType, pageCount});
  try {
    const snapshot = {at: Date.now(), cart, projectType: estimate.corporate || projectType === "corporate" ? "corporate" : "individual",
      pages: estimate.websitePages || null, notes: $("cart-notes").value.slice(0, 1400)};
    sessionStorage.setItem("scruffy-request-cart-handoff-v1", JSON.stringify(snapshot));
  } catch {
    // The request form asks for scope and notes when transfer is unavailable.
  }
});

function renderRows(entries) {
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
      restoreCart();
      if (id in cart && Number.isInteger(nextQuantity) && nextQuantity >= 1 && nextQuantity <= 20) {
        cart[id] = nextQuantity;
        save(key, cart);
      }
      if (id in cart) {
        input.value = cart[id];
        render({ updateRows: false });
      } else {
        render();
      }
    });
    input.dataset.serviceId = id;
    label.append(input);
    remove.type = "button";
    remove.textContent = "Remove";
    remove.addEventListener("click", () => {
      restoreCart();
      delete cart[id];
      save(key, cart);
      render();
      $("cart-catalog").focus();
    });
    row.append(label, remove);
    $("cart-items").append(row);
  }
}

function refreshCart() {
  restoreCart();
  restoreScope();
  render();
}

for (const [id, service] of serviceCatalog) {
  const option = document.createElement("option");
  option.value = id;
  option.textContent = service.name + " — " + money(service.price * 100);
  $("cart-catalog").append(option);
}

$("cart-project-type").addEventListener("change", () => {
  const nextProjectType = $("cart-project-type").value;
  restoreScope();
  projectType = nextProjectType;
  save(scopeKey, { projectType, pageCount });
  render({ updateRows: false });
});
$("cart-page-count").addEventListener("change", () => {
  const pages = $("cart-page-count").valueAsNumber;
  restoreScope();
  if (Number.isSafeInteger(pages) && pages >= 1) {
    pageCount = pages;
    save(scopeKey, { projectType, pageCount });
  }
  render({ updateRows: false });
});

$("cart-add").addEventListener("click", () => {
  const id = $("cart-catalog").value;
  if (!serviceCatalog.has(id)) return;
  restoreCart();
  let previousQuantity = 0;
  if (id.startsWith("p:")) {
    const prefix = id.slice(0, id.lastIndexOf(":") + 1);
    for (const existingId of Object.keys(cart)) {
      if (existingId !== id && existingId.startsWith(prefix)) {
        previousQuantity = Math.max(previousQuantity, cart[existingId]);
        delete cart[existingId];
      }
    }
  }
  cart[id] = previousQuantity || Math.min(20, (cart[id] || 0) + 1);
  save(key, cart);
  render();
});
$("cart-back").onclick = () => {
  step = Math.max(0, step - 1);
  refreshCart();
};
$("cart-next").onclick = () => {
  restoreCart();
  restoreScope();
  if (Object.keys(cart).length) {
    step = Math.min(2, step + 1);
    render();
  }
};
$("cart-clear").onclick = () => {
  cart = {};
  projectType = "individual";
  pageCount = undefined;
  step = 0;
  save(key, cart);
  save(scopeKey, { projectType, pageCount });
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
window.addEventListener("storage", event => {
  if (event.key === key || event.key === scopeKey || event.key === null) refreshCart();
});
window.addEventListener("pageshow", refreshCart);
refreshCart();
