import { validateInput, validateTarget, parseForm, hasSession } from "./contract.js";
import { Scope, formatError, waitForSignal } from "./lifetime.js";
import { prepareController } from "./live.js";
import { siteBackend } from "./backend.js";

// Opening a program can take a minute on a slow network, so it has no fixed
// deadline: it fails only when no step or downloaded byte arrives for this long.
export const STALL_MS = 30000;

// Each placement owns a host. Resource bytes can be shared; program state never is.
export class ExperimentHost {
  constructor(description, onState = () => {}, backend = siteBackend, onProgress = () => {}) {
    this.description = { ...description, form: parseForm(description.form) };
    this.onState = onState;
    this.onProgress = onProgress;
    this.backend = backend;
    this.worker = null;
    this.controller = null;
    this.rendererUrl = null;
    this.generation = 0;
    this.request = 0;
    this.pending = null;
    this.opening = null;
    this.progress = null;
    // A new session needs a fresh worker to release the previous callbacks.
    this.session = false;
    // Whether a call has used the open program; release() keeps such a worker.
    this.used = false;
    // A failed opening is not retried in the background; the next Run retries.
    this.failed = false;
    this.disposed = false;
  }
  // Open the program before Run, so a reader who reaches for Run waits less.
  // Failures stay silent here; a later Run opens again and reports them.
  prepare() {
    if (this.disposed || this.worker || this.opening || this.failed) return;
    this.open().catch(() => {});
  }
  // Drop a prepared program nobody ran, releasing its worker's memory.
  release() {
    if (!this.pending && !this.used && (this.worker || this.opening)) this.drop(new DOMException("Released", "AbortError"));
  }
  async invoke(input) {
    validateInput(this.description.form.input.kind, input);
    if (hasSession(this.description.form) && this.session && !this.pending) this.stop("idle");
    return this.requestOperation("invoke", input);
  }
  async dispatch(input) {
    if (this.description.form.presentation.kind !== "display" || !this.session) {
      throw new Error("No display session for this event");
    }
    validateTarget(input);
    return this.requestOperation("dispatch", input);
  }
  advance() {
    if (!hasSession(this.description.form) || !this.session) {
      return Promise.reject(new Error("No live session to advance"));
    }
    return this.requestOperation("advance");
  }
  // One opening per worker: fetch the plan, start the worker, and let it fetch,
  // verify and instantiate the program. Calls wait on the same promise.
  open() {
    if (this.opening) return this.opening.promise;
    if (this.worker) return Promise.resolve();
    const generation = this.generation;
    const scope = new Scope();
    let resolve, reject;
    const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
    promise.catch(() => {});
    const opening = this.opening = { requestId: ++this.request, scope, promise, resolve, reject };
    this.progress = null;
    let stall;
    const touch = () => {
      if (scope.closed) return;
      clearTimeout(stall);
      stall = setTimeout(() => this.drop(new Error(
        `Loading stopped: nothing arrived for ${STALL_MS / 1000} seconds. Choose Run to retry.`)), STALL_MS);
    };
    scope.add(() => clearTimeout(stall));
    touch();
    opening.touch = touch;
    const current = () => generation === this.generation && this.opening === opening && !scope.signal.aborted;
    void (async () => {
      try {
        const acquired = await this.backend.acquireCall(this.description, scope.signal);
        if (!current()) return;
        touch();
        // Overlap the shared UI program with the independent model worker.
        const openController = () => prepareController(acquired.openPlayback, scope.signal, touch);
        const fail = error => { if (current()) this.drop(error); };
        const ui = hasSession(this.description.form) && openController();
        if (ui) ui.catch(fail);
        this.rendererUrl = acquired.rendererUrl ?? null;
        const worker = this.backend.createWorker();
        this.worker = worker;
        this.used = false;
        const receive = data => {
          if (worker === this.worker && generation === this.generation) this.receive(worker, data);
        };
        worker.onmessage = ({ data }) => {
          if (ui && data.state === "opened") {
            touch();
            ui.then(async program => {
              if (!current()) return;
              // Another placement may have lost the program while this worker opened.
              if (program.status !== "active") program = await openController();
              if (!current()) return;
              this.controller = program;
              receive(data);
            }).catch(fail);
          } else receive(data);
        };
        worker.onerror = event => {
          if (worker !== this.worker || generation !== this.generation) return;
          event.preventDefault();
          this.drop(new Error(event.message || "Lean Run worker failed"));
        };
        worker.postMessage({ operation: "open", requestId: opening.requestId,
          description: this.description, programRequest: acquired.programRequest });
      } catch (error) {
        if (current()) this.drop(error);
      }
    })();
    return promise;
  }
  receive(worker, data) {
    const opening = this.opening;
    if (opening && data.requestId === opening.requestId) {
      if (data.state === "progress") {
        opening.touch();
        this.progress = { phase: data.phase, loaded: data.loaded ?? 0, total: data.total ?? null };
        if (this.pending) this.onProgress(this.progress);
      } else if (data.state === "opened") {
        this.opening = null;
        this.progress = null;
        opening.scope.close();
        opening.resolve();
      } else {
        this.backend.onFailure?.({ error: data.error, phase: data.phase ?? null });
        this.drop(new Error(data.error));
      }
      return;
    }
    if (data.requestId !== this.pending?.requestId) return;
    if (data.state === "running") { this.onState(this.pending.operation !== "invoke" ? "advancing" : "running"); return; }
    const pending = this.pending;
    this.pending = null;
    pending.scope.close();
    if (data.state === "success") {
      this.onState("success", data.result, this.rendererUrl ? { rendererUrl: this.rendererUrl } : null);
      pending.resolve(data.result);
    } else {
      this.discard();
      worker.terminate();
      this.backend.onFailure?.({ error: data.error, phase: data.phase ?? null });
      this.onState("failed", data.error);
      pending.reject(new Error(data.error));
    }
  }
  async requestOperation(operation, input) {
    if (this.disposed) throw new Error("Experiment is disposed");
    if (this.pending) throw new Error("Experiment is already running");
    const generation = this.generation;
    const requestId = ++this.request;
    let resolve, reject;
    const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
    const scope = new Scope();
    this.pending = { requestId, operation, resolve, reject, scope };
    this.failed = false;
    this.onState(operation !== "invoke" ? "advancing" : "loading");
    void (async () => {
      try {
        if (generation !== this.generation || this.pending?.requestId !== requestId || scope.signal.aborted) return;
        // A prepared worker may outlive a failed shared controller.
        if (operation === "invoke" && this.controller && this.controller.status !== "active") {
          this.worker.terminate();
          this.discard();
        }
        if (!this.worker || this.opening) {
          const opened = this.open();
          // A Run that joins an opening in progress shows how far it has come.
          if (this.progress) this.onProgress(this.progress);
          await waitForSignal(opened, scope.signal);
          if (generation !== this.generation || this.pending?.requestId !== requestId || scope.signal.aborted) return;
        }
        if (operation === "invoke" && hasSession(this.description.form)) {
          if (this.controller?.status !== "active") throw Error("Live playback stopped. Choose Run to retry.");
          this.session = true;
        }
        this.used = true;
        this.worker.postMessage({ operation, requestId, description: this.description, input });
      } catch (error) {
        if (generation === this.generation && this.pending?.requestId === requestId) this.fail(error);
      }
    })();
    // Return independently of setup: Stop must settle even before a response arrives.
    return promise;
  }
  discard() {
    this.controller = null;
    this.worker = null;
    this.rendererUrl = null;
    this.session = false;
    this.used = false;
    this.progress = null;
  }
  // End the opening and its worker. A waiting call fails with the reason;
  // an opening nobody waits for ends silently.
  drop(error) {
    if (error?.name !== "AbortError") this.failed = true;
    const opening = this.opening;
    this.opening = null;
    opening?.scope.close(error);
    opening?.reject(error);
    this.worker?.terminate();
    this.discard();
    if (this.pending) this.fail(error);
  }
  fail(error) {
    const pending = this.pending;
    this.pending = null;
    pending?.scope.close();
    const opening = this.opening;
    this.opening = null;
    opening?.scope.close(error);
    opening?.reject(error);
    this.worker?.terminate();
    this.discard();
    this.onState("failed", formatError(error));
    pending?.reject(error);
  }
  stop(state = "stopped") {
    ++this.generation;
    const pending = this.pending;
    this.pending = null;
    pending?.scope.close();
    const opening = this.opening;
    this.opening = null;
    const reason = new DOMException("Execution stopped", "AbortError");
    opening?.scope.close(reason);
    opening?.reject(reason);
    this.worker?.terminate();
    this.discard();
    this.onState(state);
    pending?.reject(reason);
  }
  // Retire live callbacks on reset. An idle program without a session can be reused.
  reset() {
    if (this.pending || this.session) this.stop("idle");
    else this.onState("idle");
  }
  dispose() { this.disposed = true; this.stop("stopped"); }
}
