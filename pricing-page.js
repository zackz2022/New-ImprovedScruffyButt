import { serviceCatalog } from "./pricing.js";

const selections = new Map();
const list = document.getElementById("price-selection");
const summary = document.getElementById("quote-summary");
const total = document.getElementById("price-total");
const status = document.getElementById("quote-copy-status");
const clickStatus = document.getElementById("price-click-status");
const extras = document.querySelectorAll("[data-extra]");
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const buttonPrice = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

function render() {
  list.replaceChildren();
  let subtotal = 0;
  const lines = [];
  for (const [box, { service }] of selections) {
    subtotal += service.price;
    const line = service.name + " — " + dollars.format(service.price);
    lines.push(line);

    const item = document.createElement("li");
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "Remove";
    remove.setAttribute("aria-label", "Remove " + service.name);
    remove.addEventListener("click", () => {
      selections.delete(box);
      box.checked = false;
      render();
    });
    item.append(line + " ", remove);
    list.append(item);
  }
  total.textContent = "Base and add-on subtotal: " + dollars.format(subtotal);
  summary.value = [...lines, total.textContent].join("\n");
}

function clearExtras() {
  selections.clear();
  extras.forEach(box => { box.checked = false; });
  render();
}

for (const button of document.querySelectorAll("[data-group][data-row][data-tier]")) {
  const { group, row, tier } = button.dataset;
  const id = `p:${group}:${row}:${tier}`;
  const service = serviceCatalog.get(id);
  if (!service) continue;
  button.textContent = buttonPrice.format(service.price) + " +";
  button.setAttribute("aria-label", `Add ${service.name} for ${dollars.format(service.price)}`);
  button.disabled = false;
  button.addEventListener("click", () => {
    const added = window.scruffyAddSelections([id], { selectTier: true });
    status.textContent = added
      ? service.name + " added to Creative Cart."
      : "Unable to save cart. Check browser storage settings.";
    clickStatus.textContent = status.textContent;
  });
}

for (const box of extras) {
  const id = "e:" + box.dataset.extra;
  const service = serviceCatalog.get(id);
  if (!service) continue;
  box.labels[0].querySelector("[data-extra-label]").textContent = service.name + " — " + buttonPrice.format(service.price);
  box.disabled = false;
  box.addEventListener("change", () => {
    if (box.checked) selections.set(box, { id, service });
    else selections.delete(box);
    render();
  });
}

document.getElementById("price-clear").addEventListener("click", clearExtras);
document.getElementById("quote-copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(summary.value);
    status.textContent = "Quote copied. Paste it into the project inquiry form.";
  } catch {
    summary.focus();
    summary.select();
    status.textContent = "Select and copy the quote manually.";
  }
});
document.getElementById("price-add-cart").addEventListener("click", () => {
  if (!selections.size) {
    status.textContent = "Select customization add-ons first.";
    return;
  }
  if (window.scruffyAddSelections([...selections.values()].map(({ id }) => id))) {
    clearExtras();
    status.textContent = "Added to Creative Cart. Continue shopping or open your cart.";
  } else {
    status.textContent = "Unable to save cart. Check browser storage settings.";
  }
});
render();
