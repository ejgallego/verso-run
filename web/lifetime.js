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

// VIR can rethrow any JS value. Even reading a property or coercing it to a
// string can throw again. Diagnostics must still settle the original request.
export function errorPhase(error) {
  try {
    const phase = error?.phase;
    return typeof phase === "string" ? phase : null;
  } catch { return null; }
}

export function formatError(error) {
  const parts = [];
  try {
    let current = error;
    do {
      parts.push(String(current?.message ?? current).slice(0, 1000));
      if (parts.length === 5) break;
      current = current?.cause;
    } while (current != null);
  } catch { parts.push("Unprintable error"); }
  return parts.join(": ");
}

// Ref-counted, abortable single-flight cache with optional deadline and eviction.
// Pending work is shared only while at least one caller still needs it; aborting
// one caller never cancels a peer's request, while aborting all callers cancels
// the underlying load. Rejected loads evict themselves so explicit retries start fresh.
export function singleFlight(load, { timeoutMs = 0, timeoutMessage = "Request timed out", dispose } = {}) {
  let current;
  return {
    get value() { return current?.value; },
    acquire(signal, input) {
      if (signal?.aborted) return Promise.reject(signal.reason);
      if (!current) {
        const controller = new AbortController();
        const entry = { controller, users: 0, settled: false };
        current = entry;
        const deadline = timeoutMs > 0
          ? setTimeout(() => {
              // An abort listener can synchronously retry.
              if (current === entry) current = undefined;
              controller.abort(new Error(timeoutMessage));
            }, timeoutMs)
          : null;
        let started;
        try { started = Promise.resolve(load(controller.signal, input)); }
        catch (error) { started = Promise.reject(error); }
        const owned = started.then(value => {
          // Transfer ownership in the same turn as settlement. A late
          // result of a cancelled load has no cache owner.
          if (controller.signal.aborted) {
            dispose?.(value);
            throw controller.signal.reason;
          }
          entry.value = value;
          entry.settled = true;
          return value;
        });
        // A loader may ignore abort. Stop waiting at the deadline, but keep
        // observing the original promise to dispose a late result.
        const acquired = deadline === null ? owned : waitForSignal(owned, controller.signal);
        entry.promise = acquired.catch(error => {
          // A late failure of abandoned work cannot evict a newer retry.
          if (current === entry) current = undefined;
          throw error;
        }).finally(() => {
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
      if (entry?.settled) dispose?.(entry.value);
      else entry?.controller.abort();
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
