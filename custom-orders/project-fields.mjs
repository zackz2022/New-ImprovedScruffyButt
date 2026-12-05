// Canonical field IDs shared by Scruffy Butt request, agreement, invoice and rights-transfer drafts.
// A field ID is an identity, not an HTML selector. Never expose private records through URL parameters.
export const FIELD_VERSION = 1;
export const REQUEST_FIELDS = Object.freeze([
  Object.freeze({id:"client.name",elementId:"client-name",legacy:"name",required:true,max:100}),
  Object.freeze({id:"client.email",elementId:"client-email",legacy:"email",required:true,max:254}),
  Object.freeze({id:"project.service",elementId:"project-service",legacy:"service",required:true,max:140}),
  Object.freeze({id:"project.description",elementId:"project-details",legacy:"description",required:true,max:5000}),
  Object.freeze({id:"project.requestedDate",elementId:"requested-date",legacy:"requestedDate",required:false,max:10})
]);
export const PO_FIELD_ID = "project.purchaseOrder";
export function canonicalRequest(legacy) {
  if (!legacy || typeof legacy !== "object") throw Error("Request object required");
  const values = {};
  for (const field of REQUEST_FIELDS) {
    const raw = legacy[field.legacy] ?? legacy[field.id] ?? "";
    if (typeof raw !== "string") throw Error("Invalid request field: "+field.id);
    const value = raw.trim();
    if (value.length > field.max || (field.required && !value))
      throw Error("Missing or oversized field: "+field.id);
    values[field.id] = value;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values["client.email"]))
    throw Error("Invalid client email");
  if (values["project.requestedDate"] && !/^\d{4}-\d{2}-\d{2}$/.test(values["project.requestedDate"]))
    throw Error("Invalid requested date");
  return {version:FIELD_VERSION,fields:values};
}
export function readRequestForm(form) {
  if (!form || typeof form.querySelector !== "function") throw Error("Form required");
  const values={};
  for (const field of REQUEST_FIELDS) {
    const el=form.querySelector('[data-field-id="'+field.id+'"]');
    if (!el) throw Error("Missing form control: "+field.id);
    values[field.id] = String(el.value ?? "");
  }
  return canonicalRequest(values);
}
export function fillMatchingFields(root, record) {
  if (!root || typeof root.querySelectorAll !== "function") throw Error("Form container required");
  const values = record?.fields;
  if (!values || typeof values !== "object") throw Error("Field record required");
  let count=0;
  for (const fieldId of [...REQUEST_FIELDS.map(field=>field.id),PO_FIELD_ID]) {
    const value=values[fieldId];
    if (typeof value!=="string") continue;
    for (const el of root.querySelectorAll('[data-field-id="'+fieldId+'"]')) {
      if ("value" in el) {el.value=value;count++;}
    }
  }
  return count;
}
export function legacyRequestPayload(record) {
  const values=record?.fields;
  if (!values) throw Error("Field record required");
  const result={};
  for (const field of REQUEST_FIELDS) result[field.legacy]=values[field.id] ?? "";
  return result;
}
