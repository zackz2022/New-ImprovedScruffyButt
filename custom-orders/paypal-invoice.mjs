export const invoiceIdPattern = /^INV2-[A-Z0-9-]{8,60}$/;

export function usdCents(value) {
  if (typeof value !== "string" || !/^\d{1,7}(\.\d{1,2})?$/.test(value)) return null;
  const [dollars, fraction = ""] = value.split(".");
  return Number(dollars) * 100 + Number(fraction.padEnd(2, "0"));
}

function paypalCents(value) {
  return value?.currency_code === "USD" ? usdCents(value.value) : null;
}

export function verifyInvoice(invoice, expected) {
  const payments = invoice?.payments?.transactions;
  const total = paypalCents(invoice?.amount);
  const due = paypalCents(invoice?.due_amount);
  if (invoice?.id !== expected.id || invoice?.detail?.reference !== expected.purchaseOrder ||
      total !== expected.amount || invoice?.status !== "PAID" || (due !== 0 && invoice.due_amount !== undefined) ||
      paypalCents(invoice.payments?.paid_amount) !== expected.amount ||
      (invoice.refunds !== undefined && paypalCents(invoice.refunds?.refund_amount) !== 0) ||
      !Array.isArray(payments) || !payments.length) return null;
  const transactionIds = payments.map(payment => payment?.payment_id);
  if (payments.some(payment => payment?.type !== "PAYPAL" || !/^[A-Z0-9]{1,22}$/i.test(payment.payment_id ?? "") ||
      !paypalCents(payment.amount)) || new Set(transactionIds).size !== transactionIds.length ||
      payments.reduce((sum, payment) => sum + paypalCents(payment.amount), 0) !== expected.amount) return null;
  return { invoiceId: expected.id, amount: expected.amount, transactionIds };
}

export async function lookupSandboxInvoice(env, expected) {
  if (env.PAYPAL_ENVIRONMENT !== "sandbox" || !env.PAYPAL_CLIENT_ID || !env.PAYPAL_CLIENT_SECRET) {
    throw new Error("PayPal sandbox credentials unavailable");
  }
  if (!invoiceIdPattern.test(expected?.id ?? "") || !/^SBDD-\d{4}-[A-F0-9]{8}$/.test(expected?.purchaseOrder ?? "") ||
      !Number.isSafeInteger(expected.amount) || expected.amount <= 0) throw new Error("Invalid invoice details");
  const api = "https://api-m.sandbox.paypal.com";
  const tokenResponse = await fetch(api + "/v1/oauth2/token", {
    method: "POST",
    headers: { Authorization: "Basic " + btoa(env.PAYPAL_CLIENT_ID + ":" + env.PAYPAL_CLIENT_SECRET),
      "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials", signal: AbortSignal.timeout(8000), redirect: "error"
  });
  if (!tokenResponse.ok) throw new Error("PayPal authorization failed");
  const { access_token: token } = await tokenResponse.json();
  if (typeof token !== "string" || !token) throw new Error("PayPal authorization failed");
  const response = await fetch(api + "/v2/invoicing/invoices/" + expected.id, {
    headers: { Authorization: "Bearer " + token }, signal: AbortSignal.timeout(8000), redirect: "error"
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("PayPal invoice lookup failed");
  return verifyInvoice(await response.json(), expected);
}
