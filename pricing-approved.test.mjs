import assert from "node:assert/strict";
import { estimateServiceCart, calculateServiceCart } from "./pricing.js";

const quote = (id, quantity = 1, options = {}) =>
  estimateServiceCart([{ id, quantity }], options);
const simple = quote("p:Individuals:0:0");
assert.equal(simple.hourlyRate, 6500);
assert.equal(simple.payInFull, true);
assert.equal(simple.deposit, 0);
assert.equal(simple.remaining, 0);
assert.equal(simple.hours, 1);

const website = quote("p:Websites:0:0");
assert.equal(website.hours, 24);
assert.equal(website.hourlyRate, 6500);

const biggerWebsite = quote("p:Websites:0:0", 1, { pageCount: 5 });
assert.equal(biggerWebsite.hours, 48);

const kit = quote("p:Businesses:2:0");
assert.equal(kit.hours, 0);
assert.equal(kit.brandingFee, 7500);

const corporate = quote("p:Businesses:3:0", 1, { projectType: "corporate" });
assert.equal(corporate.hours, 96); // branding kits trigger detailed corporate hours

const service = {
  id: "design", name: "Design", type: "design", quantity: 1, baseCents: 5000, hours: 1
};
const small = calculateServiceCart([service]);
assert.equal(small.totalLabor, 6500); // capped at twice the $50 base
assert.equal(small.dueNow, small.total);
assert.equal(small.balance, 0);

const kitCheckout = calculateServiceCart([{
  id: "kit", name: "Branding kit", type: "branding",
  quantity: 1, baseCents: 7500, hours: 4
}]);
assert.equal(kitCheckout.totalLabor, 0);
assert.equal(kitCheckout.brandingFee, 7500);

const mixed = calculateServiceCart([{
  id: "web", name: "Website", type: "standard",
  quantity: 1, baseCents: 255000, hours: 14
}]);
assert.equal(mixed.floorHours, 48);
assert.equal(mixed.discountEligible, true);
assert.equal(mixed.dueNow + mixed.balance, mixed.total);
console.log("Approved pricing regression checks passed");
