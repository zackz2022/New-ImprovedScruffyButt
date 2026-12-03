import { serviceCatalog } from "./pricing.js";

const summary = document.getElementById("bundle-summary");
const total = document.getElementById("bundle-total");
const name = document.getElementById("bundle-name");
const status = document.getElementById("bundle-status");
const copy = document.getElementById("bundle-copy");
const options = document.getElementById("bundle-options");
const addons = new Map();
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
let selected;

function chosenAddons() {
  return [...addons].filter(([box]) => box.checked).map(([, addon]) => addon);
}

function render() {
  if (!selected) return;
  const extras = chosenAddons();
  const subtotal = selected.service.price + extras.reduce((sum, { service }) => sum + service.price, 0);
  name.textContent = selected.service.name;
  total.textContent = "Base and add-on subtotal: " + dollars.format(subtotal);
  summary.value = [
    selected.service.name,
    selected.service.description,
    ...extras.map(({ service }) => service.name + " +" + dollars.format(service.price)),
    total.textContent
  ].join("\n");
}

function resetAddons(disabled) {
  for (const box of addons.keys()) {
    box.disabled = disabled;
    box.checked = false;
  }
}

for (const box of document.querySelectorAll("[data-addon]")) {
  const id = "a:" + box.dataset.addon;
  const service = serviceCatalog.get(id);
  if (!service) continue;
  addons.set(box, { id, service });
  box.labels[0].querySelector("[data-addon-label]").textContent =
    service.name + " (+" + dollars.format(service.price) + ")";
  box.addEventListener("change", render);
}

for (const button of document.querySelectorAll("[data-bundle]")) {
  const id = "b:" + button.dataset.bundle;
  const service = serviceCatalog.get(id);
  if (!service) continue;
  const card = button.closest("article");
  card.querySelector("[data-bundle-price]").textContent = "From " + dollars.format(service.price);
  card.querySelector("[data-bundle-description]").textContent = service.description;
  button.disabled = false;
  button.addEventListener("click", () => {
    selected = { id, service };
    resetAddons(false);
    copy.disabled = false;
    render();
    options.scrollIntoView();
  });
}

copy.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(summary.value);
    status.textContent = "Copied. Paste into the inquiry form.";
  } catch {
    summary.focus();
    summary.select();
    status.textContent = "Copy the selected text manually.";
  }
});

document.getElementById("bundle-add-cart").addEventListener("click", () => {
  if (!selected) {
    status.textContent = "Choose a package first.";
    return;
  }
  if (window.scruffyAddSelections([selected.id, ...chosenAddons().map(({ id }) => id)])) {
    selected = undefined;
    resetAddons(true);
    copy.disabled = true;
    summary.value = "";
    name.textContent = "Choose another package";
    total.textContent = "";
    status.textContent = "Added to Creative Cart.";
  } else {
    status.textContent = "Unable to save cart. Check browser storage settings.";
  }
});
