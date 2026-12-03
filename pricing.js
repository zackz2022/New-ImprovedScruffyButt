// pricing.js — Scruffy Butt Digital Designs
// Pure ES module. No dependencies, no Worker APIs. Runs in the browser or in a Worker.
// This is the exact engine deployed in scruffybutt-services-paypal (pricing.mjs).

export const HOURLY_CENTS = 6500;            // $65/hr labor
export const ADDON_RATIO_CENTS = 10000;      // $100/hr add-on ratio
export const FULL_PAYMENT_THRESHOLD = 85000; // $850
export const UPFRONT_PERCENT = 65;
export const FEE_PERCENT = 15;
export const BRANDING_DEPOSIT_CENTS = 7500;  // $75 per branding item
export const BRANDING_PERCENT = 35;
export const DISCOUNT_PERCENT = 20;
export const LABOR_CAP_MULTIPLIER = 2;
export const FLOOR_SMALL_HOURS = 4;
export const FLOOR_LARGE_HOURS = 14;

const percent = (n, p) => Math.floor((n * p + 50) / 100);
const isInt = (n) => Number.isSafeInteger(n);

export function calculateServiceCart(items, options = {}) {
  if (!Array.isArray(items) || !items.length || items.length > 100) throw new Error("Invalid cart");

  const lines = [];
  let packageCount = 0, brandingQty = 0, brandingBase = 0, hasCorporate = false;
  let graphicCount = 0, addonCount = 0, simpleCount = 0;

  for (const item of items) {
    const { id, name, type, quantity, baseCents, addonCents = 0, hours = 0, isPackage = false, isCorporate = false, addons = [] } = item;

    if (typeof id !== "string" || !id) throw new Error("Invalid catalog item: id");
    if (typeof name !== "string" || !name) throw new Error("Invalid catalog item: name");
    if (!isInt(quantity) || quantity < 1 || quantity > 100) throw new Error("Invalid quantity");
    if (!isInt(baseCents) || baseCents < 0 || baseCents > 100000000) throw new Error("Invalid baseCents");
    if (!isInt(addonCents) || addonCents < 0 || addonCents > 100000000) throw new Error("Invalid addonCents");
    if (typeof hours !== "number" || !Number.isFinite(hours) || hours < 0 || hours > 1000) throw new Error("Invalid hours");
    if (!Array.isArray(addons)) throw new Error("Invalid addons");

    let unitAddonCents = 0, unitAddonHours = 0;
    for (const a of addons) {
      const ah = Number(a.hours) || 0;
      const ap = Number(a.priceCents) || 0;
      if (a.percentOfBase) unitAddonCents += percent(baseCents, Number(a.percentOfBase) || 0);
      else unitAddonCents += Math.max(ap, Math.round(ah * ADDON_RATIO_CENTS));
      unitAddonHours += ah;
      if (a.isGraphic) graphicCount += quantity;
    }
    addonCount += addons.length * quantity;

    const base = baseCents * quantity;
    const addonsTotal = unitAddonCents * quantity;
    const unitHours = hours + unitAddonHours;
    const rawLabor = isPackage ? 0 : Math.round(unitHours * HOURLY_CENTS) * quantity;
    const corporate = isCorporate || type === "corporate";
    const cap = corporate ? Infinity : base * LABOR_CAP_MULTIPLIER;
    const labor = Math.min(rawLabor, cap);

    lines.push({ id, name, type, quantity, base, addons: addonsTotal, labor, unitHours, laborCapped: rawLabor > labor, rawLabor, isPackage: !!isPackage, isCorporate: corporate });

    if (isPackage) packageCount += 1;
    if (type === "branding") { brandingQty += quantity; brandingBase += base; }
    if (corporate) hasCorporate = true;
    if (!isPackage && type !== "maintenance") simpleCount += 1;
  }

  const sumLineLabor = lines.reduce((s, l) => s + l.labor, 0);
  const baseAndAddons = lines.reduce((s, l) => s + l.base + l.addons, 0);

  let floorHours = 0;
  if (simpleCount >= 9) floorHours = FLOOR_LARGE_HOURS;
  else if (simpleCount >= 3) floorHours = FLOOR_SMALL_HOURS;
  else if (simpleCount >= 1 && addonCount >= 3) floorHours = FLOOR_SMALL_HOURS;

  const brandingBundle = brandingQty >= 2 || (brandingQty >= 1 && graphicCount >= 2);
  if (brandingBundle) floorHours = Math.max(floorHours, FLOOR_SMALL_HOURS);

  const totalLabor = Math.max(sumLineLabor, floorHours * HOURLY_CENTS);
  const grossTotal = baseAndAddons + totalLabor;

  const onlyPackages = lines.every((l) => l.isPackage);
  let upfrontPercent;
  if (packageCount >= 2) upfrontPercent = UPFRONT_PERCENT;
  else if (packageCount === 1 && onlyPackages) upfrontPercent = 100;
  else if (grossTotal < FULL_PAYMENT_THRESHOLD) upfrontPercent = 100;
  else upfrontPercent = UPFRONT_PERCENT;

  const discountEligible = grossTotal > FULL_PAYMENT_THRESHOLD || packageCount >= 2;
  const upfrontLabor = percent(totalLabor, upfrontPercent);
  const discount = discountEligible ? percent(upfrontLabor, DISCOUNT_PERCENT) : 0;
  const total = grossTotal - discount;

  const candidates = [];
  candidates.push({ label: upfrontPercent === 100 ? "Full payment" : "Standard deposit", cents: percent(total, upfrontPercent) });
  if (brandingQty > 0 && !brandingBundle) {
    candidates.push({ label: "Branding deposit", cents: BRANDING_DEPOSIT_CENTS * brandingQty + percent(brandingBase, BRANDING_PERCENT) });
  }
  if (hasCorporate) {
    candidates.push({ label: "Corporate labor upfront", cents: Math.max(totalLabor, percent(total, UPFRONT_PERCENT)) });
  }

  const winner = candidates.reduce((a, b) => (b.cents > a.cents ? b : a));
  let dueNow = Math.min(winner.cents, total);
  if (total < FULL_PAYMENT_THRESHOLD) dueNow = total;

  const payments = [];
  if (dueNow >= total) {
    payments.push({ label: "Full payment", cents: total });
  } else {
    const fee = percent(total, FEE_PERCENT);
    if (dueNow <= fee) {
      payments.push({ label: "15% non-refundable fee", cents: dueNow });
    } else {
      payments.push({ label: "15% non-refundable fee", cents: fee });
      payments.push({ label: "50% project payment", cents: dueNow - fee });
    }
  }

  return {
    currency: "USD",
    lines,
    payments,
    grossTotal,
    discount,
    discountEligible,
    totalLabor,
    floorHours,
    brandingBundle,
    total,
    dueNow,
    balance: total - dueNow,
    upfrontPercent,
    depositRule: winner.label
  };
}

// Convenience: turn a catalog service + selected add-ons into a cart line.
export function toCartLine(service, addons = [], quantity = 1) {
  return {
    id: service.id,
    name: service.name,
    type: service.type,
    quantity,
    baseCents: service.baseCents,
    hours: service.effortHours,
    isPackage: !!service.isPackage,
    isCorporate: !!service.isCorporate,
    addons: addons.map((a) => ({
      id: a.id,
      name: a.name,
      priceCents: a.priceCents,
      hours: a.hours,
      isGraphic: !!a.isGraphic,
      percentOfBase: a.percentOfBase || 0
    }))
  };
}
