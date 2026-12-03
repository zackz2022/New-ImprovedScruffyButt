import { WorkerEntrypoint } from "cloudflare:workers";
import { inspectSandboxInvoice, lookupSandboxInvoice, verifySandboxWebhook } from "./paypal-invoice.mjs";

export class CustomOrderInvoices extends WorkerEntrypoint {
  verifyInvoice(expected) {
    return lookupSandboxInvoice(this.env, expected);
  }

  inspectInvoice(expected) {
    return inspectSandboxInvoice(this.env, expected);
  }

  verifyWebhook(event, signature) {
    return verifySandboxWebhook(this.env, event, signature);
  }
}

export default {
  async fetch() {
    return new Response("Hello world");
  }
};
