import assert from "node:assert/strict";
import { test } from "node:test";
import { bindCopyrightDraftApproval, bindCopyrightSignaturePreview, copyrightPdfPreview } from "./copyright-signature-preview.mjs";

function makePanel(currentDate) {
  const fields = new Map();
  for (const selector of ["canvas", "input[type=date]", "[data-clear]", "[data-apply]", "[role=status]"])
    fields.set(selector, new EventTarget());
  const canvas = fields.get("canvas");
  const date = fields.get("input[type=date]");
  const apply = fields.get("[data-apply]");
  const clear = fields.get("[data-clear]");
  const noOp = () => {};
  Object.assign(canvas, {
    width: 640,
    height: 180,
    setPointerCapture: noOp,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 320, height: 90 }),
    getContext: () => ({ beginPath: noOp, moveTo: noOp, lineTo: noOp, stroke: noOp, clearRect: noOp })
  });
  date.value = "";
  apply.disabled = true;
  bindCopyrightSignaturePreview({ querySelector: selector => fields.get(selector) }, currentDate);
  const pointer = (type, clientX) => canvas.dispatchEvent(Object.assign(new Event(type), {
    pointerId: 1, button: 0, clientX, clientY: 20
  }));
  return { pointer, date, apply, clear };
}

test("each drawing applies its own date, and clearing the drawing clears that date", () => {
  let now = new Date(2026, 11, 5, 23, 59);
  const owner = makePanel(() => now);
  const client = makePanel(() => now);
  owner.pointer("pointerdown", 10);
  owner.pointer("pointerup", 10);
  assert.equal(owner.apply.disabled, true);

  for (const panel of [owner, client]) {
    panel.pointer("pointerdown", 10);
    panel.pointer("pointermove", 32);
    panel.pointer("pointerup", 32);
    assert.equal(panel.apply.disabled, false);
    assert.equal(panel.date.value, "");
  }
  owner.apply.dispatchEvent(new Event("click"));
  now = new Date(2026, 11, 6, 0, 1);
  client.apply.dispatchEvent(new Event("click"));
  assert.equal(owner.date.value, "2026-12-05");
  assert.equal(client.date.value, "2026-12-06");

  owner.clear.dispatchEvent(new Event("click"));
  assert.equal(owner.date.value, "");
  assert.equal(owner.apply.disabled, true);
  assert.equal(client.date.value, "2026-12-06");
});

test("applied drawings enable preview and download of the same PDF", async t => {
  const date = { value: "" };
  const panel = {
    dataset: { signaturePreview: "owner" },
    querySelector: selector => selector === "canvas" ? { toDataURL: () => "data:image/png;base64,ink" } : date
  };
  const anchor = () => ({ hidden: true, removeAttribute(name) { delete this[name]; } });
  const view = anchor(), download = anchor(), status = {};
  const elements = new Map([["[data-pdf-status]", status], ["[data-pdf-view]", view], ["[data-pdf-download]", download]]);
  const section = { querySelectorAll: () => [panel], querySelector: selector => elements.get(selector) };
  const original = globalThis.PDFLib;
  globalThis.PDFLib = {};
  t.after(() => { globalThis.PDFLib = original; });
  t.mock.method(globalThis, "fetch", async () => new Response("%PDF-template"));
  const render = copyrightPdfPreview(section, {
    purchaseOrder: "SBDD-2026-0000024", templateUrl: "/test-template", fields: { revision: 1 }
  }, async (_library, template, fields, signatures) => {
    assert.equal(new TextDecoder().decode(template), "%PDF-template");
    assert.deepEqual(fields, { revision: 1 });
    assert.deepEqual(signatures, [{role:"owner",date:"2026-12-05",image:"data:image/png;base64,ink"}]);
    return new TextEncoder().encode("%PDF-preview");
  });
  await render();
  assert.equal(view.hidden, true);
  date.value = "2026-12-05";
  await render();
  assert.equal(view.hidden, false);
  assert.equal(download.hidden, false);
  assert.equal(view.href, download.href);
  assert.match(download.href, /^blob:/);
  assert.equal(download.download, "copyright-transfer-SBDD-2026-0000024-preview.pdf");
  date.value = "";
  await render();
  assert.equal(view.hidden, true);
  assert.equal(download.href, undefined);
});

test("draft approval sends same-origin JSON and shows the result without leaving the page", async t => {
  let click;
  const button = { disabled: false, hidden: false, dataset: { csrf: "test-token" },
    addEventListener: (_name, handler) => { click = handler; } };
  const status = {};
  const address = "https://example.test/__private/agreement-form?kind=section_4&po=SBDD-2026-0000024";
  let reject = true;
  t.mock.method(globalThis,"fetch",async (url,options) => {
    assert.equal(url,address);
    assert.equal(options.mode,"cors");
    assert.equal(options.credentials,"same-origin");
    assert.equal(options.redirect,"error");
    assert.equal(options.headers["Content-Type"],"application/json");
    assert.deepEqual(JSON.parse(options.body),{decision:"approve",csrf:"test-token"});
    return reject ? new Response(null,{status:403}) : Response.json({approved:true,revision:1});
  });
  bindCopyrightDraftApproval(button,status,address);
  await click();
  assert.equal(button.disabled,false);
  assert.match(status.textContent,/Refresh the page/);
  reject=false;
  await click();
  assert.equal(button.hidden,true);
  assert.match(status.textContent,/Owner approval recorded for revision 1/);
});
