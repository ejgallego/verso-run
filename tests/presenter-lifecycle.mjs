import assert from "node:assert/strict";
import { waitForPreview } from "../web/presenter.js";
import * as Preact from "../web/vendor/preact.js";
import { createRunUi } from "../web/ui.js";

// 1. Control paint and abort independently of the event loop to test every
// loaded/hidden/abort race on waitForPreview.
function previewFixture() {
  const paints = new Map();
  let id = 0;
  globalThis.requestAnimationFrame = callback => { paints.set(++id, callback); return id; };
  globalThis.cancelAnimationFrame = key => paints.delete(key);
  const listeners = new Set();
  const document = globalThis.document = Object.assign(new EventTarget(), { hidden: false });
  const add = document.addEventListener.bind(document), remove = document.removeEventListener.bind(document);
  document.addEventListener = (type, callback, options) => { listeners.add(callback); add(type, callback, options); };
  document.removeEventListener = (type, callback) => { listeners.delete(callback); remove(type, callback); };
  const frame = new EventTarget();
  const controller = new AbortController();
  return {
    frame, controller, paints, listeners,
    load: () => frame.dispatchEvent(new Event("load")),
    hide() { document.hidden = true; document.dispatchEvent(new Event("visibilitychange")); },
    paint() {
      const [key, callback] = paints.entries().next().value;
      paints.delete(key); callback();
    },
  };
}

// Loaded document resolves after 2 paints, or immediately on hide after 0 or 1 paint.
for (const painted of [0, 1]) {
  const f = previewFixture();
  const pending = waitForPreview(f.frame, f.controller.signal);
  f.load();
  for (let i = 0; i < painted; ++i) f.paint();
  f.hide();
  await pending;
  assert.equal(f.paints.size, 0);
  assert.equal(f.listeners.size, 0);
}
{
  const f = previewFixture();
  const pending = waitForPreview(f.frame, f.controller.signal);
  f.load();
  f.paint();
  f.paint();
  await pending;
  assert.equal(f.paints.size, 0);
  assert.equal(f.listeners.size, 0);
}
{
  // Hiding cannot make an unloaded sandbox document settle; it resolves on load.
  const f = previewFixture();
  let settled = false;
  const pending = waitForPreview(f.frame, f.controller.signal).then(() => { settled = true; });
  f.hide();
  await Promise.resolve();
  assert.equal(settled, false);
  f.load();
  await pending;
  assert.equal(settled, true);
  assert.equal(f.paints.size, 0);
  assert.equal(f.listeners.size, 0);
}
for (const loaded of [false, true]) {
  // Abort rejects cleanly and removes all listeners/RAF handles.
  const f = previewFixture();
  const pending = waitForPreview(f.frame, f.controller.signal);
  if (loaded) f.load();
  f.controller.abort(new Error("stopped"));
  await assert.rejects(pending, /stopped/);
  assert.equal(f.paints.size, 0);
  assert.equal(f.listeners.size, 0);
}

// 2. Verify createRunUi(Preact) constructs all shared declarative components cleanly.
const ui = createRunUi(Preact);
for (const name of [
  "ErrorBoundary", "HtmlPreview", "SequenceView", "AutomatonView",
  "CanvasView", "Scene3DView", "CustomResultView", "RunConsole",
]) {
  assert.equal(typeof ui[name], "function", `missing component ${name}`);
}

console.log("loaded/hidden paint races, abort cleanup, and createRunUi(Preact) factory verified");
