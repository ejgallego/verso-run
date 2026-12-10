import assert from "node:assert/strict";
import { ViewHost } from "../web/presenter.js";

// Control paint and deadlines independently of the event loop. These are the
// loaded-document races that an ordinary fast iframe would rarely exercise.
function fixture() {
  const paints = new Map(), timers = new Map();
  let id = 0;
  globalThis.requestAnimationFrame = callback => { paints.set(++id, callback); return id; };
  globalThis.cancelAnimationFrame = key => paints.delete(key);
  globalThis.setTimeout = callback => { timers.set(++id, callback); return id; };
  globalThis.clearTimeout = key => timers.delete(key);
  const listeners = new Set();
  const document = globalThis.document = Object.assign(new EventTarget(), { hidden: false });
  const add = document.addEventListener.bind(document), remove = document.removeEventListener.bind(document);
  document.addEventListener = (type, callback, options) => { listeners.add(callback); add(type, callback, options); };
  document.removeEventListener = (type, callback) => { listeners.delete(callback); remove(type, callback); };
  const makeFrame = preview => {
    const f = Object.assign(new EventTarget(), {
      attrs: new Map([["data-preview", preview]]),
      setAttribute(name, value) {
        this.attrs.set(name, value);
        if (name === "data-preview" && value === "current") ++commits;
      },
    });
    return f;
  };
  let commits = 0;
  const current = makeFrame("current"), next = makeFrame("next");
  const position = { textContent: "" }, errorNode = { textContent: "" };
  const errors = [];
  const element = {
    querySelector(selector) {
      if (selector === '[data-preview="next"]') return next.attrs.get("data-preview") === "next" ? next : current;
      if (selector === '[data-preview="current"]') return current.attrs.get("data-preview") === "current" ? current : next;
      if (selector === ".lean-run-sequence-position") return position;
      if (selector === ".lean-run-sequence-error") return errorNode;
      return null;
    },
    replaceChildren() {},
    hidden: false,
  };
  const view = new ViewHost(element, "automaton", error => errors.push(error.message));
  view.active = true;
  return {
    view, paints, timers, errors, listeners,
    get commits() { return commits; },
    get disposed() { return view.active ? 0 : 1; },
    load: () => (next.attrs.get("data-preview") === "next" ? next : current).dispatchEvent(new Event("load")),
    hide() { document.hidden = true; document.dispatchEvent(new Event("visibilitychange")); },
    paint() {
      const [key, callback] = paints.entries().next().value;
      paints.delete(key); callback();
    },
  };
}

const value = { label: "Next", content: "<!doctype html><p>Next</p>", error: {kind:"none"} };
for (const painted of [0, 1]) {
  const f = fixture(), pending = f.view.update(value);
  f.load();
  for (let i = 0; i < painted; ++i) f.paint();
  f.hide();
  assert.equal(await pending, true);
  assert.equal(f.commits, 1); assert.deepEqual(f.errors, []);
  assert.equal(f.paints.size, 0); assert.equal(f.timers.size, 0); assert.equal(f.listeners.size, 0);
  f.view.clear(); assert.equal(f.disposed, 1);
}
{
  const f = fixture(), pending = f.view.update(value);
  f.hide();
  await Promise.resolve(); assert.equal(f.commits, 0);
  // Hiding cannot make an unloaded sandbox document eligible for commit.
  f.load(); assert.equal(await pending, true); assert.equal(f.commits, 1);
  assert.equal(f.paints.size, 0); assert.equal(f.listeners.size, 0);
  f.view.clear();
}
for (const loaded of [false, true]) {
  const f = fixture(), pending = f.view.update(value);
  if (loaded) f.load();
  f.hide(); f.view.clear();
  assert.equal(await pending, false); f.load();
  assert.equal(f.commits, 0); assert.deepEqual(f.errors, []);
  assert.equal(f.paints.size, 0); assert.equal(f.timers.size, 0); assert.equal(f.listeners.size, 0);
}
{
  const f = fixture(), pending = f.view.update(value);
  f.hide(); [...f.timers.values()][0]();
  assert.equal(await pending, false); f.load();
  assert.match(f.errors[0], /Frame loading timed out/);
  assert.equal(f.commits, 0); assert.equal(f.disposed, 1); assert.equal(f.listeners.size, 0);
}

// HTML view lifecycle: Stop mid-load, timeout, invalid payload, consecutive show, and dispose.
function htmlFixture() {
  const paints = new Map(), timers = new Map();
  let id = 0;
  globalThis.requestAnimationFrame = callback => { paints.set(++id, callback); return id; };
  globalThis.cancelAnimationFrame = key => paints.delete(key);
  globalThis.setTimeout = callback => { timers.set(++id, callback); return id; };
  globalThis.clearTimeout = key => timers.delete(key);
  const document = globalThis.document = Object.assign(new EventTarget(), { hidden: false });
  const attrs = new Map(), errors = [];
  const element = Object.assign(new EventTarget(), {
    hidden: true,
    attrs,
    setAttribute(name, value) { attrs.set(name, value); },
    removeAttribute(name) { attrs.delete(name); },
    replaceChildren() {},
  });
  const view = new ViewHost(element, "html", error => errors.push(error.message));
  return {
    view, element, paints, timers, errors,
    load: () => element.dispatchEvent(new Event("load")),
    paint() {
      const [key, callback] = paints.entries().next().value;
      paints.delete(key); callback();
    },
  };
}
{
  const f = htmlFixture();
  const pending = f.view.show({ srcdoc: "<!doctype html><p>A</p>" });
  assert.equal(f.element.hidden, false);
  assert.equal(f.view.hasValue, false);
  f.load(); f.paint(); f.paint();
  assert.equal(await pending, true);
  assert.equal(f.view.hasValue, true); assert.equal(f.view.shown, true);
  // A rerun keeps the shown document, inert, until the next one loads.
  f.view.retain();
  assert.equal(f.element.hidden, false);
  assert.equal(f.element.inert, true);
  assert.equal(f.element.attrs.get("aria-busy"), "true");
  assert.equal(f.element.attrs.get("srcdoc"), "<!doctype html><p>A</p>");
  const rerun = f.view.show({ srcdoc: "<!doctype html><p>A2</p>" });
  assert.equal(f.element.hidden, false);
  assert.equal(f.element.inert, true);
  f.load(); f.paint(); f.paint();
  assert.equal(await rerun, true);
  assert.equal(f.element.inert, false);
  assert.equal(f.element.attrs.has("aria-busy"), false);
  // Consecutive show clears active state until the new iframe loads.
  const second = f.view.show({ srcdoc: "<!doctype html><p>B</p>" });
  assert.equal(f.view.hasValue, false);
  f.view.clear();
  assert.equal(await second, false);
  assert.equal(f.element.hidden, true);
  assert.equal(f.element.attrs.has("srcdoc"), false);
  assert.deepEqual(f.errors, []);
  // Timeout reports error and clears.
  const timed = f.view.show({ srcdoc: "<!doctype html><p>Slow</p>" });
  [...f.timers.values()][0]();
  assert.equal(await timed, false);
  assert.match(f.errors[0], /View loading timed out/);
  assert.equal(f.element.hidden, true);
  // Invalid payload fails cleanly without leaving active state.
  assert.equal(await f.view.show({}), false);
  assert.match(f.errors[1], /Invalid Lean HTML preview payload/);
  // Disposed host ignores subsequent show().
  f.view.dispose();
  assert.equal(await f.view.show({ srcdoc: "<!doctype html><p>Late</p>" }), false);
  assert.equal(f.view.hasValue, false);
}

// Sequence view lifecycle: listener cleanup on clear() and frame-limit rejection.
{
  const errors = [];
  const makeNode = tag => {
    const node = Object.assign(new EventTarget(), {
      tag, className: "", textContent: "", value: "", attrs: new Map(), children: [],
      setAttribute(k, v) { this.attrs.set(k, v); },
      append(...xs) { this.children.push(...xs); },
      appendChild(x) { this.children.push(x); return x; },
      focus() { focused = this; },
    });
    return node;
  };
  let focused = null;
  const ownerDocument = { createElement: makeNode };
  let mounted = null;
  const root = Object.assign(makeNode("div"), {
    ownerDocument, hidden: true, replaceChildren(child) { mounted = child ?? null; },
    removeAttribute(k) { this.attrs.delete(k); },
  });
  const view = new ViewHost(root, "sequence", error => errors.push(error.message));
  const f0 = { label: "Zero", content: "<!doctype html>0", error: { kind: "none" } };
  const f1 = { label: "One", content: "<!doctype html>1", error: { kind: "some", value: "warn" } };
  assert.equal(await view.show({ initial: f0, steps: [f1] }), true);
  const [toolbar, strip, errorNode, preview] = mounted.children;
  const [previous, next, position] = toolbar.children;
  assert.equal(toolbar.attrs.get("role"), "group");
  assert.equal(strip.attrs.get("role"), "tablist");
  assert.equal(preview.attrs.get("role"), "tabpanel");
  assert.equal(strip.children[0].attrs.get("aria-controls"), preview.attrs.get("id"));
  assert.equal(position.tag, "output");
  assert.equal(position.textContent, "Step 1 of 2: Zero");
  assert.equal(preview.attrs.get("srcdoc"), f0.content);
  next.dispatchEvent(new Event("click"));
  assert.equal(position.textContent, "Step 2 of 2: One");
  assert.equal(errorNode.textContent, "warn");
  assert.deepEqual(strip.children.map(tab => [tab.attrs.get("aria-selected"), tab.attrs.get("tabindex")]),
    [["false", "-1"], ["true", "0"]]);
  // Arrow keys move the selection and focus; other keys pass through.
  const key = name => Object.assign(new Event("keydown", { cancelable: true }), { key: name });
  const home = key("Home");
  strip.dispatchEvent(home);
  assert.equal(home.defaultPrevented, true);
  assert.equal(position.textContent, "Step 1 of 2: Zero");
  assert.equal(focused, strip.children[0]);
  strip.dispatchEvent(key("ArrowRight"));
  assert.equal(position.textContent, "Step 2 of 2: One");
  const tab = key("Tab");
  strip.dispatchEvent(tab);
  assert.equal(tab.defaultPrevented, false);
  // Rerunning keeps the trace on screen, inert, until the next show replaces it.
  view.retain();
  assert.equal(root.hidden, false);
  assert.equal(root.inert, true);
  assert.equal(root.attrs.get("aria-busy"), "true");
  assert.equal(view.hasValue, false);
  previous.dispatchEvent(new Event("click"));
  assert.equal(position.textContent, "Step 2 of 2: One"); // listener aborted on retain()
  assert.equal(await view.show({ initial: f1, steps: [] }), true);
  assert.equal(root.inert, false);
  assert.equal(root.attrs.has("aria-busy"), false);
  assert.equal(mounted.children[0].children[2].textContent, "Step 1 of 1: One");
  view.clear();
  assert.equal(root.hidden, true);
  assert.equal(mounted, null);
  // Retaining a view that shows nothing just clears it.
  view.retain();
  assert.equal(root.inert, false);
  assert.equal(root.attrs.has("aria-busy"), false);
  assert.equal(await view.show({ initial: f0, steps: Array(128).fill(f0) }), false);
  assert.match(errors[0], /between 1 and 128 frames/);
}
console.log("loaded/hidden paint races, HTML show/Stop/timeout/dispose, and sequence listener lifetimes remain guarded");
