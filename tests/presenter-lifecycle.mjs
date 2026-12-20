import assert from "node:assert/strict";
import { Presentation, waitForPreview } from "../web/presenter.js";
import * as Preact from "../web/vendor/preact.js";
import { createRunUi } from "../web/ui.js";

// The worker can publish a frame before its promise resumes. Exercise both
// completion orders without timers, rendering, or a particular UI scheduler.
{
  const view = new Presentation();
  for (const result of ["shown", "skipped"]) {
    let release;
    const worker = new Promise(resolve => { release = resolve; });
    const early = view.advance(() => {
      const token = view.token;
      assert.ok(view.finish(token, result));
      assert.equal(view.finish(token, "shown"), false);
      return worker;
    });
    let complete = false;
    early.then(() => { complete = true; });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(complete, false);
    release();
    assert.equal(await early, result);

    const late = view.advance(async () => {});
    const token = view.token;
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(view.finish(token, result));
    assert.equal(await late, result);
  }

  const held = view.advance(async () => {});
  const retired = view.token;
  view.reset();
  const replacement = view.advance(async () => {});
  await assert.rejects(held, { name: "AbortError" });
  assert.equal(view.finish(retired, "shown"), false);
  view.finish(view.token, "shown");
  assert.equal(await replacement, "shown");

  const paint = view.advance(async () => {});
  view.reset(new Error("paint failed"));
  await assert.rejects(paint, /paint failed/);
  await assert.rejects(view.advance(() => { throw new Error("sync failure"); }), /sync failure/);
  const failed = view.advance(async () => { throw new Error("worker failed"); });
  const stale = view.token;
  await assert.rejects(failed, /worker failed/);
  assert.equal(view.finish(stale, "shown"), false);
}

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

// 2. Minimal DOM harness for exercising real createRunUi(Preact) components
// and lifecycle/race invariants in Node.
function createFakeDom() {
  const paints = [];
  globalThis.requestAnimationFrame = cb => { paints.push(cb); return paints.length; };
  globalThis.cancelAnimationFrame = () => {};

  class FakeNode extends EventTarget {
    constructor(nodeType) {
      super();
      this.nodeType = nodeType;
      this.parentNode = null;
      this.childNodes = [];
    }
    get firstChild() { return this.childNodes[0] ?? null; }
    get nextSibling() {
      if (!this.parentNode) return null;
      const i = this.parentNode.childNodes.indexOf(this);
      return i >= 0 ? (this.parentNode.childNodes[i + 1] ?? null) : null;
    }
    contains(other) {
      for (let cur = other; cur; cur = cur.parentNode) if (cur === this) return true;
      return false;
    }
    appendChild(child) { return this.insertBefore(child, null); }
    insertBefore(child, ref) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      const idx = ref ? this.childNodes.indexOf(ref) : -1;
      if (idx >= 0) this.childNodes.splice(idx, 0, child);
      else this.childNodes.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) this.childNodes.splice(idx, 1);
      child.parentNode = null;
      return child;
    }
    replaceChildren(...nodes) {
      while (this.childNodes.length) this.removeChild(this.childNodes[0]);
      for (const n of nodes) this.appendChild(n);
    }
  }

  class FakeText extends FakeNode {
    constructor(data) { super(3); this._data = String(data ?? ""); }
    get data() { return this._data; }
    set data(v) { this._data = String(v ?? ""); }
    get textContent() { return this._data; }
    set textContent(v) { this._data = String(v ?? ""); }
  }

  class FakeElement extends FakeNode {
    constructor(tag) {
      super(1);
      this.tagName = tag.toUpperCase();
      this.localName = tag.toLowerCase();
      this._attrs = new Map();
      this.style = { setProperty: (k, v) => { this.style[k] = v; } };
      this.hidden = false;
      this.disabled = false;
      this.inert = false;
      this.value = "";
      this.defaultValue = "";
      this.width = 0;
      this.height = 0;
      this.onsubmit = null;
      this.onclick = null;
      this.oninput = null;
      this.onchange = null;
      this.onkeydown = null;
      this.dataset = new Proxy({}, {
        get: (_, key) => this._attrs.get("data-" + String(key).replace(/[A-Z]/g, m => "-" + m.toLowerCase())),
        set: (_, key, val) => {
          this._attrs.set("data-" + String(key).replace(/[A-Z]/g, m => "-" + m.toLowerCase()), String(val));
          return true;
        },
        deleteProperty: (_, key) => {
          this._attrs.delete("data-" + String(key).replace(/[A-Z]/g, m => "-" + m.toLowerCase()));
          return true;
        },
      });
    }
    get className() { return this._attrs.get("class") ?? ""; }
    set className(v) { this._attrs.set("class", String(v ?? "")); }
    get id() { return this._attrs.get("id") ?? ""; }
    set id(v) { this._attrs.set("id", String(v ?? "")); }
    get textContent() { return this.childNodes.map(c => c.textContent).join(""); }
    set textContent(v) {
      this.replaceChildren();
      if (v !== "" && v != null) this.appendChild(new FakeText(v));
    }
    setAttribute(k, v) {
      this._attrs.set(k, String(v));
      if (k === "value") this.value = String(v);
      if (k === "hidden") this.hidden = true;
      if (k === "disabled") this.disabled = true;
    }
    getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null; }
    hasAttribute(k) { return this._attrs.has(k); }
    removeAttribute(k) {
      this._attrs.delete(k);
      if (k === "hidden") this.hidden = false;
      if (k === "disabled") this.disabled = false;
    }
    toggleAttribute(k, force) {
      if (force) this.setAttribute(k, "");
      else this.removeAttribute(k);
    }
    focus() { doc.activeElement = this; }
    matches(sel) {
      if (sel.startsWith(".")) return this.className.split(/\s+/).includes(sel.slice(1));
      if (sel.startsWith("[type=")) {
        const wanted = sel.slice(6, -1).replace(/^["']|["']$/g, "");
        return (this.getAttribute("type") ?? this.type) === wanted;
      }
      return this.localName === sel.toLowerCase();
    }
    closest(sel) {
      for (let cur = this; cur; cur = cur.parentNode) {
        if (cur.nodeType === 1 && cur.matches(sel)) return cur;
      }
      return null;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = node => {
        for (const child of node.childNodes) {
          if (child.nodeType === 1) {
            if (child.matches(sel)) out.push(child);
            walk(child);
          }
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
    dispatchEvent(event) {
      let ok = super.dispatchEvent(event);
      if (event.bubbles && this.parentNode) ok = this.parentNode.dispatchEvent(event) && ok;
      return ok;
    }
  }

  const doc = Object.assign(new EventTarget(), {
    hidden: false,
    activeElement: null,
    createElement(tag) {
      const el = new FakeElement(tag);
      el.ownerDocument = doc;
      if (tag === "canvas") {
        el.getContext = kind => {
          if (kind === "2d") {
            return {
              save() {}, restore() {}, clearRect() {}, putImageData() {},
              fillRect() {}, strokeRect() {}, beginPath() {}, arc() {},
              moveTo() {}, lineTo() {}, closePath() {}, fill() {}, stroke() {}, fillText() {},
            };
          }
          return null;
        };
      }
      return el;
    },
    createElementNS(_ns, tag) { return doc.createElement(tag); },
    createTextNode(text) { return new FakeText(text); },
  });
  globalThis.document = doc;
  const flushPaints = () => {
    while (paints.length) {
      const batch = paints.splice(0);
      for (const cb of batch) cb();
    }
  };
  return { doc, flushPaints };
}

const flush = async (ticks = 4) => {
  for (let i = 0; i < ticks; ++i) await Promise.resolve();
};

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

const ui = createRunUi(Preact);
const {
  ErrorBoundary, HtmlPreview, SequenceView, AutomatonView,
  CanvasView, Scene3DView, CustomResultView, RunConsole,
} = ui;

for (const name of [
  "ErrorBoundary", "HtmlPreview", "SequenceView", "AutomatonView",
  "CanvasView", "Scene3DView", "CustomResultView", "RunConsole",
]) {
  assert.equal(typeof ui[name], "function", `missing component ${name}`);
}

// 3. P0-1: Second-run presentation errors on CustomResultView report the second run's token.
{
  const { doc } = createFakeDom();
  const mount = doc.createElement("div");
  const errors = [];
  const readies = [];
  let showCalls = 0;
  const fakeRendererUrl = `data:text/javascript,${encodeURIComponent(`
    let n = 0;
    export function mount(slot) {
      return {
        show(v) { if (++n === 2) throw new Error("boom on second run"); slot.textContent = String(v); },
        clear() { slot.textContent = ""; },
      };
    }
  `)}`;
  const renderCustom = payload => Preact.render(Preact.createElement(CustomResultView, {
    payload,
    paused: false,
    onReady: (token, val) => readies.push([token, val]),
    onError: (token, err) => errors.push([token, err.message]),
    onStoppableChange: () => {},
  }), mount);

  renderCustom({ kind: "custom", data: "first", meta: { rendererUrl: fakeRendererUrl }, token: 1 });
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(readies, [[1, "first"]]);
  assert.deepEqual(errors, []);

  renderCustom({ kind: "custom", data: "second", meta: { rendererUrl: fakeRendererUrl }, token: 2 });
  await new Promise(r => setTimeout(r, 20));
  assert.equal(errors.length, 1, "second-run error must not be dropped");
  assert.equal(errors[0][0], 2, "second-run error must carry token 2");
  assert.match(errors[0][1], /boom on second run/);
  Preact.render(null, mount);
}

// 4. P0-2 & P1-5: React custom presenter (createComponent(React)) renders with
// { value, signal, paused }, commits DOM before onReady, catches render throws in
// ErrorBoundary, does NOT abort signal after import, and aborts signal on unmount.
{
  const { doc } = createFakeDom();
  const mount = doc.createElement("div");
  const seenProps = [];
  const readyDom = [];
  const errors = [];
  const reactMod = {
    createComponent(R) {
      return function DemoView({ value, signal, paused }) {
        seenProps.push({ value, signal, paused });
        if (value === "crash") throw new Error("component exploded");
        return R.createElement("span", { className: "custom-react-view" }, `${value}:${paused}`);
      };
    },
  };
  const renderCustom = (payload, paused = false) => Preact.render(Preact.createElement(CustomResultView, {
    payload,
    paused,
    importModule: async () => reactMod,
    onReady: (token, value) => readyDom.push([token, value, mount.querySelector(".custom-react-view")?.textContent]),
    onError: (token, err) => errors.push([token, err.message]),
    onStoppableChange: () => {},
  }), mount);

  renderCustom({ kind: "custom", data: "ok", meta: { rendererUrl: "fake://react" }, token: 1 }, false);
  await flush(6);
  assert.deepEqual(readyDom, [[1, "ok", "ok:false"]], "DOM must be committed before onReady");
  const sig1 = seenProps[0].signal;
  assert.equal(sig1.aborted, false);

  // Toggling paused passes updated paused prop without aborting signal.
  renderCustom({ kind: "custom", data: "ok", meta: { rendererUrl: "fake://react" }, token: 1 }, true);
  await flush(4);
  assert.equal(seenProps.at(-1).paused, true);
  assert.equal(sig1.aborted, false);

  // Replacement aborts old signal; render throw hits ErrorBoundary and never fires onReady.
  renderCustom({ kind: "custom", data: "crash", meta: { rendererUrl: "fake://react" }, token: 2 }, false);
  await flush(6);
  assert.equal(sig1.aborted, true, "replacement must abort prior React presenter signal");
  assert.equal(readyDom.length, 1, "crashing React presenter must not emit onReady");
  assert.equal(errors.length, 1);
  assert.equal(errors[0][0], 2);
  assert.match(errors[0][1], /component exploded/);

  // Unmount aborts current signal.
  const sig2 = seenProps.at(-1).signal;
  Preact.render(null, mount);
  assert.equal(sig2.aborted, true);
}

// 5. P1-6: CustomResultView visibility changes during import (visible -> hidden
// stashes instead of showing; hidden -> visible shows immediately on settle).
{
  const { doc } = createFakeDom();
  const mount = doc.createElement("div");
  const calls = [];
  const stoppableUpdates = [];
  const pausedStashes = [];
  const readies = [];
  const impUrl = `data:text/javascript,${encodeURIComponent(`
    export function mount(slot) {
      return {
        show(v) { globalThis.__visCalls.push(["show", v]); slot.textContent = String(v); },
        clear() { globalThis.__visCalls.push(["clear"]); slot.textContent = ""; },
        pause() { globalThis.__visCalls.push(["pause"]); },
        resume() { globalThis.__visCalls.push(["resume"]); },
      };
    }
  `)}`;
  globalThis.__visCalls = calls;

  const gate = deferred();
  const renderCustom = (payload, paused) => Preact.render(Preact.createElement(CustomResultView, {
    payload,
    paused,
    importModule: () => gate.promise,
    onReady: (t, v) => readies.push([t, v]),
    onError: (t, e) => { throw e; },
    onStoppableChange: s => stoppableUpdates.push(s),
    onPausedStash: t => pausedStashes.push(t),
  }), mount);

  // Start import while visible, hide BEFORE import resolves -> must stash, not show.
  renderCustom({ kind: "custom", data: "held", meta: { rendererUrl: impUrl }, token: 1 }, false);
  renderCustom({ kind: "custom", data: "held", meta: { rendererUrl: impUrl }, token: 1 }, true);
  gate.resolve(await import(impUrl));
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(calls, [], "show() must not run when tab hid mid-import");
  assert.deepEqual(pausedStashes, [1]);

  // Now resume -> must present stashed result and update stoppable=true (since pause() exists).
  renderCustom({ kind: "custom", data: "held", meta: { rendererUrl: impUrl }, token: 1 }, false);
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(calls, [["show", "held"]]);
  assert.deepEqual(readies, [[1, "held"]]);
  assert.equal(stoppableUpdates.at(-1), true, "resume must update stoppable");

  Preact.render(null, mount);
  delete globalThis.__visCalls;
}

// 6. P2: SequenceView rejects invalid payload in layout effect without emitting onReady first.
{
  const { doc } = createFakeDom();
  const mount = doc.createElement("div");
  const events = [];
  Preact.render(Preact.createElement(SequenceView, {
    payload: { kind: "sequence", data: { steps: "not-an-array" }, token: 1 },
    title: "Seq",
    retained: false,
    onReady: t => events.push(["ready", t]),
    onError: (t, e) => events.push(["error", t, e.message]),
  }), mount);
  await flush(4);
  assert.equal(events.length, 1);
  assert.equal(events[0][0], "error");
  Preact.render(null, mount);
}

// 7. P2: CanvasView sets role="img" and zeros backing store on clear and unmount.
{
  const { doc } = createFakeDom();
  const mount = doc.createElement("div");
  const validCanvas = {
    width: 8, height: 6,
    pixels: { kind: "none" },
    commands: [{ kind: "clear", value: { r: 10, g: 20, b: 30, a: 255 } }],
    caption: "Mini",
  };
  let readyToken = 0;
  Preact.render(Preact.createElement(CanvasView, {
    payload: { kind: "canvas", data: validCanvas, token: 1 },
    onReady: t => { readyToken = t; },
    onError: (_, e) => { throw e; },
  }), mount);
  await new Promise(r => setTimeout(r, 20));
  assert.equal(readyToken, 1);
  const canvas = mount.querySelector("canvas");
  assert.equal(canvas.getAttribute("role"), "img");
  assert.equal(canvas.getAttribute("aria-label"), "Mini");
  assert.equal(canvas.width, 8);
  assert.equal(canvas.height, 6);

  Preact.render(Preact.createElement(CanvasView, {
    payload: null,
    onReady: () => {},
    onError: () => {},
  }), mount);
  await flush(4);
  assert.equal(canvas.width, 0);
  assert.equal(canvas.height, 0);
  Preact.render(null, mount);
}

// A skipped canvas frame leaves the visible surface, label and controls
// together. The next accepted paint reuses the same hidden buffer.
{
  const { doc } = createFakeDom();
  const mount = doc.createElement("div");
  const commits = [];
  async function render(token, accept) {
    const settled = deferred();
    const frame = { width: token + 8, height: 6, pixels: { kind: "none" },
      commands: [], caption: `Image ${token}` };
    Preact.render(Preact.createElement(AutomatonView, {
      content: "canvas", ready: true,
      stage: {
        token, run: 1, isInitial: token === 1, demand: "idle",
        data: { label: `Frame ${token}`, content: frame, error: { kind: "none" } },
        controls: [{ label: `Slider ${token}`, min: 0, max: 5, value: 2 }],
      },
      acceptStage: () => { settled.resolve(); return accept; },
      onCommit: id => commits.push(id),
      onError: (_, error) => settled.reject(error),
    }), mount);
    await settled.promise;
    await flush();
  }
  const check = (current, next, id) => {
    assert.equal(current.dataset.preview, "current");
    assert.equal(next.dataset.preview, "next");
    assert.equal(current.width, id + 8);
    assert.equal(current.getAttribute("aria-label"), `Image ${id}`);
    assert.equal(mount.querySelector("output").textContent, `Frame ${id}`);
    assert.equal(mount.querySelector("input").getAttribute("aria-label"), `Slider ${id}`);
  };
  await render(1, true);
  const [a, b] = mount.querySelectorAll("canvas");
  check(b, a, 1);
  await render(2, false);
  assert.equal(a.width, 10);
  check(b, a, 1);
  await render(3, true);
  check(a, b, 3);
  assert.deepEqual(commits, [1, 3]);
  Preact.render(null, mount);
  for (const canvas of [a, b]) assert.deepEqual([canvas.width, canvas.height], [0, 0]);
}

// Helper for full RunConsole tests with a controllable fake worker backend.
function makeConsoleHarness(description, { context = "site", Console = RunConsole } = {}) {
  const { doc, flushPaints } = createFakeDom();
  const hostEl = doc.createElement("div");
  hostEl.className = "lean-run";
  const mount = doc.createElement("div");
  hostEl.appendChild(mount);

  const workers = [];
  const createBackend = () => ({
    acquireCall: async () => ({ program: description.program, callable: description.callable }),
    createWorker() {
      const messages = [];
      let terminated = false;
      const w = {
        onmessage: null,
        onerror: null,
        messages,
        get terminated() { return terminated; },
        postMessage(msg) {
          messages.push(msg);
          if (msg.operation === "open") {
            queueMicrotask(() => w.emit({ requestId: msg.requestId, state: "opened" }));
          }
        },
        terminate() { terminated = true; },
        emit(data) { if (!terminated) w.onmessage?.({ data }); },
      };
      workers.push(w);
      return w;
    },
  });

  const resultEvents = [];
  hostEl.addEventListener("lean-run-result", e => {
    resultEvents.push({
      detail: e.detail,
      datasetState: hostEl.dataset.state,
      statusText: hostEl.querySelector(".lean-run-status")?.firstChild?.data ?? "",
      outputText: hostEl.querySelector(".lean-run-output")?.textContent ?? "",
    });
  });

  const controllerRef = { current: null };
  let backend = createBackend();
  const render = (overrides = {}) => {
    if ("backend" in overrides) backend = overrides.backend;
    Preact.render(Preact.createElement(Console, {
      description,
      backend,
      context,
      hostElement: hostEl,
      instanceId: "test-1",
      controllerRef,
      ...overrides,
    }), mount);
  };
  render();

  const submit = () => {
    const form = hostEl.querySelector("form");
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  };

  return { doc, flushPaints, hostEl, mount, workers, resultEvents, controllerRef, createBackend, render, submit };
}

// 8. P1-7 & P1-8: Terminal lean-run-result fires AFTER DOM/data-state commit, and
// rapid back-to-back submits before commit cannot attribute answer to wrong input.
{
  const desc = {
    program: "p", declaration: "Demo.echo", callable: "echo",
    form: { input: { kind: "string", multiline: false }, presentation: { kind: "text" } },
    initialInput: "A", collapsed: false,
  };
  const h = makeConsoleHarness(desc);
  // Host metadata must be available when render returns, before the next flush.
  assert.equal(h.hostEl.dataset.enhanced, "true");
  assert.equal(h.hostEl.dataset.instance, "test-1");
  assert.equal(h.hostEl.dataset.state, "idle");
  await flush(4);
  const input = h.hostEl.querySelector("input");
  input.value = "A";
  h.submit();
  // Rapid second submit before Preact commits loading state:
  input.value = "B";
  h.submit();
  await flush(6);
  const runMsgs = h.workers[0].messages.filter(m => m.operation === "invoke");
  assert.equal(runMsgs.length, 1, "back-to-back submit must not invoke twice");
  assert.equal(runMsgs[0].input, "A");

  h.workers[0].emit({ requestId: runMsgs[0].requestId, state: "success", result: "out:A" });
  await flush(6);
  const okEvent = h.resultEvents.find(e => e.detail.state === "success");
  assert.ok(okEvent, "success lean-run-result must fire");
  assert.equal(okEvent.datasetState, "success", "data-state must already be committed");
  assert.equal(okEvent.outputText, "out:A", "output DOM must already be committed");

  input.value = "edited";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  assert.ok(h.hostEl.hasAttribute("data-stale"));
  h.render({ disabledReason: "Waiting", backend: null });
  assert.equal(h.hostEl.dataset.state, "disabled");
  assert.equal(h.hostEl.hasAttribute("data-stale"), false);
  h.submit();
  await flush(6);
  assert.equal(h.workers.length, 1);
  assert.equal(h.workers[0].terminated, true);
  assert.equal(h.resultEvents.at(-1), okEvent);
  Preact.render(null, h.mount);
}

// Cast may change the result type and backend in the same render.
for (const kind of ["html", "sequence"]) {
  const desc = {
    program: "p", declaration: "Demo.card", callable: "card",
    form: { input: { kind: "string", multiline: false }, presentation: { kind: "html" } },
    initialInput: "Ada", collapsed: false,
  };
  const h = makeConsoleHarness(desc, { context: "infoview" });
  await flush(4);
  const input = h.hostEl.querySelector("input");
  input.value = "CustomDraft";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  h.submit();
  await flush(6);
  const runMsg = h.workers[0].messages.find(m => m.operation === "invoke");
  h.workers[0].emit({ requestId: runMsg.requestId, state: "success", result: { srcdoc: "<p>Hi</p>" } });
  await flush(6);
  const frame = h.hostEl.querySelector("iframe");
  assert.equal(frame.getAttribute("srcdoc"), "<p>Hi</p>");
  frame.dispatchEvent(new Event("load"));
  h.flushPaints();
  h.flushPaints();
  await flush(6);
  assert.equal(h.hostEl.dataset.state, "success");

  const next = kind === "html" ? desc : { ...desc, form: { ...desc.form, presentation: { kind } } };
  h.render({ backend: h.createBackend(), description: next });
  assert.equal(h.workers[0].terminated, true);
  assert.equal(h.hostEl.dataset.state, "idle");
  await flush(6);
  assert.equal(h.hostEl.dataset.state, "idle");
  if (kind === "html") assert.equal(frame.getAttribute("srcdoc"), null);
  else assert.equal(h.hostEl.querySelector("iframe"), null);
  assert.equal(h.resultEvents.at(-1).detail.state, "success");
  assert.equal(h.hostEl.querySelector("input").value, "CustomDraft", "draft must survive backend rebind");
  Preact.render(null, h.mount);
}

// A replacement clears the custom result without waking a suspended presenter.
{
  const h = makeConsoleHarness({
    program: "p", declaration: "Demo.chart", callable: "chart", initialInput: "A",
    form: { input: { kind: "string", multiline: false },
      presentation: { kind: "custom", resultType: "Demo.Chart" } },
  });
  const pauses = [];
  const backend = h.createBackend();
  backend.acquireCall = async () => ({ programRequest: {}, rendererUrl: "fake://chart" });
  h.render({ backend, importCustomModule: async () => ({
    createComponent: () => ({ paused }) => { pauses.push(paused); return null; },
  }) });
  await flush();
  h.submit();
  await flush(6);
  const worker = h.workers.at(-1);
  worker.emit({ requestId: worker.messages.at(-1).requestId, state: "success", result: "chart" });
  await flush(12);
  assert.equal(h.hostEl.dataset.state, "success");
  h.controllerRef.current.pause();
  await flush();
  assert.equal(pauses.at(-1), true);
  pauses.length = 0;
  h.render({ backend: h.createBackend() });
  await flush();
  assert.equal(h.hostEl.dataset.state, "idle");
  assert.ok(!pauses.includes(false), "rebind must not resume the retired presenter");
  Preact.render(null, h.mount);
}

async function startAutomaton(Console = RunConsole) {
  const desc = {
    program: "p", declaration: "Demo.life", callable: "life",
    form: { input: { kind: "string", multiline: true }, presentation: { kind: "automaton" } },
    initialInput: "##", collapsed: false,
  };
  const h = makeConsoleHarness(desc, { context: "infoview", Console });
  await flush(4);

  // Initial Run -> commit gen 0.
  h.submit();
  await flush(6);
  const run1 = h.workers[0].messages.find(m => m.operation === "invoke");
  h.workers[0].emit({
    requestId: run1.requestId, state: "success",
    result: { label: "Gen 0", content: "<p>0</p>", error: { kind: "none" } },
  });
  await flush(6);
  const nextIframe = () => h.hostEl.querySelectorAll("iframe").find(f => f.getAttribute("data-preview") === "next");
  nextIframe().dispatchEvent(new Event("load"));
  h.flushPaints();
  h.flushPaints();
  await flush(6);
  assert.equal(h.hostEl.dataset.state, "success");

  return { h, nextIframe };
}

// A live toolbar can fail after its frame has finished painting.
{
  let broken = false;
  const { RunConsole: Console } = createRunUi({
    ...Preact,
    createElement(type, props, ...children) {
      if (broken && props?.className === "lean-run-view-toolbar") throw new Error("broken toolbar");
      return Preact.createElement(type, props, ...children);
    },
  });
  const { h } = await startAutomaton(Console);
  broken = true;
  h.render();
  await flush(6);
  assert.equal(h.hostEl.dataset.state, "failed");
  assert.equal(h.workers[0].terminated, true);
  assert.deepEqual(h.resultEvents.slice(-2).map(e => e.detail.state), ["success", "failed"]);
  assert.match(h.resultEvents.at(-1).outputText, /broken toolbar/);
  Preact.render(null, h.mount);
}

// The placement controller must be available during result delivery.
{
  const { h, nextIframe } = await startAutomaton();
  h.hostEl.querySelector(".lean-run-play").dispatchEvent(new Event("click", { bubbles: true }));
  await flush(4);
  h.hostEl.addEventListener("lean-run-result", event => {
    if (event.detail.state === "success") h.controllerRef.current?.stop();
  });
  h.submit();
  await flush(6);
  const worker = h.workers.at(-1);
  worker.emit({
    requestId: worker.messages.at(-1).requestId, state: "success",
    result: { label: "Restart", content: "<p>Restart</p>", error: { kind: "none" } },
  });
  await flush(6);
  nextIframe().dispatchEvent(new Event("load"));
  h.flushPaints();
  h.flushPaints();
  await flush(8);
  assert.equal(h.hostEl.dataset.state, "stopped");
  assert.equal(worker.terminated, true);
  assert.deepEqual(worker.messages.map(m => m.operation), ["open", "invoke"]);
  Preact.render(null, h.mount);
}

// 10. P0-3, P1-4, & P1-10: Automaton Restart cancels retired advance iframe, preserves
// backpressure across Restart, and visibilitychange pauses playback in Cast context.
{
  const { h, nextIframe } = await startAutomaton();

  // The host can suspend a visible placement independently of tab visibility.
  for (const paused of [true, false]) {
    if (paused) h.controllerRef.current.pause();
    else h.controllerRef.current.resume();
    await flush(4);
    assert.equal(h.hostEl.querySelector(".lean-run-step").disabled, paused);
    assert.equal(h.hostEl.querySelector(".lean-run-play").disabled, paused);
  }

  // Click Step -> worker returns Gen 1, hold the iframe load (do NOT dispatch load yet!).
  h.hostEl.querySelector(".lean-run-step").dispatchEvent(new Event("click", { bubbles: true }));
  await flush(6);
  const adv1 = h.workers[0].messages.find(m => m.operation === "advance");
  assert.ok(adv1);
  const heldFrame = nextIframe();
  h.workers[0].emit({
    requestId: adv1.requestId, state: "success",
    result: { label: "Gen 1", content: "<p>1</p>", error: { kind: "none" } },
  });
  await flush(6);
  assert.equal(heldFrame.getAttribute("srcdoc"), "<p>1</p>");

  // P0-3: Restart while Gen 1 iframe is STILL loading, then release the old iframe load.
  // Replacement run is acquiring/running worker #2; old iframe MUST NOT flip data-state to success!
  h.submit();
  await flush(6);
  assert.equal(h.workers.length, 2);
  const stateBeforeOldLoad = h.hostEl.dataset.state;
  assert.notEqual(stateBeforeOldLoad, "success");
  heldFrame.dispatchEvent(new Event("load"));
  h.flushPaints();
  h.flushPaints();
  await flush(6);
  assert.equal(h.hostEl.dataset.state, stateBeforeOldLoad, "retired advance frame must not publish success for replacement run");

  // Complete replacement run (worker #2), start Play, then Restart while playing to test P1-4 backpressure.
  const run2 = h.workers[1].messages.find(m => m.operation === "invoke");
  h.workers[1].emit({
    requestId: run2.requestId, state: "success",
    result: { label: "Restart Gen 0", content: "<p>R0</p>", error: { kind: "none" } },
  });
  await flush(6);
  nextIframe().dispatchEvent(new Event("load"));
  h.flushPaints();
  h.flushPaints();
  await flush(6);
  assert.equal(h.hostEl.dataset.state, "success");

  // Start Play -> worker #2 gets 1st advance, hold it, then Restart while playing.
  h.hostEl.querySelector(".lean-run-play").dispatchEvent(new Event("click", { bubbles: true }));
  await flush(6);
  assert.equal(h.hostEl.querySelector(".lean-run-play").textContent, "Pause");

  // P1-10: visibilitychange in Cast context pauses playing automaton!
  h.doc.hidden = true;
  h.doc.dispatchEvent(new Event("visibilitychange"));
  await flush(4);
  assert.equal(h.hostEl.querySelector(".lean-run-play").textContent, "Play", "visibilitychange must pause Cast automaton");
  h.doc.hidden = false;
  h.doc.dispatchEvent(new Event("visibilitychange"));
  await flush(4);

  // Resume Play, then Restart while playing and verify backpressure on worker #3 (P1-4).
  h.hostEl.querySelector(".lean-run-play").dispatchEvent(new Event("click", { bubbles: true }));
  await flush(4);
  h.submit(); // Restart while playing -> spawns worker #3
  await flush(6);
  assert.equal(h.workers.length, 3);
  const observed = [];
  h.hostEl.addEventListener("lean-run-result", e => {
    if (e.detail.state === "success") {
      observed.push([e.detail.result.label, h.hostEl.dataset.state,
        h.workers[2].messages.some(m => m.operation === "advance")]);
    }
  });
  const run3 = h.workers[2].messages.find(m => m.operation === "invoke");
  h.workers[2].emit({
    requestId: run3.requestId, state: "success",
    result: { label: "R3 Gen 0", content: "<p>R3-0</p>", error: { kind: "none" } },
  });
  await flush(6);
  nextIframe().dispatchEvent(new Event("load"));
  h.flushPaints();
  h.flushPaints();
  await flush(8);
  assert.deepEqual(observed, [["R3 Gen 0", "success", false]]);
  // Playing resumed -> exactly ONE advance requested on worker #3.
  const w3Advs1 = h.workers[2].messages.filter(m => m.operation === "advance");
  assert.equal(w3Advs1.length, 1);
  // Reply to advance #1 and HOLD its iframe load -> Playback must NOT request advance #2!
  h.workers[2].emit({
    requestId: w3Advs1[0].requestId, state: "success",
    result: { label: "R3 Gen 1", content: "<p>R3-1</p>", error: { kind: "none" } },
  });
  await new Promise(r => setTimeout(r, 80));
  assert.equal(
    h.workers[2].messages.filter(m => m.operation === "advance").length,
    1,
    "backpressure must hold advance #2 until advance #1 frame commits",
  );
  const pending = nextIframe();
  h.controllerRef.current.stop();
  pending.dispatchEvent(new Event("load"));
  h.flushPaints();
  h.flushPaints();
  await flush(6);
  assert.equal(h.hostEl.dataset.state, "stopped");
  assert.equal(h.resultEvents.at(-1).detail.state, "stopped");
  Preact.render(null, h.mount);
}

// 11. Sequence results settle after the first frame loads and paints.
// Stop and subsequent navigation must not emit stale or duplicate results.
{
  const desc = {
    program: "p", declaration: "Demo.seq", callable: "seq",
    form: { input: { kind: "string", multiline: false }, presentation: { kind: "sequence" } },
    initialInput: "1", collapsed: false,
  };
  const h = makeConsoleHarness(desc);
  await flush(4);
  h.submit();
  await flush(6);
  const run1 = h.workers[0].messages.find(m => m.operation === "invoke");
  const seqResult = {
    initial: { label: "a", content: "<p>First</p>", error: { kind: "none" } },
    steps: [
      { label: "b", content: "<p>First</p>", error: { kind: "some", value: "halt" } },
      { label: "c", content: "<p>Last</p>", error: { kind: "none" } },
    ],
  };
  h.workers[0].emit({ requestId: run1.requestId, state: "success", result: seqResult });
  await flush(8);
  assert.equal(h.hostEl.dataset.state, "loading view");
  assert.equal(h.hostEl.querySelector(".lean-run-sequence").inert, true);
  assert.equal(h.resultEvents.filter(e => e.detail.state === "success").length, 0);
  h.hostEl.querySelector("iframe").dispatchEvent(new Event("load"));
  await flush(4);
  assert.equal(h.resultEvents.filter(e => e.detail.state === "success").length, 0, "load alone must not signal success");
  h.flushPaints();
  await flush(8);
  assert.equal(h.hostEl.querySelector(".lean-run-sequence").inert, false);
  const successes = h.resultEvents.filter(e => e.detail.state === "success");
  assert.equal(successes.length, 1, "must emit exactly one sequence success event");
  assert.equal(successes[0].datasetState, "success", "data-state must be success at dispatch");
  assert.equal(successes[0].statusText, "Trace ready", "status text must be committed at dispatch");

  // Identical content never fires a second load. The error should pause
  // immediately even though there is another recorded frame after it.
  const play = h.hostEl.querySelector(".lean-run-play");
  play.dispatchEvent(new Event("click", { bubbles: true }));
  await flush(8);
  assert.equal(h.hostEl.querySelector(".lean-run-sequence-error").textContent, "halt");
  assert.equal(play.textContent, "Play");
  // Navigate back during a pending load. Its late completion must not start
  // another tick or emit a new lean-run-result event.
  play.dispatchEvent(new Event("click", { bubbles: true }));
  await flush(8);
  assert.equal(play.textContent, "Pause");
  h.hostEl.querySelector(".lean-run-sequence-prev").dispatchEvent(new Event("click", { bubbles: true }));
  await flush(8);
  h.hostEl.querySelector("iframe").dispatchEvent(new Event("load"));
  h.flushPaints();
  await flush(8);
  assert.equal(play.textContent, "Play");
  assert.equal(h.hostEl.querySelector(".lean-run-sequence-position").textContent, "Step 2 of 3: b");
  assert.equal(h.resultEvents.filter(e => e.detail.state === "success").length, 1);

  // Stop superseding a fresh sequence result before commit must drop stale success.
  h.resultEvents.length = 0;
  h.submit();
  await flush(6);
  const run2 = h.workers[0].messages.filter(m => m.operation === "invoke")[1];
  h.workers[0].emit({ requestId: run2.requestId, state: "success", result: seqResult });
  await flush(8);
  const lateFrame = h.hostEl.querySelector("iframe");
  assert.equal(h.hostEl.dataset.state, "loading view");
  h.controllerRef.current.stop();
  await flush(8);
  lateFrame.dispatchEvent(new Event("load"));
  h.flushPaints();
  await flush(8);
  assert.equal(
    h.resultEvents.filter(e => e.detail.state === "success").length,
    0,
    "Stop must suppress superseded uncommitted sequence success",
  );
  const stopped = h.resultEvents.filter(e => e.detail.state === "stopped");
  assert.equal(stopped.length, 1);
  assert.equal(stopped[0].datasetState, "stopped");

  h.resultEvents.length = 0;
  h.submit();
  await flush(6);
  const worker = h.workers.at(-1);
  const run3 = worker.messages.findLast(m => m.operation === "invoke");
  const diagnostic = { ...seqResult.initial, error: { kind: "some", value: "Expected a number" } };
  worker.emit({ requestId: run3.requestId, state: "success", result: { initial: diagnostic, steps: [] } });
  await flush(8);
  h.hostEl.querySelector("iframe").dispatchEvent(new Event("load"));
  h.flushPaints();
  await flush(8);
  assert.deepEqual(h.resultEvents.map(e => e.detail), [
    { state: "loading", result: null },
    { state: "invalid input", result: null },
  ]);
  assert.equal(h.hostEl.querySelector(".lean-run-sequence-error").textContent, "Expected a number");
  Preact.render(null, h.mount);
}

console.log("loaded/hidden paint races, abort cleanup, and all createRunUi(Preact) lifecycle invariants verified");
