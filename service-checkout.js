import catalog from "./checkout-catalog-browser.mjs";
import { reviewReasons } from "./custom-orders/pricing-review.mjs";
import { ADDON_RATIO_CENTS, priceCheckout } from "./pricing.js";

const form = document.querySelector("#service-checkout");
const api = form.dataset.api;
const fields = document.querySelector("#service-lines");
const addButton = document.querySelector("#add-service");
const payButton = document.querySelector("#confirm-payment");
const status = document.querySelector("#checkout-status");
const reviewPanel = document.querySelector("#checkout-review");
const reviewEmail = document.querySelector("#checkout-review-email");
const connectionStatus = document.querySelector("#checkout-connection-status");
const retryConnection = document.querySelector("#retry-connection");
const removeSelect = document.querySelector("#remove-service-select");
const removeButton = document.querySelector("#remove-service");
const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const money = cents => currency.format(cents / 100);
const storageKey = "scruffy-service-sandbox-checkout";
let checkoutReady = false;
let busy = false;
let calculation;

function addService(previous) {
  const row = document.querySelector("#service-template").content.firstElementChild.cloneNode(true);
  const select = row.querySelector("select");
  select.add(new Option("Choose a service", ""));
  for (const service of catalog.services) {
    select.add(new Option(service.name + " – " + money(service.baseCents) + " base", service.id));
  }
  select.value = previous?.item_id || "";
  row.querySelector('[name="quantity"]').value = previous?.quantity || 1;
  for (const addon of catalog.addons) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.name = "addon";
    input.value = addon.id;
    input.checked = previous?.addon_ids?.includes(addon.id) || false;
    const rate = addon.percentOfBase ? addon.percentOfBase + "% of base" :
      money(Math.max(addon.priceCents, Math.round(addon.hours * ADDON_RATIO_CENTS)));
    label.append(input, " " + addon.name + " (" + rate + ")");
    row.querySelector(".checkout-addon-list").append(label);
  }
  fields.append(row);
  return select;
}

function renderSummary(summary) {
  const empty = document.querySelector("#checkout-summary-empty");
  const list = document.querySelector("#checkout-breakdown");
  const totals = document.querySelector("#checkout-totals");
  empty.hidden = Boolean(summary);
  list.replaceChildren();
  totals.replaceChildren();
  totals.hidden = !summary;
  if (!summary) return;
  for (const line of summary.lines) {
    const item = document.createElement("li");
    const details = document.createElement("small");
    item.textContent = `${line.quantity} × ${line.name} · ${money(line.total)}`;
    details.textContent = `Base ${money(line.base)} · Add-ons ${money(line.addons)} · Labor ${money(line.labor)}`;
    if (line.addonNames.length) details.textContent += " · " + line.addonNames.join(", ");
    item.append(document.createElement("br"), details);
    list.append(item);
  }
  const rows = [
    ["Service and add-on subtotal", summary.subtotal],
    ["Labor", summary.lines.reduce((total, line) => total + line.labor, 0)],
    ...(summary.laborAdjustment ? [["Agreed project labor allowance", summary.laborAdjustment]] : []),
    ...(summary.brandingFee ? [["Nonrefundable branding-kit fee", summary.brandingFee]] : []),
    ["Eligible discount", -summary.discount || 0],
    ["Full order total", summary.total],
    ["Due now", summary.dueNow],
    ["Remaining balance", summary.balance]
  ];
  for (const [label, amount] of rows) {
    const term = document.createElement("dt");
    const value = document.createElement("dd");
    term.textContent = label;
    value.textContent = money(amount);
    if (label === "Full order total" || label === "Due now") term.className = value.className = "order-total";
    totals.append(term, value);
  }
}

function render() {
  const rows = [...fields.children];
  const items = rows.map((row, index) => {
    row.querySelector("legend").textContent = "Service " + (index + 1);
    return {
      item_id: row.querySelector("select").value,
      quantity: row.querySelector('[name="quantity"]').valueAsNumber,
      addon_ids: [...row.querySelectorAll("input:checked")].map(input => input.value)
    };
  });
  calculation = undefined;
  if (items.some(item => item.item_id)) {
    try {
      calculation = priceCheckout(catalog, items.filter(item => item.item_id));
      document.querySelector("#checkout-summary-empty").textContent = "Choose a service to see pricing.";
    } catch (error) {
      document.querySelector("#checkout-summary-empty").textContent = error.message;
    }
  }
  renderSummary(calculation?.summary);
  addButton.disabled = rows.length >= 25;
  const previousSelection = removeSelect.value;
  removeSelect.replaceChildren();
  const placeholder = new Option("Choose a service to remove", "");
  removeSelect.add(placeholder);
  rows.forEach((row, index) => {
    const serviceLabel = row.querySelector("select").selectedOptions[0]?.textContent || "Unselected service";
    removeSelect.add(new Option("Service " + (index + 1) + ": " + serviceLabel, String(index)));
  });
  removeSelect.value = rows[Number(previousSelection)] && previousSelection !== ""
    ? previousSelection : "";
  removeButton.disabled = busy || removeSelect.value === "";
  const needsReview = Boolean(calculation && reviewReasons(catalog, calculation.selections).length);
  reviewPanel.hidden = !needsReview;
  reviewEmail.required = needsReview;
  reviewEmail.disabled = !needsReview;
  payButton.textContent = needsReview ? "Request pricing review" : "Continue to PayPal Sandbox";
  payButton.disabled = busy || !checkoutReady || !calculation?.summary.dueNow ||
    !form.checkValidity() || items.some(item => !item.item_id);
}

async function request(path, body) {
  let response;
  try {
    response = await fetch(new URL(path, api), {
      cache: "no-store",
      ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {})
    });
  } catch {
    throw new Error("Cannot connect to the PayPal Sandbox service. Check the connection or retry.");
  }
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error("The sandbox service returned an unexpected response. Retry the connection.");
  }
  if (!response.ok) throw new Error(data.error || "Sandbox Checkout could not finish the request.");
  return data;
}

async function checkConnection() {
  checkoutReady = false;
  connectionStatus.textContent = "Checking secure PayPal Sandbox connection…";
  retryConnection.hidden = true;
  render();
  if (!api) {
    connectionStatus.textContent = "The sandbox connection address is not configured.";
    retryConnection.hidden = false;
    return false;
  }
  try {
    const readiness = await request("/health");
    checkoutReady = readiness.sandboxReady === true;
    connectionStatus.textContent = checkoutReady
      ? "PayPal Sandbox is connected. Choose a service to continue."
      : "The sandbox is not ready for payments yet. Retry after configuration is complete.";
  } catch (error) {
    connectionStatus.textContent = error.message;
  }
  retryConnection.hidden = checkoutReady;
  render();
  return checkoutReady;
}

async function restore() {
  const params = new URLSearchParams(location.search);
  const returned = params.get("checkout");
  const saved = JSON.parse(sessionStorage.getItem(storageKey) || "null");
  if (saved?.items) saved.items.forEach(addService);
  if (!fields.children.length) addService();
  render();
  if (!api) {
    status.textContent = "You can review prices here. Sandbox checkout is awaiting connection.";
    return;
  }
  if (!(await checkConnection())) {
    status.textContent = "PayPal Sandbox payments are unavailable until the connection is ready.";
    return;
  }
  if (returned === "cancel") {
    status.textContent = "PayPal checkout was canceled.";
    history.replaceState(null, "", location.pathname);
    return;
  }
  if (returned !== "approved") return;
  if (!saved || params.get("request_id") !== saved.id || !params.get("token")) {
    status.textContent = "Open the browser tab where this sandbox checkout started.";
    return;
  }
  busy = true;
  render();
  status.textContent = "Checking the PayPal sandbox payment…";
  try {
    const result = await request("/api/checkout/capture", { request_id: saved.id, order_id: params.get("token") });
    if (result.status !== "captured") throw new Error("The sandbox payment has not been confirmed.");
    status.textContent = `Sandbox payment confirmed · ${money(result.summary.dueNow)} captured.`;
    sessionStorage.removeItem(storageKey);
    history.replaceState(null, "", location.pathname);
    renderSummary(result.summary);
    payButton.disabled = true;
  } catch (error) {
    busy = false;
    status.textContent = error.message;
    render();
  }
}

addButton.addEventListener("click", () => {
  addService().focus();
  render();
});
removeSelect.addEventListener("change", () => {
  removeButton.disabled = removeSelect.value === "" || busy;
});
removeButton.addEventListener("click", () => {
  const index = Number(removeSelect.value);
  if (removeSelect.value === "" || !fields.children[index]) return;
  fields.children[index].remove();
  render();
  addButton.focus();
});
retryConnection.addEventListener("click", async () => {
  retryConnection.disabled = true;
  try {
    const ready = await checkConnection();
    status.textContent = ready ? "" : "PayPal Sandbox payments are still unavailable.";
  } finally {
    retryConnection.disabled = false;
  }
});
form.addEventListener("input", render);
form.addEventListener("submit", async event => {
  event.preventDefault();
  if (payButton.disabled) return;
  busy = true;
  render();
  const { selections, summary } = calculation;
  const items = JSON.stringify(selections);
  const needsReview = reviewReasons(catalog, selections).length > 0;
  status.textContent = needsReview ? "Recording the pricing review request…" : "Opening PayPal Sandbox…";
  try {
    const previous = JSON.parse(sessionStorage.getItem(storageKey) || "null");
    const id = previous && JSON.stringify(previous.items) === items ? previous.id : crypto.randomUUID();
    sessionStorage.setItem(storageKey, JSON.stringify({ id, items: selections }));
    const result = await request("/api/checkout", {
      request_id: id, items: selections, expected_total: summary.total, expected_due_now: summary.dueNow,
      ...(needsReview ? { email: reviewEmail.value } : {})
    });
    if(result.reviewRequired){
      busy=false;
      render();
      status.textContent="Pricing review requested. No payment has been collected.";
      return;
    }
    const approval = new URL(result.approvalUrl);
    if (approval.origin !== "https://www.sandbox.paypal.com") throw new Error("Invalid PayPal sandbox address.");
    location.assign(approval.href);
  } catch (error) {
    busy = false;
    status.textContent = error.message;
    render();
  }
});

restore().catch(error => {
  if (!fields.children.length) addService();
  status.textContent = error.message || "Sandbox checkout is temporarily unavailable.";
  render();
});
