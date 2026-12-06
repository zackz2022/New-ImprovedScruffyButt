import assert from "node:assert/strict";
import { test } from "node:test";
import { bindCopyrightSignaturePreview } from "./copyright-signature-preview.mjs";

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
