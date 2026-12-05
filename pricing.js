// Shared pricing for the browser and Workers. Use priceCheckout for checkout and
// estimateServiceCart for Creative Cart quotes. Monetary results are integer cents.

export const HOURLY_CENTS = 6500;            // $65/hr labor
export const ADDON_RATIO_CENTS = 6500;       // $65/hr for hourly add-ons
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
  let serviceCount = 0, customCount = 0, brandingQty = 0;
  let corporate = options.projectType === "corporate", websitePages = 0;
  let hasPackage = false, hasWebsite = false, multipleCustomization = false;
  if (options.pageCount !== undefined &&
      (!isInt(options.pageCount) || options.pageCount < 1 || options.pageCount > 100)) {
    throw new Error("Invalid website pages");
  }

  for (const item of items) {
    const { id, name, type, quantity, baseCents, addonCents = 0,
      hours = 0, isPackage = false, isCorporate = false, addons = [] } = item;
    if (typeof id !== "string" || !id || typeof name !== "string" || !name ||
        !isInt(quantity) || quantity < 1 || quantity > 100 ||
        !isInt(baseCents) || baseCents < 0 || baseCents > 100000000 ||
        !isInt(addonCents) || addonCents < 0 || addonCents > 100000000 ||
        !Number.isFinite(hours) || hours < 0 || hours > 1000 ||
        !Array.isArray(addons)) throw new Error("Invalid service line");

    let unitAddonCents = addonCents, unitAddonHours = 0, extraPages = 0;
    for (const addon of addons) {
      const ah = Number(addon.hours) || 0, ap = Number(addon.priceCents) || 0;
      if (!Number.isFinite(ah) || ah < 0 || !isInt(ap) || ap < 0 ||
          !Number.isFinite(Number(addon.percentOfBase || 0))) throw new Error("Invalid add-on");
      unitAddonCents += addon.percentOfBase
        ? percent(baseCents, Number(addon.percentOfBase))
        : Math.max(ap, Math.round(ah * ADDON_RATIO_CENTS));
      unitAddonHours += ah;
      if (addon.id === "addon-extra-page") extraPages += 1;
    }
    const isBranding = type === "branding";
    const serviceCorporate = isCorporate || type === "corporate";
    const website = ["single", "standard", "complex", "corporate", "website"].includes(type);
    corporate ||= serviceCorporate;
    hasPackage ||= isPackage;
    hasWebsite ||= website;
    if (website) {
      const basePages = type === "single" ? 1 : type === "standard" ? 5 :
        type === "complex" ? 5 : type === "corporate" ? 5 : 1;
      websitePages += (basePages + extraPages) * quantity;
    }
    if (isBranding) brandingQty += quantity;
    if (!isBranding && !isPackage && type !== "maintenance") customCount += quantity;
    if (!isPackage && type !== "maintenance") serviceCount += quantity;
    multipleCustomization ||= addons.length > 1;
    const base = baseCents * quantity;
    const addonsTotal = unitAddonCents * quantity;
    lines.push({
      id, name, type, quantity, base, addons: addonsTotal,
      labor: 0, unitHours: hours + unitAddonHours, laborCapped: false, rawLabor: 0,
      isPackage: !!isPackage, isCorporate: serviceCorporate
    });
  }

  websitePages = hasWebsite ? Math.max(options.pageCount ?? 0, websitePages) : 0;
  multipleCustomization ||= customCount > 1;
  const detailedCorporate = corporate && (multipleCustomization || brandingQty > 0);
  let floorHours = 0;
  if (corporate && (hasWebsite || customCount > 0)) floorHours = detailedCorporate ? 96 : 72;
  else if (websitePages > 3) floorHours = 48;
  else if (websitePages) floorHours = 24;
  else if (customCount >= 7 || (customCount && (hasPackage || brandingQty))) floorHours = 14;
  else if (customCount >= 3) floorHours = 6;
  else if (customCount) floorHours = Math.min(customCount, 2);

  // Attribute project-level labor to one eligible line; packages and branding
  // kits never carry hourly labor. Corporate work can exceed the base-price cap.
  const baseAndAddons = lines.reduce((sum, line) => sum + line.base + line.addons, 0);
  const rawLabor = floorHours * HOURLY_CENTS;
  const totalLabor = corporate ? rawLabor :
    Math.min(rawLabor, baseAndAddons * LABOR_CAP_MULTIPLIER);
  const eligible = lines.find(line => !line.isPackage && line.type !== "branding" && line.type !== "maintenance");
  if (eligible) {
    eligible.labor = totalLabor;
    eligible.rawLabor = rawLabor;
    eligible.laborCapped = totalLabor < rawLabor;
  }
  const brandingFee = brandingQty * BRANDING_DEPOSIT_CENTS;
  const grossTotal = baseAndAddons + totalLabor + brandingFee;
  const payInFull = grossTotal <= FULL_PAYMENT_THRESHOLD;
  const baseDeposit = payInFull ? 0 : percent(baseAndAddons, 35);
  const laborUpfront = payInFull ? 0 : percent(totalLabor, corporate ? 100 : UPFRONT_PERCENT);
  const discountEligible = !payInFull && grossTotal >= 200000 &&
    (multipleCustomization || websitePages > 3);
  const discount = discountEligible ? percent(laborUpfront, DISCOUNT_PERCENT) : 0;
  const total = grossTotal - discount;
  const dueNow = payInFull ? total :
    Math.min(total, baseDeposit + laborUpfront - discount + brandingFee);
  const balance = total - dueNow;
  return {
    currency: "USD", lines,
    payments: [{ label: payInFull ? "Full payment" : "Upfront payment", cents: dueNow }],
    grossTotal, discount, discountEligible, totalLabor, floorHours,
    brandingFee, brandingBundle: brandingQty > 1, total, dueNow, balance,
    upfrontPercent: payInFull ? 100 : 35,
    depositRule: payInFull ? "Full payment" : corporate ? "Corporate upfront labor + base deposit" : "Base deposit + upfront labor",
    includedHours: floorHours, hourlyRate: HOURLY_CENTS, payInFull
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
      brandingFee: result.brandingFee,
      includedHours: result.includedHours,
      hourlyRate: result.hourlyRate,
      payInFull: result.payInFull,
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
const kits = new Set(["Brand identity kit", "Corporate branding kit", "Social media kit", "Creator branding kit"]);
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
    kit: name === "Business Brand Launch",
    corporate: index >= 8,
    websitePages: index === 6 ? 5 : index > 6 ? 1 : 0,
    extendedWebsite: index >= 6
  });
});
quoteBundleExtras.forEach(([name, price], index) => serviceCatalog.set("a:" + index, { name, price }));

export function estimateServiceCart(items, { projectType = "individual", pageCount } = {}) {
  if (!Array.isArray(items) || !items.length || items.length > serviceCatalog.size) {
    throw new Error("Invalid service cart");
  }
  if (!["individual", "corporate"].includes(projectType)) throw new Error("Invalid project type");
  if (pageCount !== undefined && (!Number.isSafeInteger(pageCount) || pageCount < 1 || pageCount > 100)) {
    throw new Error("Invalid website page count");
  }

  let subtotal = 0, serviceCount = 0, customizedSelections = 0, kitQuantity = 0;
  let corporate = projectType === "corporate", extendedWebsite = false;
  let minimumWebsitePages = 0, hasWebsite = false, hasPackage = false;
  const seen = new Set();
  for (const item of items) {
    const service = serviceCatalog.get(item?.id);
    const quantity = item?.quantity;
    if (!service || seen.has(item.id) || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 20) {
      throw new Error("Invalid service or quantity");
    }
    seen.add(item.id);
    subtotal += service.price * 100 * quantity;
    serviceCount += quantity;
    corporate ||= Boolean(service.corporate);
    const isPackage = item.id.startsWith("b:");
    hasPackage ||= isPackage;
    if (service.kit) kitQuantity += quantity;
    if (!isPackage && !service.kit) customizedSelections += quantity;
    extendedWebsite ||= Boolean(service.extendedWebsite);
    if (service.websitePages) hasWebsite = true;
    minimumWebsitePages += (service.websitePages ?? 0) * quantity;
  }

  const websitePages = hasWebsite ? Math.max(pageCount ?? 0, minimumWebsitePages) : 0;
  const multiCustomized = customizedSelections > 1;
  const detailedCorporate = corporate && (multiCustomized || kitQuantity > 0 || extendedWebsite);
  let hours = 0, laborTier = "package-or-kit";
  if (corporate && (hasWebsite || customizedSelections > 0)) {
    hours = detailedCorporate ? 96 : 72;
    laborTier = detailedCorporate ? "detailed-corporate" : "corporate";
  } else if (websitePages > 3 || extendedWebsite) {
    hours = 48;
    laborTier = "extended-website";
  } else if (websitePages > 0) {
    hours = 24;
    laborTier = "website-1-to-3";
  } else if (customizedSelections >= 7 || (customizedSelections > 0 && (hasPackage || kitQuantity > 0))) {
    hours = 14;
    laborTier = "multi-service";
  } else if (customizedSelections > 2) {
    hours = 6;
    laborTier = "up-to-six-services";
  } else if (customizedSelections > 0) {
    hours = customizedSelections;
    laborTier = "simple";
  }
  // Packages and kits never attract hourly labor by themselves.
  const rawLabor = hours * HOURLY_CENTS;
  const labor = corporate ? rawLabor : Math.min(rawLabor, subtotal * LABOR_CAP_MULTIPLIER);
  const brandingFee = kitQuantity * BRANDING_DEPOSIT_CENTS;
  const grossTotal = subtotal + labor + brandingFee;
  const payInFull = grossTotal <= FULL_PAYMENT_THRESHOLD;
  const baseDeposit = payInFull ? 0 : percent(subtotal, 35);
  // The 65% labor rule applies to ordinary work. Corporate and multi-site
  // projects require their selected 72/96 hours upfront.
  const upfrontLaborBeforeDiscount = payInFull ? 0 : percent(labor, corporate ? 100 : 65);
  const discountEligible = !payInFull && grossTotal >= 200000 &&
    (multiCustomized || websitePages > 3);
  const discount = discountEligible ? percent(upfrontLaborBeforeDiscount, DISCOUNT_PERCENT) : 0;
  const minimumTotal = grossTotal - discount;
  const initial = payInFull ? minimumTotal :
    Math.min(minimumTotal, baseDeposit + upfrontLaborBeforeDiscount - discount + brandingFee);
  return {
    currency: "USD", subtotal, structured: true, corporate,
    minimumWebsitePages, websitePages, laborTier, hours, hourlyRate: HOURLY_CENTS,
    labor, brandingFee, baseDeposit, upfrontLabor: upfrontLaborBeforeDiscount - discount,
    discount, discountEligible, payInFull, deposit: baseDeposit,
    initial, remaining: minimumTotal - initial, minimumTotal,
    includedHours: hours, additionalBillableHourlyRate: HOURLY_CENTS
  };
}
