// Stop settles our wait; dynamic import itself can still evaluate. Promise.race
// observes late rejection even after the placement has retired.
export function waitForSignal(promise, signal) {
  let abort;
  const cancelled = new Promise((_, reject) => {
    abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
  });
  return Promise.race([promise, cancelled]).finally(() => signal.removeEventListener("abort", abort));
}

// Safely format thrown Errors, cause chains, and non-Error values without crashing.
export function formatError(error) {
  const parts = [];
  for (let current = error, i = 0; i < 5; current = current?.cause, ++i) {
    if (i > 0 && current == null) break;
    const text = current != null && typeof current === "object" && current.message != null
      ? String(current.message)
      : String(current);
    parts.push(text.slice(0, 1000));
    if (current == null || typeof current !== "object") break;
  }
  return parts.join(": ");
}

// RAII ownership scope: aborts its signal first, then runs cleanups in LIFO order at most once.
export class Scope {
  constructor(parentSignal = null) {
    this.controller = new AbortController();
    this.cleanups = [];
    this.closed = false;
    this._parentSignal = parentSignal;
    this._onParentAbort = null;
    if (parentSignal) {
      this._onParentAbort = () => this.close(parentSignal.reason);
      if (parentSignal.aborted) this.close(parentSignal.reason);
      else parentSignal.addEventListener("abort", this._onParentAbort, { once: true });
    }
  }
  get signal() { return this.controller.signal; }
  add(cleanup) {
    if (this.closed) {
      try { cleanup(); } catch (error) { console.error("Scope cleanup failed", error); }
      return;
    }
    this.cleanups.push(cleanup);
  }
  close(reason = new DOMException("Scope closed", "AbortError")) {
    if (this.closed) return;
    this.closed = true;
    if (this._parentSignal && this._onParentAbort) {
      this._parentSignal.removeEventListener("abort", this._onParentAbort);
    }
    this._parentSignal = null;
    this._onParentAbort = null;
    this.controller.abort(reason);
    for (let i = this.cleanups.length - 1; i >= 0; --i) {
      try { this.cleanups[i](); } catch (error) { console.error("Scope cleanup failed", error); }
    }
    this.cleanups.length = 0;
  }
}
