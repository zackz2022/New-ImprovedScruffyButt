import { WorkerEntrypoint } from "cloudflare:workers";
import { lookupSandboxInvoice } from "./paypal-invoice.mjs";

export class CustomOrderInvoices extends WorkerEntrypoint {
  verifyInvoice(expected) {
    return lookupSandboxInvoice(this.env, expected);
  }
}

export default {
  async fetch() {
    return new Response("Hello world");
  }
};
