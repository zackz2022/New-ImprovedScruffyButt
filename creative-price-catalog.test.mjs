import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');
const creative = read('creative-services.html');
const catalog = read('design-catalog.html');
const index = read('index.html');
const block = creative.slice(creative.indexOf('<section id="price-catalog"'), creative.indexOf('<section\nid="pricing"'));
const dollars = (value) => '$' + value.toLocaleString('en-US');

assert.ok(block.length > 1_000, 'The catalog is part of Creative Services');
assert.ok(index.includes('href="creative-services.html"'));
assert.ok(catalog.includes('href="creative-services.html#price-catalog"'));
assert.ok(creative.includes('href="creative-price-catalog.css"'));
assert.ok(creative.includes('src="creative-price-catalog.js"'));

const ids = [...creative.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
assert.equal(new Set(ids).size, ids.length, 'Anchor IDs are unique');
for (const [, href] of block.matchAll(/href="#([^"]+)"/g)) assert.ok(ids.includes(href), href);

const aside = block.split('<aside id="package-details"')[1].split('</aside>')[0];
const expected = [
  ['small', 1295, 0], ['growth', 2195, 0], ['corporate', 1500, 0], ['multi', 1800, 525],
];
const labor = 72 * 65;
assert.equal(labor, 4680);
for (const [slug, base, kit] of expected) {
  const detail = aside.split('id="package-' + slug + '"')[1].split('</details>')[0];
  const total = base + kit + labor;
  assert.ok(detail.includes('<dd>' + dollars(total) + '</dd>'), slug);
  assert.ok(detail.includes('<dd>' + dollars(total - labor * .2) + '</dd>'), slug);
  assert.ok(detail.includes('72 hours × $65') && detail.includes('$4,680'), slug);
}
assert.ok(aside.includes('$4,269 due upfront and $975 remaining'));
assert.ok(aside.includes('Medium Event Party Pack'));
assert.ok(block.includes('Projects totaling <strong>$850 or less</strong>'));
assert.ok(block.includes('at least <strong>$2,000</strong>'));
assert.ok(!/service-checkout|creative-cart|paypal/i.test(block), 'The catalog only takes quote requests');
assert.ok(block.includes('https://tally.so/r/X5Wea4'));
console.log('Creative price catalog totals, payment terms, links and package details passed.');
