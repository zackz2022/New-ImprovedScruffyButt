// Owner review task payload for one accepted internal website request.
// No pricing, invoice, signature, or customer action belongs in this task.
const text = value => typeof value === "string" ? value.trim() : "";
export function buildStartProjectAsanaTask(order, projectGid) {
  const po = text(order?.purchase_order);
  const name = text(order?.client_name);
  const service = text(order?.service);
  if (!/^SBDD-\d{4}-\d{7,8}$/.test(po) || !name || !service ||
      !/^\d{10,30}$/.test(text(projectGid))) throw Error("Invalid purchase-order intake task");
  return {
    name:"Start Project | "+po+" | "+name,
    notes:"New project request. Purchase order: "+po+
      "\nService: "+service+
      "\nStatus: Awaiting owner review.\nSource: Scruffy Butt internal website."+
      "\nAction: Review the original request in the protected owner workspace, then approve Start Project to prepare Sections 1-3 agreement."+
      "\nNot an invoice and no payment requested.",
    projects:[projectGid],
    assignee:"me"
  };
}
