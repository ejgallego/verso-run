import { Scope, waitForSignal, formatError } from "./lifetime.js";

const OPTIONAL_HOOKS = ["pause", "resume", "dispose"];

// A renderer owns only the persistent result slot. The synchronous placement
// owner retains controls, workers, state transitions and every async lifetime.
// Explicit 4-state RAII lifecycle: empty | pending | active | disposed.
export class ResultView {
  constructor(slot, signal, onError) {
    this.slot = slot;
    this.signal = signal;
    this.onError = onError;
    this.state = "empty";
    this.paused = false;
    this.pending = null;
    this.renderer = null;
    this.mountScope = null;
    this.resultScope = null;
    this.generation = 0;
    this._dirty = false;
  }
  get hasValue() { return this.state === "pending" || this.state === "active"; }
  get shown() { return this.state === "active"; }
  get value() { return this.pending?.value; }
  // Static { show, clear } presenters disable Stop once shown; pausable media
  // presenters (with pause) keep Stop enabled to halt playback and clear.
  get stoppable() {
    return this.hasValue && (this.state === "pending" || typeof this.renderer?.pause === "function");
  }
  _closeResultScope(reason) {
    ++this.generation;
    const scope = this.resultScope;
    this.resultScope = null;
    scope?.close(reason);
  }
  _invoke(method) {
    try {
      if (typeof this.renderer?.[method] === "function") this.renderer[method]();
    } catch (error) { console.error(`Result presenter ${method} failed`, error); }
  }
  stash(value, meta = {}) {
    if (this.state === "disposed") return;
    this._closeResultScope(new DOMException("Result retired", "AbortError"));
    this.pending = { value, moduleUrl: meta?.rendererUrl ?? null };
    this.state = "pending";
  }
  clear() {
    if (this.state === "disposed") return;
    const shouldClear = this.state === "active" || this._dirty;
    this.pending = null;
    this.state = "empty";
    this._dirty = false;
    this._closeResultScope(new DOMException("Result cleared", "AbortError"));
    if (shouldClear) this._invoke("clear");
    this.slot.hidden = true;
  }
  pause() {
    this.paused = true;
    if (this.state === "pending") {
      this._closeResultScope(new DOMException("Result paused", "AbortError"));
      this.slot.hidden = true;
    }
    this._invoke("pause");
  }
  resume() {
    this.paused = false;
    if (this.state === "pending" && this.pending) return this._present();
    if (this.state === "active") this._invoke("resume");
    return Promise.resolve(false);
  }
  dispose() {
    if (this.state === "disposed") return;
    this.state = "disposed";
    this.pending = null;
    this._dirty = false;
    this.slot.hidden = true;
    this._closeResultScope(new DOMException("Presenter disposed", "AbortError"));
    const mount = this.mountScope;
    this.mountScope = null;
    this.renderer = null;
    mount?.close(new DOMException("Presenter disposed", "AbortError"));
    this.slot.replaceChildren();
  }
  show(value, meta = {}) {
    if (this.state === "disposed") return Promise.resolve(false);
    // Worker completion survives a hidden tab, including before the first
    // module has loaded. Visibility can present it with a fresh signal.
    this.stash(value, meta);
    if (this.paused) return Promise.resolve(false);
    return this._present();
  }
  async _present() {
    if (this.state !== "pending" || !this.pending || this.paused) return false;
    const { value, moduleUrl } = this.pending;
    const generation = ++this.generation;
    const scope = this.resultScope = new Scope(this.signal);
    const deadline = setTimeout(
      () => scope.close(new Error("Result presentation timed out. Try Run again.")), 15000);
    scope.add(() => clearTimeout(deadline));
    try {
      if (!this.renderer) {
        if (!moduleUrl) throw new Error("Missing result presenter renderer module URL");
        const { mount } = await waitForSignal(import(moduleUrl), scope.signal);
        if (generation !== this.generation || scope.signal.aborted) throw scope.signal.reason;
        if (typeof mount !== "function") throw new Error("Result presenter must export mount(slot, { signal })");
        const mountScope = new Scope(this.signal);
        let renderer;
        try { renderer = mount(this.slot, { signal: mountScope.signal }); }
        catch (error) { mountScope.close(); this.slot.replaceChildren(); throw error; }
        const missingRequired = !renderer || typeof renderer.show !== "function" || typeof renderer.clear !== "function";
        const invalidOptional = !missingRequired && OPTIONAL_HOOKS.some(
          key => renderer[key] != null && typeof renderer[key] !== "function");
        if (missingRequired || invalidOptional) {
          mountScope.close();
          try { if (typeof renderer?.dispose === "function") renderer.dispose(); } catch {}
          this.slot.replaceChildren();
          throw new Error(missingRequired
            ? "Result presenter mount must return show and clear hooks"
            : "Result presenter optional hooks pause, resume and dispose must be functions when provided");
        }
        mountScope.add(() => this.slot.replaceChildren());
        mountScope.add(() => {
          if (typeof renderer.dispose === "function") renderer.dispose();
        });
        if (generation !== this.generation || this.state === "disposed" || this.signal.aborted) {
          mountScope.close(new DOMException("Presenter disposed", "AbortError"));
          return false;
        }
        this.renderer = renderer;
        this.mountScope = mountScope;
      }
      this.slot.hidden = false;
      this._dirty = true;
      await waitForSignal(Promise.resolve(this.renderer.show(value, { signal: scope.signal })), scope.signal);
      if (generation !== this.generation || this.state === "disposed" || this.signal.aborted) return false;
      clearTimeout(deadline);
      this.state = "active";
      return true;
    } catch (error) {
      if (generation !== this.generation || this.state === "disposed" || this.signal.aborted) return false;
      const failure = scope.signal.aborted ? scope.signal.reason : error;
      this.clear();
      this.onError(new Error(formatError(failure)));
      return false;
    } finally {
      clearTimeout(deadline);
    }
  }
}
