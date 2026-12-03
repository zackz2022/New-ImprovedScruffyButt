import { calculateServiceCart, toCartLine } from "./pricing.js";

export function priceCheckout(catalog, selections) {
  if (!Array.isArray(selections) || selections.length < 1 || selections.length > 25) {
    throw new Error("Select between 1 and 25 service lines.");
  }
  const services = new Map(catalog.services.map(service => [service.id, service]));
  const addons = new Map(catalog.addons.map(addon => [addon.id, addon]));
  const normalized = selections.map(selection => {
    const { item_id: id, quantity, addon_ids: addonIds = [] } = selection || {};
    if (!services.has(id) || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100 ||
        !Array.isArray(addonIds) || addonIds.length > addons.size ||
        new Set(addonIds).size !== addonIds.length || addonIds.some(addonId => !addons.has(addonId))) {
      throw new Error("Choose a listed service, a quantity from 1 to 100, and distinct add-ons.");
    }
    return { item_id: id, quantity, addon_ids: [...addonIds].sort() };
  });
  const result = calculateServiceCart(normalized.map(({ item_id, quantity, addon_ids }) =>
    toCartLine(services.get(item_id), addon_ids.map(id => addons.get(id)), quantity)
  ));

  let subtotal = 0;
  let lineLabor = 0;
  const lines = result.lines.map((line, index) => {
    subtotal += line.base + line.addons;
    lineLabor += line.labor;
    return {
      name: line.name,
      quantity: line.quantity,
      addonNames: normalized[index].addon_ids.map(id => addons.get(id).name),
      base: line.base,
      addons: line.addons,
      labor: line.labor,
      total: line.base + line.addons + line.labor
    };
  });
  return {
    selections: normalized,
    summary: {
      currency: result.currency,
      lines,
      subtotal,
      laborAdjustment: result.totalLabor - lineLabor,
      discount: result.discount,
      total: result.total,
      dueNow: result.dueNow,
      balance: result.balance
    }
  };
}
