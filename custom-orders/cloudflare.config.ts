// PREVIEW ONLY. Do not deploy until Cloudflare CLI compatibility,
// preview bindings, secrets, Queue retries and recovery have been reviewed.
// Customer submissions and Queue processing remain disabled.
import { bindings, defineConfig, exports } from "cf/config";

export default defineConfig({
  worker: {
    name: "scruffy-custom-orders-preview",
    entrypoint: "./direct-intake-worker.mjs",
    compatibilityDate: "2026-12-05",
    exports: {
      ScruffyAdmission: exports.durableObject({ storage: "sqlite" }),
    },
    env: {
      DIRECT_INTAKE_ENABLED: bindings.text("false"),
      PRIVATE_QUEUE_CONSUMER_ENABLED: bindings.text("false"),
      TURNSTILE_HOSTNAMES: bindings.text("www.scruffybuttdigitaldesigns.com"),
      ORDERS: bindings.d1({
        name: "scruffy-custom-orders-preview",
        id: "b8aa1c2b-01c1-46d6-b6ad-44c4e9a6e27f",
      }),
      PRIVATE_ORDER_PAYLOADS: bindings.r2({
        name: "scruffy-private-orders-preview",
      }),
      ORDER_QUEUE: bindings.queue({
        name: "scruffy-orders-preview",
      }),
      INTAKE_ADMISSION: bindings.durableObject({
        worker: "scruffy-custom-orders-preview",
        exportName: "ScruffyAdmission",
      }),
      TURNSTILE_SECRET: bindings.secret(),
      DEDUP_HMAC_SECRET: bindings.secret(),
      INTAKE_INTERNAL_SECRET: bindings.secret(),
    },
  },
});
