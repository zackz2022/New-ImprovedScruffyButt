import assert from "node:assert/strict";
import { ADDON_RATIO_CENTS, HOURLY_CENTS, calculateServiceCart, estimateServiceCart as estimate } from "./pricing.js";

const item = (id, quantity = 1) => ({ id, quantity });
const design = item("p:Individuals:0:2");
const kit = item("p:Businesses:2:0");
const website = item("p:Websites:0:0");

const individual = estimate([design]);
assert.equal(individual.subtotal, 10_000);
assert.equal(individual.deposit, 3_500);
assert.equal(individual.hours, 24);
assert.equal(HOURLY_CENTS, 6_500);
assert.equal(individual.hourlyRate, HOURLY_CENTS);
assert.equal(individual.labor, 24 * 6_500);
assert.equal(individual.initial, 159_500);
assert.equal(individual.remaining, 6_500);
assert.equal(individual.minimumTotal, 166_000);
assert.equal(estimate([item(design.id, 12)]).hours, 24);

assert.equal(estimate([design, kit]).hours, 48);
assert.equal(estimate([item("e:2")]).hours, 48);
assert.equal(estimate([kit], { projectType: "corporate" }).hours, 72);
assert.equal(estimate([item("p:Businesses:3:0")]).hours, 72);
assert.equal(estimate([item("p:Businesses:1:0")], { projectType: "corporate" }).hours, 72);

const threePages = estimate([website], { pageCount: 3 });
assert.equal(threePages.hours, 72);
assert.equal(threePages.deposit, 29_750);
assert.equal(threePages.initial, 497_750);
const fourPages = estimate([website], { projectType: "corporate", pageCount: 4 });
assert.equal(fourPages.hours, 100);
assert.equal(fourPages.deposit, 29_750);
assert.equal(fourPages.initial, 679_750);
assert.equal(estimate([website, item("e:0", 3)], { pageCount: 3 }).websitePages, 4);
assert.equal(estimate([website, item("e:0", 3)], { pageCount: 3 }).hours, 100);
assert.equal(estimate([item("p:Websites:0:1")], { pageCount: 1 }).hours, 100);
assert.equal(estimate([item("b:6")]).websitePages, 5);
assert.equal(estimate([item("b:9")]).hours, 100);
assert.equal(estimate([design], { pageCount: 10 }).hours, 24);

assert.throws(() => estimate([item("unknown")]));
assert.throws(() => estimate([item("b:9", 0)]));
assert.throws(() => estimate([item("b:9"), item("b:9")]));
assert.throws(() => estimate([website], { pageCount: 0 }));
assert.throws(() => estimate([website], { projectType: "invalid" }));
assert.equal(estimate([{ ...item("b:9"), price: 1 }]).subtotal, 550_000);

// Explicit add-on prices are preserved when higher than the hourly derived amount.
const work = {id:"sample",name:"Sample service",type:"design",quantity:1,baseCents:85_000,hours:6};
assert.equal(ADDON_RATIO_CENTS, HOURLY_CENTS);
assert.equal(calculateServiceCart([work]).lines[0].labor,6 * 6_500);
assert.equal(calculateServiceCart([{...work,addons:[{hours:1,priceCents:8_000}]}]).lines[0].addons, 8_000);
assert.equal(calculateServiceCart([{...work,addons:[{hours:1,priceCents:0}]}]).lines[0].addons, 6_500);
console.log("Service pricing checks passed");
