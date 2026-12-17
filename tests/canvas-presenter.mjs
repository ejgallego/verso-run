import assert from "node:assert/strict";
import { formatPublishedResult } from "../web/contract.js";
import { CanvasHost, drawCanvas, validateCanvasView } from "../web/canvas.js";
import { workerHandler } from "../web/worker-core.js";

const red = { r: 220, g: 40, b: 30, a: 255 };
const blue = { r: 20, g: 80, b: 200, a: 128 };
const white = { r: 255, g: 255, b: 255, a: 255 };

// Minimal ImageData polyfill for Node unit verification.
globalThis.ImageData = class ImageData {
  constructor(data, width, height) {
    assert.ok(data instanceof Uint8ClampedArray);
    assert.equal(data.byteLength, width * height * 4);
    this.data = data;
    this.width = width;
    this.height = height;
  }
};

function makeFakeDom() {
  const ops = [];
  const makeElement = tag => {
    const attrs = new Map();
    const children = [];
    const el = {
      tagName: tag.toUpperCase(),
      className: "",
      textContent: "",
      hidden: false,
      style: {},
      width: 0,
      height: 0,
      children,
      setAttribute(name, value) { attrs.set(name, String(value)); },
      getAttribute(name) { return attrs.get(name) ?? null; },
      appendChild(child) { children.push(child); return child; },
      replaceChildren(...next) { children.length = 0; children.push(...next); },
    };
    if (tag === "canvas") {
      el.getContext = kind => {
        assert.equal(kind, "2d");
        return {
          fillStyle: "",
          strokeStyle: "",
          lineWidth: 1,
          font: "",
          save() { ops.push(["save"]); },
          restore() { ops.push(["restore"]); },
          clearRect(...args) { ops.push(["clearRect", ...args]); },
          putImageData(img, x, y) { ops.push(["putImageData", img.width, img.height, img.data.buffer, x, y]); },
          fillRect(...args) { ops.push(["fillRect", this.fillStyle, ...args]); },
          strokeRect(...args) { ops.push(["strokeRect", this.strokeStyle, this.lineWidth, ...args]); },
          beginPath() { ops.push(["beginPath"]); },
          arc(...args) { ops.push(["arc", ...args]); },
          moveTo(...args) { ops.push(["moveTo", ...args]); },
          lineTo(...args) { ops.push(["lineTo", ...args]); },
          closePath() { ops.push(["closePath"]); },
          fill() { ops.push(["fill", this.fillStyle]); },
          stroke() { ops.push(["stroke", this.strokeStyle, this.lineWidth]); },
          fillText(text, x, y) { ops.push(["fillText", this.font, this.fillStyle, text, x, y]); },
        };
      };
    }
    return el;
  };
  const ownerDocument = { createElement: makeElement };
  const root = makeElement("div");
  root.ownerDocument = ownerDocument;
  root.hidden = true;
  return { root, ops };
}

// 1. Validation accepts valid pixels + all 9 vector commands and rejects malformed payloads.
const rgba = new Uint8Array(4 * 3 * 4);
rgba.set([255, 0, 0, 255], 0);
const validView = {
  width: 4,
  height: 3,
  pixels: { kind: "some", value: rgba },
  commands: [
    { kind: "clear", value: white },
    { kind: "fillRect", fields: { x: 1, y: 2, width: 3, height: 4, color: red } },
    { kind: "strokeRect", fields: { x: 0, y: 0, width: 4, height: 3, lineWidth: 1.5, color: blue } },
    { kind: "fillCircle", fields: { cx: 2, cy: 1.5, radius: 1, color: red } },
    { kind: "strokeCircle", fields: { cx: 2, cy: 1.5, radius: 1, lineWidth: 2, color: blue } },
    { kind: "line", fields: { x1: 0, y1: 0, x2: 4, y2: 3, lineWidth: 1, color: red } },
    { kind: "polyline", fields: { points: [{ x: 0, y: 0 }, { x: 2, y: 2 }, { x: 4, y: 0 }], lineWidth: 1, color: blue, closed: true } },
    { kind: "fillPolygon", fields: { points: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 2, y: 3 }], color: red } },
    { kind: "text", fields: { x: 1, y: 2, content: "hi", font: "12px monospace", color: red } },
  ],
  caption: "Test 4x3 canvas",
};
assert.equal(validateCanvasView(validView), validView);
assert.throws(
  () => formatPublishedResult({ input: { kind: "nat" }, presentation: { kind: "canvas" } }, validView),
  /view module/
);

for (const [label, bad] of [
  ["zero width", { ...validView, width: 0 }],
  ["oversize height", { ...validView, height: 4096 }],
  ["wrong pixel byteLength", { ...validView, pixels: { kind: "some", value: new Uint8Array(8) } }],
  ["NaN coordinate", { ...validView, commands: [{ kind: "fillRect", fields: { x: Number.NaN, y: 0, width: 1, height: 1, color: red } }] }],
  ["non-positive lineWidth", { ...validView, commands: [{ kind: "line", fields: { x1: 0, y1: 0, x2: 1, y2: 1, lineWidth: 0, color: red } }] }],
  ["negative radius", { ...validView, commands: [{ kind: "fillCircle", fields: { cx: 0, cy: 0, radius: -1, color: red } }] }],
  ["out-of-range channel", { ...validView, commands: [{ kind: "clear", value: { r: 256, g: 0, b: 0, a: 255 } }] }],
  ["unknown command", { ...validView, commands: [{ kind: "unknown" }] }],
]) {
  assert.throws(() => validateCanvasView(bad), Error, `should reject ${label}`);
}

// 2. CanvasHost renders zero-copy ImageData + all commands and releases GPU backing store on clear/dispose.
const { root, ops } = makeFakeDom();
const errors = [];
const host = new CanvasHost(root, error => errors.push(error));
assert.equal(await host.show(validView), true);
assert.equal(errors.length, 0);
assert.equal(host.hasValue, true);
assert.equal(host.shown, true);
assert.equal(root.hidden, false);
const figure = root.children[0];
const canvas = figure.children[0];
const figcaption = figure.children[1];
assert.equal(canvas.width, 4);
assert.equal(canvas.height, 3);
assert.equal(canvas.getAttribute("aria-label"), "Test 4x3 canvas");
assert.equal(figcaption.textContent, "Test 4x3 canvas");
const putOp = ops.find(op => op[0] === "putImageData");
assert.ok(putOp, "pixels blitted via putImageData");
assert.equal(putOp[3], rgba.buffer, "ImageData shares exact Uint8Array backing buffer (zero copy)");
assert.ok(ops.some(op => op[0] === "fillText" && op[3] === "hi"), "text command executed");

host.dispose();
assert.equal(host.hasValue, false);
assert.equal(host.shown, false);
assert.equal(root.hidden, true);
assert.equal(root.children.length, 0);
assert.equal(canvas.width, 0, "dispose zeroes canvas width to free GPU backing store");
assert.equal(canvas.height, 0, "dispose zeroes canvas height to free GPU backing store");

// Invalid view triggers onError and leaves slot hidden.
assert.equal(await host.show({ ...validView, width: 0 }), false);
assert.equal(errors.length, 1);
assert.equal(root.hidden, true);

// 3. worker-core transfers CanvasView pixel buffer with zero copy and slices subviews safely.
const posted = [];
const origPostMessage = globalThis.postMessage;
globalThis.postMessage = (message, transfer) => posted.push({ message, transfer });
try {
  const fullBytes = new Uint8Array(2 * 2 * 4);
  const subParent = new ArrayBuffer(64);
  const subBytes = new Uint8Array(subParent, 8, 2 * 2 * 4);
  let callIndex = 0;
  const handler = workerHandler(async () => ({
    call() {
      return {
        width: 2,
        height: 2,
        pixels: { kind: "some", value: callIndex++ === 0 ? fullBytes : subBytes },
        commands: [],
        caption: "",
      };
    },
    dispose() {},
  }), { ownsCanvasPixels: true });
  const description = {
    declaration: "Test.canvas",
    callable: "Test.canvas",
    form: { input: { kind: "nat" }, presentation: { kind: "canvas" } },
  };
  await handler({ data: { requestId: 1, operation: "invoke", input: "1", description, programRequest: {} } });
  const success1 = posted.find(p => p.message.requestId === 1 && p.message.state === "success");
  assert.equal(success1.transfer[0], fullBytes.buffer, "standalone Uint8Array transferred directly");

  await handler({ data: { requestId: 2, operation: "invoke", input: "2", description, programRequest: {} } });
  const success2 = posted.find(p => p.message.requestId === 2 && p.message.state === "success");
  assert.equal(success2.transfer.length, 1);
  assert.notEqual(success2.transfer[0], subParent, "subview sliced so parent buffer is never detached");
  assert.equal(success2.transfer[0], success2.message.result.pixels.value.buffer);

  // Reuse the identical backing store for every observation. An actual
  // transfer detaches the sender's buffer, unlike the stub above.
  const source = new Uint8Array(16).fill(200);
  const cached = Object.freeze({ width: 2, height: 2, pixels: { kind: "some", value: source },
    commands: [], caption: "Retained" });
  const frame = { content: cached, label: "Frame", error: { kind: "none" } };
  const display = workerHandler(async () => ({
    call: () => ({ controls: [{ label: "Target", min: 0, value: 0, max: 9 }],
      session: {
        initial: { frame, demand: "idle" },
        dispatch: () => ({ frame, demand: "refine" }),
        advance: () => ({ frame, demand: "idle" }),
      } }),
    dispose() {},
  }));
  const live = { ...description, form: { ...description.form, presentation: { kind: "display", frame: "canvas" } } };
  const replies = [];
  globalThis.postMessage = (message, transfer) => {
    if (message.state === "success") assert.equal(transfer[0], message.result.frame.content.pixels.value.buffer);
    replies.push(structuredClone(message, { transfer }));
  };
  for (const operation of ["invoke", "dispatch", "advance"]) {
    await display({ data: { requestId: replies.length, operation, input: operation === "dispatch" ? [4] : "4", description: live, programRequest: {} } });
    assert.equal(replies.at(-1).state, "success");
    assert.equal(source.byteLength, 16);
    assert.deepEqual(replies.at(-1).result.frame.content.pixels.value, source);
  }

  // VIR lifts a fresh array on each call, even for the same Lean ByteArray.
  let lifted;
  const observe = () => {
    lifted = source.slice();
    const content = { ...cached, pixels: { kind: "some", value: lifted } };
    return { frame: { ...frame, content }, demand: "idle" };
  };
  const owned = workerHandler(async () => ({
    call: () => ({ controls: [{ label: "Target", min: 0, value: 0, max: 9 }],
      session: { initial: observe(), dispatch: observe, advance: observe } }),
    dispose() {},
  }), { ownsCanvasPixels: true });
  for (const operation of ["invoke", "dispatch", "advance"]) {
    await owned({ data: { requestId: replies.length, operation, input: operation === "dispatch" ? [4] : "4", description: live, programRequest: {} } });
    assert.equal(replies.at(-1).state, "success");
    assert.equal(lifted.byteLength, 0, "transfer the lifted bytes without another copy");
    assert.deepEqual(replies.at(-1).result.frame.content.pixels.value, source);
  }
} finally {
  globalThis.postMessage = origPostMessage;
}

console.log("PASS canvas validation, CanvasHost rendering/RAII cleanup, and worker zero-copy transfer");
