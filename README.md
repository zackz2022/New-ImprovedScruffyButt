# Scruffy Butt Digital Designs

The storefront sells digital books and accepts inquiries for custom design services.

- [Project workflow and branch integration](PROJECT-WORKFLOW.md)
- [Custom Orders setup](custom-orders/README.md) and [fictional workflow preview](custom-order-preview.html)
- [Service checkout sandbox](SERVICE-CHECKOUT-SANDBOX.md)
- [Bookstore analytics setup](BOOKSTORE-ANALYTICS.md)

The [shared pricing module](pricing.js) contains the Creative Cart quote catalog and the checkout calculations. The pricing page, package builder, and Workers use it. Service checkout uses the [checkout catalog](catalog.json).

Run the pricing and service checkout checks with Node 24.

```sh
node service-pricing.test.mjs
node service-checkout.test.mjs
node custom-orders/project-workflow.test.mjs
```
