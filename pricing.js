// Shared pricing for the browser and Workers. Use priceCheckout for checkout and
// estimateServiceCart for Creative Cart quotes. Monetary results are integer cents.

export const HOURLY_CENTS = 6500;            // $65/hr labor
export const ADDON_RATIO_CENTS = HOURLY_CENTS; // $65/hr add-on rate
export const FULL_PAYMENT_THRESHOLD = 85000; // $850
export const UPFRONT_PERCENT = 65;
export const FEE_PERCENT = 15;
export const BRANDING_DEPOSIT_CENTS = 7500;  // $75 nonrefundable per branding kit
export const BRANDING_PERCENT = 35;
export const DISCOUNT_PERCENT = 20;
export const LABOR_CAP_MULTIPLIER = 2;
export const FLOOR_SMALL_HOURS = 4;
export const FLOOR_LARGE_HOURS = 14;

// Prepaid hours are distinct from the agreed labor allowance.
export function requiredPrepaidHours({ pages = 0, corporate = false, advanced = false, ecommerce = false, multiSite = false, extraEcommerce = false, corporateKit = false } = {}) {
  const hours = Math.max(pages >= 8 || advanced || multiSite ? 116 : 0, corporate || ecommerce ? 96 : 0, pages >= 5 ? 72 : 0);
  return hours * (extraEcommerce || corporateKit ? 2 : 1);
}

// Launch gate: keep disabled until production verification is complete.
export const SPARKLE_PROMOTION_ACTIVE = false;

export function sparkleSavings({ upfront, packages = 0, designs = 0, addons = 0, customizations = 0, website = false, branding = false, corporate = false, gross = 0 }) {
  const eligible = packages >= 2 || (designs >= 2 && addons >= 3 && customizations >= 1) || (website && branding) || (corporate && gross > 200000);
  return { eligible, discount: SPARKLE_PROMOTION_ACTIVE && eligible ? Math.round(upfront * 0.35) : 0 };
}

const percent = (n, p) => Math.floor((n * p + 50) / 100);
const isInt = (n) => Number.isSafeInteger(n);

// One payment breakdown for the quotation tool and the sandbox checkout.
// All amounts are cents. A signed-up partner must be verified before a backend
// checkout can pass businessPartner=true; a client-supplied flag is not proof.
function computePaymentBreakdown({ subtotal, labor, brandingFee, corporate, qualifyingScope, businessPartner = false, prepaidHours = 0 }) {
  const prepaidLabor = prepaidHours * HOURLY_CENTS;
  labor = Math.max(labor, prepaidLabor);
  const grossTotal = subtotal + labor + brandingFee;
  const laborDiscountEligible = labor > 0 &&
    (corporate || (grossTotal >= 200000 && qualifyingScope));
  const upfrontLabor = prepaidHours ? prepaidLabor : corporate ? labor : Math.round(labor * 0.65);
  const laborDiscount = laborDiscountEligible ? Math.round(upfrontLabor * 0.20) : 0;
  const partnerDiscount = businessPartner && !corporate
    ? Math.round((subtotal + labor) * 0.20) : 0;
  const partnerWins = partnerDiscount > laborDiscount;
  const discount = partnerWins ? partnerDiscount : laborDiscount;
  const discountRule = partnerWins ? "registered-business-partner"
    : laborDiscount ? "upfront-labor-only" : "none";
  const netBase = partnerWins ? subtotal - Math.round(subtotal * 0.20) : subtotal;
  const netLabor = partnerWins ? labor - Math.round(labor * 0.20) : labor;
  const total = grossTotal - discount;
  const calculatedInitial = Math.round(netBase * 0.35) +
    (prepaidHours ? (partnerWins ? Math.round(prepaidLabor * 0.8) : prepaidLabor) : corporate ? netLabor : Math.round(netLabor * 0.65)) + brandingFee -
    (partnerWins ? 0 : laborDiscount);
  const dueNow = total <= FULL_PAYMENT_THRESHOLD
    ? total : Math.min(total, calculatedInitial);
  return {
    grossTotal, total, discount, discountRule, laborDiscountEligible,
    dueNow, balance: total - dueNow, deposit: Math.round(netBase * 0.35)
  };
}

export function calculateServiceCart(items, options = {}) {
  if (!Array.isArray(items) || items.length < 1 || items.length > 100)
    throw new Error("Invalid cart");
  const lines = [];
  let packages = 0, standaloneUnits = 0, hasCorporate = false, kits = 0;
  let websitePages = 0, hasWebsite = false, customizations = 0, hasStandaloneKit = false;
  let ecommerceSites = 0, websiteCount = 0, corporateKit = false, advanced = false;
  for (const item of items) {
    const { id, name, type, quantity, baseCents, addonCents = 0, hours = 0,
      isPackage = false, isCorporate = false, addons = [], isBrandingKit = false } = item;
    if (typeof id !== "string" || !id || typeof name !== "string" || !name)
      throw new Error("Invalid catalog item");
    if (!isInt(quantity) || quantity < 1 || quantity > 100)
      throw new Error("Invalid quantity");
    if (!isInt(baseCents) || baseCents < 0 || baseCents > 100000000 ||
        !isInt(addonCents) || addonCents < 0 || addonCents > 100000000)
      throw new Error("Invalid item price");
    if (!Number.isFinite(hours) || hours < 0 || hours > 1000 || !Array.isArray(addons))
      throw new Error("Invalid item hours or add-ons");
    let unitAddons = addonCents;
    let extraPages = 0;
    for (const addon of addons) {
      if (!Number.isFinite(addon.hours ?? 0) || (addon.hours ?? 0) < 0 ||
          !isInt(addon.priceCents ?? 0) || (addon.priceCents ?? 0) < 0)
        throw new Error("Invalid add-on");
      unitAddons += addon.percentOfBase
        ? percent(baseCents, Number(addon.percentOfBase) || 0)
        : Math.max(addon.priceCents ?? 0, Math.round((addon.hours || 0) * HOURLY_CENTS));
      if (addon.id === "addon-extra-page") extraPages++;
      customizations += quantity;
    }
    const base = baseCents * quantity;
    const addonsTotal = unitAddons * quantity;
    const corporate = isCorporate || type === "corporate";
    const kit = isBrandingKit || type === "branding";
    if (kit) {
      kits += quantity;
      if (!isPackage) hasStandaloneKit = true;
    }
    if (isPackage) packages += quantity;
    else if (type !== "maintenance") {
      standaloneUnits += quantity;
      if (["single", "standard", "complex", "website", "corporate"].includes(type)) {
        hasWebsite = true;
        const pageMinimum = type === "complex" ? 5 : type === "standard" ? 3 : 1;
        websitePages += (pageMinimum + extraPages) * quantity;
      }
    }
    if (!isPackage) {
      ecommerceSites += item.isEcommerce ? quantity : 0;
      websiteCount += (["single", "standard", "complex", "website", "corporate"].includes(type) || item.isEcommerce) ? quantity : 0;
      corporateKit ||= item.isCorporateKit === true;
      advanced ||= item.isAdvanced === true;
    }
    hasCorporate ||= corporate;
    lines.push({ id, name, type, quantity, base, addons: addonsTotal,
      labor: 0, rawLabor: 0, isPackage: !!isPackage, isCorporate: corporate,
      unitHours: hours, laborCapped: false });
  }
  // A single, agreed project allowance; never stack labor on package lines.
  if (hasWebsite && Number.isSafeInteger(options.pageCount) && options.pageCount > 0)
    websitePages = Math.max(websitePages, options.pageCount);
  let floorHours = 0;
  if (standaloneUnits) {
    if (hasCorporate) floorHours = 48;
    else if (hasWebsite) floorHours =
      websitePages >= 3 || standaloneUnits > 1 || customizations > 0 ? 48 : 24;
    else if (standaloneUnits >= 7 || packages || hasStandaloneKit) floorHours = 14;
    else if (standaloneUnits > 1 || customizations > 0) floorHours = 6;
    else floorHours = 2;
  }
  const prepaidHours = requiredPrepaidHours({ pages: websitePages, corporate: hasCorporate && standaloneUnits > 0, ecommerce: ecommerceSites > 0, multiSite: websiteCount > 1, extraEcommerce: ecommerceSites > 0 && websiteCount > 1, corporateKit: corporateKit && websiteCount > 0, advanced });
  const totalLabor = Math.max(floorHours, prepaidHours) * HOURLY_CENTS;
  const baseAndAddons = lines.reduce((n, l) => n + l.base + l.addons, 0);
  const brandingFee = kits * BRANDING_DEPOSIT_CENTS;
  // Do not trust partner status from customer-provided checkout selections.
  const quote = computePaymentBreakdown({
    subtotal: baseAndAddons, labor: totalLabor, brandingFee, prepaidHours,
    corporate: hasCorporate && totalLabor > 0,
    qualifyingScope: standaloneUnits > 1 || customizations > 0 || websitePages >= 3,
    businessPartner: options.businessPartnerVerified === true
  });
  const payments = [];
  if (quote.dueNow === quote.total) payments.push({ label: "Full payment", cents: quote.total });
  else {
    if (brandingFee) payments.push({ label: "Nonrefundable branding-kit fee", cents: brandingFee });
    payments.push({ label: "Initial project payment", cents: quote.dueNow - brandingFee });
  }
  return {
    currency: "USD", lines, payments, totalLabor, floorHours, prepaidHours,
    brandingFee, brandingBundle: kits >= 2, grossTotal: quote.grossTotal,
    discount: quote.discount, discountRule: quote.discountRule,
    discountEligible: quote.laborDiscountEligible, total: quote.total,
    dueNow: quote.dueNow, balance: quote.balance,
    upfrontPercent: quote.total <= FULL_PAYMENT_THRESHOLD ? 100 : 35,
    depositRule: quote.total <= FULL_PAYMENT_THRESHOLD ? "Full payment" : "Scoped deposit"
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
    isEcommerce: service.isEcommerce === true,
    isCorporateKit: service.isCorporateKit === true,
    isAdvanced: service.isAdvanced === true,
    isBrandingKit: service.type === "branding" || !!service.isBrandingKit,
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
      brandingFee: result.brandingFee,
      discountRule: result.discountRule,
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
    ["Website development", 850, 2000, 3750]
  ]
};

const quoteExtras = [
  ["Additional website page", 300],
  ["Professional logo", 150],
  ["Brand identity starter kit", 450],
  ["Custom inquiry form beyond included scope", 150],
  ["Interactive calculator", 250],
  ["Advanced search functionality", 200],
  ["Shopping cart integration if not included", 350],
  ["Supported payment integration if not included", 250],
  ["Additional SEO work", 200],
  ["Custom animation", 200],
  ["Blog setup", 175],
  ["Newsletter integration", 125],
  ["Additional revision round", 50]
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
        websitePages: website ? [1, 3, 5][tierIndex] : 0,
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
    else if (hasStandaloneWebsite && (websitePages >= 3 || customizationUnits > 0 || serviceUnits > 1)) {
      hours = 48; laborTier = "customized-website";
    } else if (hasStandaloneWebsite) { hours = 24; laborTier = "simple-website"; }
    else if (serviceUnits >= 7 || hasPackage || hasStandaloneKit) { hours = 14; laborTier = "large-combination"; }
    else if (serviceUnits > 1 || customizationUnits > 0) { hours = 6; laborTier = "customized-services"; }
    else { hours = 2; laborTier = "simple-service"; }
  }
  const hourlyRate = HOURLY_CENTS;
  const prepaidHours = requiredPrepaidHours({ pages: websitePages, corporate: corporate && serviceUnits > 0 });
  const labor = Math.max(hours, prepaidHours) * hourlyRate;
  const brandingFee = kitCount * BRANDING_DEPOSIT_CENTS;
  const quote = computePaymentBreakdown({
    subtotal, labor, brandingFee, prepaidHours, corporate: corporate && labor > 0,
    qualifyingScope: serviceUnits > 1 || customizationUnits > 0 || websitePages >= 3,
    businessPartner
  });
  return {
    currency: "USD", subtotal, structured: true, corporate,
    websitePages, minimumWebsitePages: websitePages, laborTier, hours, prepaidHours, hourlyRate,
    labor, brandingFee, kitCount, grossTotal: quote.grossTotal,
    laborDiscountEligible: quote.laborDiscountEligible,
    discount: quote.discount, discountRule: quote.discountRule,
    total: quote.total, deposit: quote.deposit,
    initial: quote.dueNow, remaining: quote.balance, minimumTotal: quote.total
  };
}
