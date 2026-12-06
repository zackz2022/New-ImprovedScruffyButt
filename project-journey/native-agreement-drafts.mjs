import { createBlankForm } from "../blank-forms/catalog.mjs";

const initialRevision = 1;
const clean = value => typeof value === "string" && value.trim() ? value.trim() : null;

function requestedServices(order) {
  try {
    const parsed = JSON.parse(order.requested_work || "null");
    if (Array.isArray(parsed) && parsed.length) {
      return parsed.flatMap(item => {
        if (typeof item === "string") return clean(item) ? [{ name: clean(item), quantity: 1, addOns: [] }] : [];
        const name = clean(item?.name);
        if (!name) return [];
        const addOns = Array.isArray(item.addOns) ? item.addOns.flatMap(addOn => {
          const label = clean(addOn?.name);
          if (!label) return [];
          return [{ name: label, quantity: Number.isInteger(addOn.quantity) && addOn.quantity > 0
            ? addOn.quantity : 1, details: clean(addOn.details) }];
        }) : [];
        return [{ name, quantity: Number.isInteger(item.quantity) && item.quantity > 0
          ? item.quantity : 1, addOns }];
      });
    }
  } catch { /* Older orders may only have a text service summary. */ }
  const name = clean(order.service);
  return name ? [{ name, quantity: 1, addOns: [] }] : [];
}

export function buildInitialAgreementDrafts(order, inputs = {}) {
  if (!/^SBDD-\d{4}-\d{7,}$/.test(order?.purchase_order || "") || order.stage !== "agreement")
    throw new TypeError("Confirmed PO in the Agreement stage required");

  const customer = clean(order.client_name);
  const services = requestedServices(order);
  const addOns = services.flatMap(service => service.addOns.map(addOn => ({
    service: service.name, ...addOn
  })));
  const requestedAt = new Date(order.created_at);
  const create = (templateId, mapped) => {
    const draft = createBlankForm(templateId);
    Object.assign(draft.values, { purchaseOrder: order.purchase_order, revision: initialRevision }, mapped);
    return draft;
  };

  const drafts = [create("customer-agreement", {
    customerLegalName: customer,
    email: clean(order.client_email),
    phone: clean(inputs.phone),
    initialRequestDate: Number.isFinite(requestedAt.getTime()) ? requestedAt.toISOString().slice(0, 10) : null,
    projectDescription: clean(order.description),
    requestedDeliveryDate: clean(order.requested_date),
    services: services.map(({ name, quantity }) => ({ name, quantity })),
    addons: addOns,
    customizations: addOns.filter(item => item.details)
  }), create("liability-acknowledgment", {})];
  if (inputs.nda_requested === 1) drafts.push(create("nda", { parties: customer ? [customer] : null }));
  return drafts;
}

export function buildCopyrightTransferDraft(order, invoiceRevision, approvedLines) {
  const draft = createBlankForm("copyright-transfer");
  const requestedAt = new Date(order.created_at || "");
  const lines = approvedLines.flatMap(line => {
    const name = clean(line?.name);
    const quantity = line?.quantity;
    return name && Number.isSafeInteger(quantity) && quantity > 0
      ? [{ name, quantity, kind: line.kind }] : [];
  });
  const labels = kind => lines.filter(line => line.kind === kind)
    .map(({ name, quantity }) => quantity === 1 ? name : `${name} × ${quantity}`);
  Object.assign(draft.values, {
    purchaseOrder: order.purchase_order,
    revision: invoiceRevision,
    initialRequestDate: Number.isFinite(requestedAt.getTime()) ? requestedAt.toISOString().slice(0, 10) : null,
    customerName: clean(order.client_name),
    approvedServices: labels("Agreed scope"),
    addons: labels("Approved extra work")
  });
  draft.status = "awaiting-owner-review";
  return draft;
}

export async function prepareInitialAgreementDrafts(db, order) {
  const inputs = await db.prepare("SELECT phone,nda_requested FROM journey_request_form_inputs WHERE order_id=?")
    .bind(order.id).first();
  const drafts = buildInitialAgreementDrafts(order, inputs || {});
  const now = new Date().toISOString();
  const writes=drafts.map(draft => db.prepare(
    "INSERT OR IGNORE INTO journey_agreement_drafts(order_id,revision,template_id,design_id,values_json,prepared_at) " +
    "SELECT id,?,?,?,?,? FROM journey_orders WHERE id=? AND purchase_order=? AND stage='agreement'"
  ).bind(initialRevision, draft.templateId, draft.design, JSON.stringify(draft.values), now, order.id, order.purchase_order));
  writes.push(db.prepare(
    "INSERT OR IGNORE INTO journey_events(event_id,order_id,event_type,happened_at) "+
    "SELECT ?,id,'agreement-drafts-prepared',? FROM journey_orders "+
    "WHERE id=? AND purchase_order=? AND stage='agreement'"
  ).bind("agreement-drafts-"+order.purchase_order+"-v"+initialRevision,now,order.id,order.purchase_order));
  await db.batch(writes);
  const { results } = await db.prepare(
    "SELECT template_id FROM journey_agreement_drafts WHERE order_id=? AND revision=? ORDER BY template_id"
  ).bind(order.id, initialRevision).all();
  const saved = new Set((results || []).map(row => row.template_id));
  if (drafts.some(draft => !saved.has(draft.templateId))) throw new Error("Initial agreement drafts were not filed");
  return drafts.map(draft => draft.templateId);
}
