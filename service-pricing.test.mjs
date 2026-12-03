import assert from "node:assert/strict";
import { estimateServiceCart as estimate } from "./pricing.js";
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
assert.equal(corporateService.initial, 275850); // 35% of $750 + discounted 48-hour labor

const fourPage = estimate([website], { pageCount: 4 });
assert.equal(fourPage.laborDiscountEligible, true);
assert.equal(fourPage.discountRule, "upfront-labor-only");
assert.equal(fourPage.discount, Math.round(Math.round(312000 * .65) * .20));
assert.equal(fourPage.remaining + fourPage.initial, fourPage.total);

const partner = estimate([website], { pageCount: 4, businessPartner: true });
assert.equal(partner.discountRule, "registered-business-partner");
assert.ok(partner.discount > fourPage.discount);
assert.equal(partner.remaining + partner.initial, partner.total);

assert.throws(() => estimate([item("unknown")]));
assert.throws(() => estimate([item("b:9", 0)]));
assert.throws(() => estimate([item("b:9"), item("b:9")]));
assert.throws(() => estimate([website], { pageCount: 0 }));
assert.throws(() => estimate([website], { projectType: "invalid" }));
console.log("Client Experience pricing preview checks passed");
