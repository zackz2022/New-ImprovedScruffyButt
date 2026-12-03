# Scruffy Butt — Pricing & Checkout Integration

Historical notes for the separate production checkout API. Use [Service Checkout Sandbox](SERVICE-CHECKOUT-SANDBOX.md) for the preview in this repository. Verify schemas against the deployed service before writing a client.

- `pricing.js` — the pricing engine (pure ES module, runs in the browser)
- `catalog.json` — the live catalog: 8 services, 17 add-ons
- `api.js` — client for the deployed checkout API

## Pricing rules

All money is integer cents. Never do float math on prices.

**Labor**
- $65/hr (`HOURLY_CENTS = 6500`)
- Labor is capped at 2x the item's base price — unless the item is corporate, which is uncapped
- Packages carry no labor charge

**Add-ons**
- Priced at `max(priceCents, hours x $100)`
- `percentOfBase` add-ons (Rush delivery = 25%) are a percentage of the item's base instead
- Graphic add-ons count toward the branding bundle rule

**Labor floors**
- 9+ simple items -> 14 hours minimum
- 3+ simple items -> 4 hours minimum
- 1+ simple item with 3+ add-ons -> 4 hours minimum
- Branding bundle (2+ branding items, or 1 branding + 2 graphics) -> 4 hours minimum

**Deposit**
- 2+ packages -> 65% upfront
- 1 package and it's the only item -> 100% upfront
- Gross under $850 -> 100% upfront
- Otherwise -> 65% upfront

**Discount**
- 20% off the upfront labor portion only — never off base or add-ons
- Only applies when gross is over $850 or there are 2+ packages

**Branding**
- $75 per branding item + 35% of the branding base
- Only used as a deposit candidate when the branding bundle rule does not apply

**Corporate**
- Labor is uncapped and the corporate labor-upfront rule competes as a deposit candidate

**Due now**
- The largest of the applicable deposit candidates, clamped to the total
- Anything under $850 is always paid in full

**Payment split**
- If due now equals the total -> single "Full payment"
- Otherwise -> "15% non-refundable fee" plus "50% project payment"
- If due now is smaller than the 15% fee, the whole amount is booked as the fee

## Using the engine

```js
import { calculateServiceCart, toCartLine } from "./pricing.js";
import catalog from "./catalog.json" with { type: "json" };

const service = catalog.services.find((s) => s.id === "svc-standard");
const addons = catalog.addons.filter((a) => ["addon-seo", "addon-extra-page"].includes(a.id));

const cart = calculateServiceCart([toCartLine(service, addons, 1)]);
// cart.dueNow, cart.total, cart.balance, cart.payments, cart.lines
```

## API contract

Base: `https://payments.scruffybuttdigitaldesigns.com`

**GET /api/catalog** -> `{ items: [...] }` on the current production API.

**POST /api/checkout**
```json
{ "request_id": "uuid", "items": [ /* cart lines */ ], "customer_email": "...", "customer_name": "..." }
```
-> `{ request_id, order_id, approve_url, breakdown, reused? }`

Redirect the browser to `approve_url`. Do not build the PayPal URL yourself.

Sending the same `request_id` twice returns the existing order with `reused: true` — safe to retry.

**POST /api/checkout/capture** -> `{ status, request_id, capture_id, amount_cents }`

**GET /api/checkout/status?request_id=...** -> `{ request_id, payments: [...] }`

**POST /webhooks/paypal-checkout** — PayPal only. Verifies signatures and reconciles `PAYMENT.CAPTURE.COMPLETED`.

## Fixing the form buttons

The custom and creative buttons are almost certainly `<button>` elements inside a `<form>`. A button with no `type` defaults to `type="submit"`, so the click submits the form and navigates to its `action` — your contact page.

```html
<!-- wrong: submits the form -->
<button data-selection="custom">Custom</button>

<!-- right -->
<button type="button" data-selection="custom">Custom</button>
<button type="button" data-selection="creative">Creative</button>
```

Then handle selection in JS:

```js
document.querySelectorAll("[data-selection]").forEach((btn) => {
  btn.addEventListener("click", (event) => {
    event.preventDefault();
    cart.push(btn.dataset.selection);
    renderCart();
  });
});
```

If they are `<a href="/contact">` links instead, the `href` wins — either remove it or call `event.preventDefault()`.

## Return from PayPal

PayPal sends the customer back to:

```
https://zackz2022.github.io/New-ImprovedScruffyButt/?checkout=success&request_id=<id>
https://zackz2022.github.io/New-ImprovedScruffyButt/?checkout=cancel&request_id=<id>
```

On load:

```js
import { readCheckoutReturn, confirmCheckout } from "./api.js";

const ret = readCheckoutReturn();
if (ret && ret.state === "success") {
  const { captured } = await confirmCheckout(ret.requestId);
  // only show a confirmation when captured === true
}
```

The redirect is not proof of payment. The webhook is what records the capture, so always confirm through `/api/checkout/status`.

## Environment

The connected production checkout Worker reported live PayPal. Use the separately named preview Worker for sandbox verification. The production API and checkout sandbox have different contracts.
