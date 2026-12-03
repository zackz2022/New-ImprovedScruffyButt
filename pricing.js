// Shared pricing for the browser and Workers. Use priceCheckout for checkout and
// estimateServiceCart for Creative Cart quotes. Monetary results are integer cents.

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

// Quote catalog row positions are part of the IDs stored in existing carts.
const quoteServices = {
  Individuals: [
    ["Personalized graphic", 35, 65, 100],
    ["Monogram design", 25, 45, 75],
    ["T-shirt design", 40, 65, 100],
    ["Hoodie design", 45, 75, 125],
    ["Hat design", 30, 50, 85],
    ["Tote bag design", 30, 50, 85],
    ["Canvas artwork", 60, 100, 175],
    ["Photo collage", 40, 75, 125],
    ["Digital portrait", 60, 100, 175],
    ["Memorial tribute", 65, 125, 200],
    ["Birthday invitation", 30, 50, 85],
    ["Wedding invitation", 50, 85, 150],
    ["Wedding stationery", 150, 275, 450],
    ["Event branding", 125, 250, 450],
    ["Journal design", 75, 125, 200],
    ["Planner design", 100, 175, 275],
    ["Book cover design", 100, 175, 300],
    ["Children's illustration (each)", 65, 100, 175]
  ],
  Businesses: [
    ["Professional logo", 150, 300, 500],
    ["Logo redesign", 125, 250, 400],
    ["Brand identity kit", 450, 850, 1500],
    ["Corporate branding kit", 750, 1500, 2500],
    ["Business card design", 50, 85, 125],
    ["Letterhead design", 50, 75, 125],
    ["Social media kit", 175, 350, 650],
    ["Advertising graphics", 100, 250, 500],
    ["Digital billboard", 125, 225, 350],
    ["Promotional flyer", 65, 125, 200],
    ["Business brochure", 125, 250, 450],
    ["Product packaging", 150, 300, 600],
    ["Product label", 85, 150, 250],
    ["Corporate presentation", 250, 500, 850],
    ["Business capability statement", 125, 225, 350],
    ["Creator branding kit", 250, 500, 850],
    ["Sports team branding", 350, 650, 1200],
    ["Music artist branding", 250, 500, 950],
    ["Gaming brand identity", 250, 500, 950],
    ["Corporate event branding", 500, 1000, 2000]
  ],
  Websites: [
    ["Website development", 850, 1500, 3000]
  ]
};

const quoteExtras = [
  ["Additional website page", 125],
  ["Professional logo", 150],
  ["Brand identity starter kit", 450],
  ["Custom inquiry form beyond included scope", 150],
  ["Interactive calculator", 250],
  ["Advanced search functionality", 200],
  ["Shopping cart integration if not included", 350],
  ["Supported payment integration if not included", 250],
  ["Additional SEO work", 200],
  ["Custom animation", 150],
  ["Blog setup", 175],
  ["Newsletter integration", 125],
  ["Additional revision round", 75]
];

const quoteTiers = ["Essential", "Signature", "Luxe"];

const quotePackages = [
  ["Individuals", "Personalized Style", 125, "T-shirt, hat and tote graphics"],
  ["Individuals", "Celebration Essentials", 150, "Invitation, event flyer, thank-you card and name design"],
  ["Individuals", "Forever Remembered", 225, "Memorial graphic, photo collage and memorial program"],
  ["Individuals", "Author Essentials", 250, "E-book cover, journal and promotional graphic"],
  ["Businesses", "Business Brand Launch", 450, "Logo, colors, typography, business card and email signature"],
  ["Businesses", "Social Media Glow-Up", 350, "Profile graphic, banner and ten social graphics"],
  ["Businesses", "Professional Business Launch", 1250, "Five-page website, logo, brand colors, business card and banner"],
  ["Businesses", "E-Commerce Launch", 1950, "Storefront, logo, product label and three mockups"],
  ["Businesses", "Corporate Excellence", 3500, "Corporate website, brand identity, capability statement and presentation"],
  ["Businesses", "Executive Enterprise", 5500, "Corporate website, brand identity, campaign graphics, conference branding, presentation and capability statement"]
];

const quoteBundleExtras = [
  ["Additional concept", 50],
  ["Additional revision round", 35],
  ["Promotional graphic", 50],
  ["Editable files where available", 75],
  ["Priority scheduling subject to availability", 100]
];

export const serviceCatalog = new Map();
const kits = new Set(["Brand identity kit", "Corporate branding kit", "Social media kit", "Creator branding kit", "Sports team branding", "Music artist branding", "Gaming brand identity"]);
for (const [group, rows] of Object.entries(quoteServices)) {
  rows.forEach(([name, ...prices], index) => {
    quoteTiers.forEach((tier, tierIndex) => {
      const website = group === "Websites";
      serviceCatalog.set("p:" + group + ":" + index + ":" + tierIndex, {
        name: name + " — " + tier,
        price: prices[tierIndex],
        corporate: name.startsWith("Corporate"),
        kit: kits.has(name),
        websitePages: website ? 1 : 0,
        extendedWebsite: website && tierIndex > 0
      });
    });
  });
}
quoteExtras.forEach(([name, price], index) => {
  serviceCatalog.set("e:" + index, {
    name,
    price,
    kit: name === "Brand identity starter kit",
    websitePages: name === "Additional website page" ? 1 : 0
  });
});
quotePackages.forEach(([, name, price, description], index) => {
  serviceCatalog.set("b:" + index, {
    name,
    price,
    description,
    kit: [4, 8, 9].includes(index),
    isPackage: true,
    corporate: index >= 8,
    websitePages: index === 6 ? 5 : index > 6 ? 1 : 0,
    extendedWebsite: index >= 6
  });
});
quoteBundleExtras.forEach(([name, price], index) => serviceCatalog.set("a:" + index, { name, price }));

// Client Experience quote estimator. Packages are flat-priced; standalone
// services receive a single scoped labor allowance rather than stacked blocks.
export function estimateServiceCart(items, { projectType = "individual", pageCount, businessPartner = false } = {}) {
  if (!Array.isArray(items) || !items.length || items.length > serviceCatalog.size)
    throw new Error("Invalid service cart");
  if (!["individual", "corporate"].includes(projectType)) throw new Error("Invalid project type");
  if (pageCount !== undefined && (!Number.isSafeInteger(pageCount) || pageCount < 1))
    throw new Error("Invalid website page count");

  let subtotal = 0, kitCount = 0, websitePages = 0, serviceUnits = 0, customizationUnits = 0;
  let corporate = projectType === "corporate", hasStandaloneWebsite = false, hasPackage = false, hasStandaloneKit = false;
  const seen = new Set();
  for (const item of items) {
    const service = serviceCatalog.get(item?.id);
    const quantity = item?.quantity;
    if (!service || seen.has(item.id) || !Number.isInteger(quantity) || quantity < 1 || quantity > 20)
      throw new Error("Invalid service or quantity");
    seen.add(item.id);
    const isPackage = Boolean(service.isPackage);
    subtotal += Math.round(service.price * 100) * quantity;
    kitCount += Number(Boolean(service.kit)) * quantity;
    corporate ||= Boolean(service.corporate);
    hasPackage ||= isPackage;
    if (!isPackage) {
      serviceUnits += quantity;
      hasStandaloneKit ||= Boolean(service.kit);
      if (item.id.startsWith("e:") || item.id.startsWith("a:")) customizationUnits += quantity;
      if (service.websitePages) {
        hasStandaloneWebsite = true;
        websitePages += service.websitePages * quantity;
      }
    }
  }
  if (hasStandaloneWebsite) websitePages = Math.max(pageCount ?? 0, websitePages);
  // A website included in a flat-price package never triggers labor on its own.
  let hours = 0, laborTier = "flat-package";
  if (serviceUnits > 0) {
    if (corporate) { hours = 48; laborTier = "corporate"; }
    else if (hasStandaloneWebsite && (websitePages > 3 || customizationUnits > 0 || serviceUnits > 1)) {
      hours = 48; laborTier = "customized-website";
    } else if (hasStandaloneWebsite) { hours = 24; laborTier = "simple-website"; }
    else if (serviceUnits >= 7 || hasPackage || hasStandaloneKit) { hours = 14; laborTier = "large-combination"; }
    else if (serviceUnits > 1 || customizationUnits > 0) { hours = 6; laborTier = "customized-services"; }
    else { hours = 2; laborTier = "simple-service"; }
  }
  const hourlyRate = HOURLY_CENTS;
  const labor = hours * hourlyRate;
  const brandingFee = kitCount * BRANDING_DEPOSIT_CENTS;
  const grossTotal = subtotal + labor + brandingFee;
  const multiService = serviceUnits > 1 || customizationUnits > 0;
  const laborDiscountEligible = labor > 0 && (corporate || (grossTotal >= 200000 && (multiService || websitePages > 3)));
  const corporateLaborUpfront = corporate && labor > 0;
  const laborDueBeforeDiscount = corporateLaborUpfront ? labor : Math.round(labor * 65 / 100);
  const laborDiscount = laborDiscountEligible ? Math.round(laborDueBeforeDiscount * 20 / 100) : 0;
  const partnerDiscount = businessPartner ? Math.round((subtotal + labor) * 20 / 100) : 0;
  // The larger eligible discount wins for non-corporate work; do not stack.
  const usePartner = !corporate && partnerDiscount > laborDiscount;
  const discount = usePartner ? partnerDiscount : laborDiscount;
  const discountRule = usePartner ? "registered-business-partner" : laborDiscount ? "upfront-labor-only" : "none";
  const total = grossTotal - discount;
  const depositBase = usePartner ? subtotal - Math.round(subtotal * 20 / 100) : subtotal;
  const depositLabor = usePartner ? labor - Math.round(labor * 20 / 100) : labor;
  const calculatedInitial = Math.round(depositBase * 35 / 100) +
    (corporateLaborUpfront ? depositLabor : Math.round(depositLabor * 65 / 100)) +
    brandingFee - (usePartner ? 0 : laborDiscount);
  const initial = total <= FULL_PAYMENT_THRESHOLD ? total : Math.min(total, calculatedInitial);
  return {
    currency: "USD", subtotal, structured: true, corporate,
    websitePages, minimumWebsitePages: websitePages, laborTier, hours, hourlyRate,
    labor, brandingFee, kitCount, grossTotal, laborDiscountEligible,
    discount, discountRule, total, deposit: Math.round(depositBase * 35 / 100),
    initial, remaining: total - initial, minimumTotal: total
  };
}
