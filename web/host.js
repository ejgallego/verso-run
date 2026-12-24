import { validateInput, validateTarget, parseForm, hasSession } from "./contract.js";
import { Scope, formatError } from "./lifetime.js";
import { prepareController } from "./live.js";
import { siteBackend } from "./backend.js";

// Opening a program can take a minute on a slow network, so it has no fixed
// deadline: it fails only when no step or downloaded byte arrives for this long.
export const STALL_MS = 30000;

// Both opening and invocation settle from worker callbacks or synchronous Stop.
function request(requestId) {
  let resolve, reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { requestId, promise, resolve, reject };
}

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
    this.request = 0;
    this.pending = null;
    this.opening = null;
    // Whether a call has used the open program; release() keeps such a worker.
    this.used = false;
    // A failed opening is not retried in the background; the next Run retries.
    this.failed = false;
    this.disposed = false;
  }
  // The session outlives each request, including the wait for a frame to paint.
  get session() { return this.used && hasSession(this.description.form); }

  // Open the program before Run, so a reader who reaches for Run waits less.
  // Failures stay silent here; a later Run opens again and reports them.
  prepare() {
    if (this.disposed || this.worker || this.opening || this.failed) return;
    this.open().catch(() => {});
  }
  // Drop a prepared program nobody ran, releasing its worker's memory.
  release() {
    if (!this.pending && !this.used && (this.worker || this.opening))
      this.retire(new DOMException("Released", "AbortError"));
  }
  async invoke(input) {
    validateInput(this.description.form.input.kind, input);
    if (this.session && !this.pending) this.stop("idle");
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
    if (!this.session) {
      return Promise.reject(new Error("No live session to advance"));
    }
    return this.requestOperation("advance");
  }
  // One opening per worker: fetch the plan, start the worker, and let it fetch,
  // verify and instantiate the program. Calls wait on the same promise.
  open() {
    if (this.opening) return this.opening.promise;
    if (this.worker) return Promise.resolve();
    const scope = new Scope();
    const opening = this.opening = { ...request(++this.request), scope };
    let stall;
    const touch = () => {
      if (scope.closed) return;
      clearTimeout(stall);
      stall = setTimeout(() => this.fail(new Error(
        `Loading stopped: nothing arrived for ${STALL_MS / 1000} seconds. Choose Run to retry.`)), STALL_MS);
    };
    scope.add(() => clearTimeout(stall));
    touch();
    opening.touch = touch;
    const current = () => this.opening === opening;
    void (async () => {
      try {
        const { openPlayback, programRequest, rendererUrl, onFailure } =
          await this.backend.acquireCall(this.description, scope.signal);
        if (!current()) return;
        touch();
        // Overlap the shared UI program with the independent model worker.
        const openController = () => prepareController(openPlayback, scope.signal, touch);
        const fail = error => { if (current()) this.fail(error); };
        const ui = hasSession(this.description.form) && openController();
        if (ui) ui.catch(fail);
        this.rendererUrl = rendererUrl ?? null;
        const worker = this.backend.createWorker();
        this.worker = worker;
        worker.onmessage = ({ data }) => {
          if (worker !== this.worker) return;
          if (ui && data.state === "opened") {
            touch();
            ui.then(async program => {
              if (!current()) return;
              // Another placement may have lost the program while this worker opened.
              if (program.status !== "active") program = await openController();
              if (!current()) return;
              this.controller = program;
              this.receive(data, onFailure);
            }).catch(fail);
          } else this.receive(data, onFailure);
        };
        worker.onerror = event => {
          if (worker !== this.worker) return;
          event.preventDefault();
          this.fail(new Error(event.message || "Lean Run worker failed"));
        };
        worker.postMessage({ operation: "open", requestId: opening.requestId,
          description: this.description, programRequest });
      } catch (error) {
        if (current()) this.fail(error);
      }
    })();
    return opening.promise;
  }
  receive(data, onFailure) {
    const opening = this.opening;
    if (opening && data.requestId === opening.requestId) {
      if (data.state === "progress") {
        opening.touch();
        opening.progress = { phase: data.phase, loaded: data.loaded ?? 0, total: data.total ?? null };
        if (this.pending) this.onProgress(opening.progress);
      } else if (data.state === "opened") {
        this.opening = null;
        opening.scope.close();
        opening.resolve();
      } else {
        onFailure?.(data);
        this.fail(new Error(data.error));
      }
      return;
    }
    const pending = this.pending;
    if (!pending || data.requestId !== pending.requestId) return;
    if (data.state === "running") {
      this.onState(pending.operation === "invoke" ? "running" : "advancing");
    } else if (data.state === "success") {
      this.pending = null;
      this.onState("success", data.result, this.rendererUrl ? { rendererUrl: this.rendererUrl } : null);
      pending.resolve(data.result);
    } else {
      onFailure?.(data);
      this.fail(new Error(data.error));
    }
  }
  async requestOperation(operation, input) {
    if (this.disposed) throw new Error("Experiment is disposed");
    if (this.pending) throw new Error("Experiment is already running");
    const pending = this.pending = { ...request(++this.request), operation };
    this.failed = false;
    this.onState(operation === "invoke" ? "loading" : "advancing");
    // A listener may already have stopped or replaced this call.
    if (this.pending === pending) this.send(pending, input).catch(error => {
      if (this.pending === pending) this.fail(error);
    });
    return pending.promise;
  }
  async send(pending, input) {
    const { operation, requestId } = pending;
    // A prepared worker may outlive a failed shared controller.
    if (operation === "invoke" && this.controller && this.controller.status !== "active")
      this.discardWorker();
    if (!this.worker || this.opening) {
      const opened = this.open();
      if (this.opening?.progress) this.onProgress(this.opening.progress);
      await opened;
      if (this.pending !== pending) return;
    }
    if (operation === "invoke" && hasSession(this.description.form) && this.controller?.status !== "active")
      throw Error("Live playback stopped. Choose Run to retry.");
    this.used = true;
    this.worker.postMessage({ operation, requestId, description: this.description, input });
  }
  discardWorker() {
    const worker = this.worker;
    this.worker = this.controller = this.rendererUrl = null;
    this.used = false;
    worker?.terminate();
  }
  // Detach the owners before aborting. Late replies cannot settle a new
  // request, and Stop never has to wait for acquisition or the controller.
  retire(reason, state) {
    const { pending, opening } = this;
    this.pending = this.opening = null;
    this.discardWorker();
    opening?.scope.close(reason);
    opening?.reject(reason);
    pending?.reject(reason);
    if (state) this.onState(state, state === "failed" ? formatError(reason) : "");
  }
  fail(error) {
    this.failed = true;
    this.retire(error, this.pending || this.session ? "failed" : null);
  }
  stop(state = "stopped") {
    this.retire(new DOMException("Execution stopped", "AbortError"), state);
  }
  // Retire live callbacks on reset. An idle program without a session can be reused.
  reset() {
    if (this.pending || this.session) this.stop("idle");
    else this.onState("idle");
  }
  dispose() { this.disposed = true; this.stop("stopped"); }
}
