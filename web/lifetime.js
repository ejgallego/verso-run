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

// Ref-counted, abortable single-flight cache with optional deadline and eviction.
// Pending work is shared only while at least one caller still needs it; aborting
// one caller never cancels a peer's request, while aborting all callers cancels
// the underlying load. Rejected loads evict themselves so explicit retries start fresh.
export function singleFlight(load, { timeoutMs = 0, timeoutMessage = "Request timed out" } = {}) {
  let current;
  return {
    acquire(signal) {
      if (signal?.aborted) return Promise.reject(signal.reason);
      if (!current) {
        const controller = new AbortController();
        const entry = { controller, users: 0, settled: false };
        current = entry;
        const deadline = timeoutMs > 0
          ? setTimeout(() => controller.abort(new Error(timeoutMessage)), timeoutMs)
          : null;
        let started;
        try { started = Promise.resolve(load(controller.signal)); }
        catch (error) { started = Promise.reject(error); }
        entry.promise = started.catch(error => {
          // A late failure of abandoned work cannot evict a newer retry.
          if (current === entry) current = undefined;
          throw error;
        }).finally(() => {
          entry.settled = true;
          if (deadline !== null) clearTimeout(deadline);
        });
      }
      const entry = current;
      ++entry.users;
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        signal?.removeEventListener("abort", release);
        if (--entry.users === 0 && !entry.settled) {
          if (current === entry) current = undefined;
          entry.controller.abort();
        }
      };
      signal?.addEventListener("abort", release, { once: true });
      const wait = signal ? waitForSignal(entry.promise, signal) : entry.promise;
      return wait.finally(release);
    },
    evict() {
      const entry = current;
      current = undefined;
      if (entry && !entry.settled) entry.controller.abort();
    },
  };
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
