import assert from "node:assert/strict";
import { calculateServiceCart, estimateServiceCart as estimate } from "./pricing.js";
const item = (id, quantity = 1) => ({ id, quantity });
const graphic = item("p:Individuals:0:2"); // $100 tier
const kit = item("p:Businesses:2:0"); // $450 kit
const website = item("p:Websites:0:0"); // $850 website

const individual = estimate([graphic]);
assert.equal(individual.subtotal, 10000);
assert.equal(individual.hours, 2); // agreed simple-job default; hours may be refined in a quote
assert.equal(individual.hourlyRate, 6500);
assert.equal(individual.labor, 13000);
assert.equal(individual.total, 23000);
assert.equal(individual.initial, 23000);
assert.equal(individual.remaining, 0);

const combined = estimate([graphic, item("p:Individuals:1:0")]);
assert.equal(combined.hours, 6);
assert.equal(combined.labor, 39000);

const simpleWebsite = estimate([website], { pageCount: 3 });
assert.equal(simpleWebsite.hours, 24);
assert.equal(simpleWebsite.labor, 156000);
assert.equal(simpleWebsite.hourlyRate, 6500);
assert.equal(estimate([website], { pageCount: 4 }).hours, 48);
assert.equal(estimate([website, graphic], { pageCount: 3 }).hours, 48);

const brandKit = estimate([kit]);
assert.equal(brandKit.brandingFee, 7500);
assert.equal(brandKit.kitCount, 1);
assert.equal(brandKit.hourlyRate, 6500);
assert.equal(brandKit.hours, 14);
assert.equal(brandKit.total, 45000 + 91000 + 7500);
assert.equal(brandKit.initial + brandKit.remaining, brandKit.total);

const flatPackage = estimate([item("b:3")]); // Author Essentials: $250
assert.equal(flatPackage.hours, 0);
assert.equal(flatPackage.labor, 0);
assert.equal(flatPackage.total, 25000);
assert.equal(flatPackage.initial, 25000);
assert.equal(flatPackage.remaining, 0);

const packageWithKit = estimate([item("b:4")]); // $450 Business Brand Launch
assert.equal(packageWithKit.hours, 0);
assert.equal(packageWithKit.brandingFee, 7500);
assert.equal(packageWithKit.total, 52500);
assert.equal(packageWithKit.initial, 52500);

const corporatePackage = estimate([item("b:8")]); // $3500 Corporate Excellence
assert.equal(corporatePackage.hours, 0); // flat package even when corporate
assert.equal(corporatePackage.brandingFee, 7500);

const corporateService = estimate([item("p:Businesses:3:0")], { projectType: "corporate" });
assert.equal(corporateService.hours, 48);
assert.equal(corporateService.labor, 312000);
assert.equal(corporateService.discountRule, "upfront-labor-only");
assert.equal(corporateService.discount, 62400);
assert.equal(corporateService.initial, 283350); // 35% of $750 + discounted 48-hour labor

const fourPage = estimate([website], { pageCount: 4 });
assert.equal(fourPage.laborDiscountEligible, true);
assert.equal(fourPage.discountRule, "upfront-labor-only");
assert.equal(fourPage.discount, Math.round(Math.round(312000 * .65) * .20));
assert.equal(fourPage.remaining + fourPage.initial, fourPage.total);

const partner = estimate([website], { pageCount: 4, businessPartner: true });
assert.equal(partner.discountRule, "registered-business-partner");
assert.ok(partner.discount > fourPage.discount);
assert.equal(partner.remaining + partner.initial, partner.total);


const exactThreshold = estimate([item("b:0"), item("b:1"), item("b:2"), item("b:5")]);
assert.equal(exactThreshold.total, 85000);
assert.equal(exactThreshold.hours, 0);
assert.equal(exactThreshold.initial, 85000);
assert.equal(exactThreshold.remaining, 0);

const overThreshold = estimate([item("b:7")]);
assert.equal(overThreshold.hours, 0);
assert.equal(overThreshold.labor, 0);
assert.equal(overThreshold.initial, Math.round(overThreshold.total * .35));
assert.equal(overThreshold.initial + overThreshold.remaining, overThreshold.total);

const threePages = estimate([website], { pageCount: 3 });
assert.equal(threePages.total, 241000);
assert.equal(threePages.laborDiscountEligible, false); // cart > $2,000 is not sufficient
assert.equal(threePages.discount, 0);

const noPartner = estimate([website], { pageCount: 4, businessPartner: false });
assert.equal(noPartner.discountRule, "upfront-labor-only");
assert.equal(noPartner.discount, 40560);
assert.equal(noPartner.initial + noPartner.remaining, noPartner.total);

const mixedPackages = estimate([item("b:8"), item("b:9")]);
assert.equal(mixedPackages.labor, 0);
assert.equal(mixedPackages.hours, 0);
assert.equal(mixedPackages.brandingFee, 15000);
assert.equal(mixedPackages.total, 915000);

const sevenServices = estimate([item("p:Individuals:0:0", 7)]);
assert.equal(sevenServices.hours, 14);
assert.equal(sevenServices.labor, 91000);

assert.equal(corporateService.brandingFee, 7500);
assert.equal(corporateService.initial + corporateService.remaining, corporateService.total);


const parity = calculateServiceCart([{ id: "graphic", name: "Personalized graphic",
  type: "design", quantity: 1, baseCents: 10000, hours: 2 }]);
assert.equal(parity.total, individual.total);
assert.equal(parity.dueNow, individual.initial);
assert.equal(parity.balance, individual.remaining);
assert.equal(parity.totalLabor, individual.labor);
const exactCheckout = calculateServiceCart([{ id: "package", name: "Flat package",
  type: "package", quantity: 1, baseCents: 85000, isPackage: true }]);
assert.equal(exactCheckout.dueNow, 85000);
assert.equal(exactCheckout.balance, 0);
assert.equal(exactCheckout.totalLabor, 0);
const sameKit = calculateServiceCart([{ id: "kit", name: "Branding kit", type: "branding",
  quantity: 1, baseCents: 45000, isBrandingKit: true }]);
assert.equal(sameKit.total, brandKit.total);
assert.equal(sameKit.totalLabor, brandKit.labor);
assert.equal(sameKit.brandingFee, brandKit.brandingFee);
const unverifiedPartner = calculateServiceCart([{ id: "website", name: "Website",
  type: "complex", quantity: 1, baseCents: 85000 }],
  { pageCount: 4, businessPartner: true });
assert.equal(unverifiedPartner.discountRule, "upfront-labor-only");
assert.throws(() => estimate([item("unknown")]));
assert.throws(() => estimate([item("b:9", 0)]));
assert.throws(() => estimate([item("b:9"), item("b:9")]));
assert.throws(() => estimate([website], { pageCount: 0 }));
assert.throws(() => estimate([website], { projectType: "invalid" }));
console.log("Client Experience pricing preview checks passed");
