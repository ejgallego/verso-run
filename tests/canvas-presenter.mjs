import assert from "node:assert/strict";
import { formatPublishedResult } from "../web/contract.js";
import { validateCanvasView } from "../web/canvas.js";
import { LiveFrames } from "../web/presenter.js";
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
    const el = {
      style: {},
      width: 0,
      height: 0,
      setAttribute(name, value) { attrs.set(name, String(value)); },
      getAttribute(name) { return attrs.get(name) ?? null; },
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
  return { makeElement, ops };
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

// 2. Live frames paint into the hidden surface and keep the shown one until the
// caller swaps. Pixels reach the canvas without a copy. Both canvases release
// their GPU backing store, even after React has cleared its refs.
const { makeElement, ops } = makeFakeDom();
const loadCanvas = () => import("../web/canvas.js");
const canvases = new LiveFrames(loadCanvas);
const [shown, hidden] = [makeElement("canvas"), makeElement("canvas")];
canvases.refs[0](shown);
canvases.refs[1](hidden);
assert.equal(await canvases.stage("canvas", validView, true).done, 1, "paint into the hidden surface");
assert.equal(hidden.width, 4);
assert.equal(hidden.height, 3);
assert.equal(hidden.style.aspectRatio, "4 / 3");
assert.equal(shown.width, 0, "the visible surface is untouched");
const putOp = ops.find(op => op[0] === "putImageData");
assert.ok(putOp, "pixels blitted via putImageData");
assert.equal(putOp[3], rgba.buffer, "ImageData shares exact Uint8Array backing buffer (zero copy)");
assert.ok(ops.some(op => op[0] === "fillText" && op[3] === "hi"), "text command executed");
canvases.show(1);

// A superseded frame draws nothing; an invalid one rejects and keeps the shown frame.
const drawn = ops.length;
const superseded = canvases.stage("canvas", { ...validView, pixels: { kind: "none" } });
superseded.cancel();
assert.equal(await superseded.done, null);
assert.equal(ops.length, drawn);
assert.equal(shown.width, 0);
await assert.rejects(canvases.stage("canvas", { ...validView, width: 0 }).done);
assert.equal(hidden.width, 4, "the shown frame survives a failed paint");
await assert.rejects(new LiveFrames(loadCanvas).stage("canvas", validView).done, /Missing staged live preview/);

// Reuse the first buffer for an empty vector frame. No bitmap or opaque
// background can hide a missing clear.
canvases.show(await canvases.stage("canvas", validView).done);
const dimensions = [];
for (const key of ["width", "height"]) {
  let current = hidden[key];
  Object.defineProperty(hidden, key, {
    get() { return current; },
    set(value) { dimensions.push(key); current = value; },
  });
}
const beforeEmpty = ops.length;
const empty = { ...validView, pixels: { kind: "none" }, commands: [] };
assert.equal(await canvases.stage("canvas", empty).done, 1);
assert.deepEqual(ops.slice(beforeEmpty).filter(([op]) => op === "clearRect"),
  [["clearRect", 0, 0, 4, 3]]);

assert.deepEqual(dimensions, []);
// Discard the empty stage and repaint the same hidden slot with a new width.
assert.equal(await canvases.stage("canvas", { ...empty, width: 5 }).done, 1);
assert.deepEqual(dimensions, ["width"]);
assert.equal(hidden.style.aspectRatio, "5 / 3");

const release = canvases.releaser();
canvases.refs[0](null);
canvases.refs[1](null);
release();
for (const canvas of [shown, hidden]) {
  assert.equal(canvas.width, 0, "release zeroes canvas width to free GPU backing store");
  assert.equal(canvas.height, 0, "release zeroes canvas height to free GPU backing store");
}

// HTML frames load into the hidden sandboxed iframe. A cancelled load stays
// silent, and a stalled one times out with a message for the reader.
const previous = { document: globalThis.document, raf: globalThis.requestAnimationFrame,
  caf: globalThis.cancelAnimationFrame };
globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {} };
globalThis.requestAnimationFrame = callback => setTimeout(callback, 0);
globalThis.cancelAnimationFrame = id => clearTimeout(id);
try {
  const iframe = () => {
    const element = makeElement("iframe");
    const listeners = new Map();
    element.addEventListener = (type, listener) => listeners.set(type, listener);
    element.removeEventListener = type => listeners.delete(type);
    element.load = () => listeners.get("load")?.();
    return element;
  };
  const pages = new LiveFrames(loadCanvas);
  const [current, next] = [iframe(), iframe()];
  pages.refs[0](current);
  pages.refs[1](next);
  const first = pages.stage("html", "<p>one</p>", true);
  assert.equal(next.getAttribute("srcdoc"), "<p>one</p>");
  assert.equal(current.getAttribute("srcdoc"), null);
  next.load();
  assert.equal(await first.done, 1);
  pages.show(1);

  const cancelled = pages.stage("html", "<p>two</p>");
  assert.equal(current.getAttribute("srcdoc"), "<p>two</p>");
  cancelled.cancel();
  current.load();
  assert.equal(await cancelled.done, null);

  const stalled = new LiveFrames(loadCanvas, 10);
  stalled.refs[0](current);
  stalled.refs[1](next);
  stalled.show(1);
  await assert.rejects(stalled.stage("html", "<p>three</p>").done,
    error => error.name === "TimeoutError" && /^Frame loading timed out/.test(error.message));
  stalled.reset();
  await assert.rejects(stalled.stage("html", "<p>four</p>", true).done,
    error => error.name === "TimeoutError" && /^View loading timed out/.test(error.message));
  assert.equal(next.getAttribute("srcdoc"), "<p>four</p>", "reset paints the first frame into slot 1 again");
} finally {
  for (const [name, value] of [["document", previous.document],
    ["requestAnimationFrame", previous.raf], ["cancelAnimationFrame", previous.caf]]) {
    if (value === undefined) delete globalThis[name];
    else globalThis[name] = value;
  }
}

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

console.log("PASS canvas validation, live frame staging and cleanup, and worker zero-copy transfer");
