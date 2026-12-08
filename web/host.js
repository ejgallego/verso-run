import { validateInput, scalarKind, presentationKind } from "./contract.js";
import { Scope, formatError } from "./lifetime.js";
import { siteBackend } from "./backend.js";

// Each placement owns a host. Resource bytes can be shared; program state never is.
export class ExperimentHost {
  constructor(description, onState = () => {}, backend = siteBackend) {
    this.description = description;
    this.onState = onState;
    this.backend = backend;
    this.worker = null;
    this.rendererUrl = null;
    this.generation = 0;
    this.request = 0;
    this.pending = null;
    this.disposed = false;
  }
  async invoke(input) {
    validateInput(scalarKind(this.description.form), input);
    if (presentationKind(this.description.form) === "automaton" && this.worker && !this.pending) this.stop("idle");
    return this.requestOperation("invoke", input);
  }
  advance() {
    if (presentationKind(this.description.form) !== "automaton" || !this.worker) {
      return Promise.reject(new Error("No automaton session to advance"));
    }
    return this.requestOperation("advance");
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
    this.onState(operation === "advance" ? "advancing" : "loading");
    void (async () => {
      try {
        if (generation !== this.generation || this.pending?.requestId !== requestId || scope.signal.aborted) return;
        let programRequest;
        if (!this.worker) {
          const acquired = await this.backend.acquireCall(this.description, scope.signal);
          if (generation !== this.generation || this.pending?.requestId !== requestId || scope.signal.aborted) return;
          programRequest = acquired.programRequest;
          this.rendererUrl = acquired.rendererUrl ?? null;
          const worker = this.backend.createWorker();
          this.worker = worker;
          worker.onmessage = ({ data }) => {
            if (worker !== this.worker || generation !== this.generation || data.requestId !== this.pending?.requestId) return;
            if (data.state === "running") { this.onState(this.pending.operation === "advance" ? "advancing" : "running"); return; }
            const pending = this.pending;
            this.pending = null;
            pending.scope.close();
            if (data.state === "success") {
              this.onState("success", data.result, this.rendererUrl ? { rendererUrl: this.rendererUrl } : null);
              pending.resolve(data.result);
            } else {
              this.worker = null;
              this.rendererUrl = null;
              worker.terminate();
              this.backend.onFailure?.({ error: data.error, phase: data.phase ?? null });
              this.onState("failed", data.error);
              pending.reject(new Error(data.error));
            }
          };
          worker.onerror = event => {
            if (worker !== this.worker || generation !== this.generation) return;
            event.preventDefault();
            this.fail(new Error(event.message || "Lean Run worker failed"));
          };
        }
        const message = { operation, requestId, description: this.description, input };
        if (programRequest !== undefined) message.programRequest = programRequest;
        this.worker.postMessage(message);
      } catch (error) {
        if (generation === this.generation && this.pending?.requestId === requestId) this.fail(error);
      }
    })();
    // Return independently of setup: Stop must settle even before a response arrives.
    return promise;
  }
  fail(error) {
    const pending = this.pending;
    this.pending = null;
    pending?.scope.close();
    this.worker?.terminate();
    this.worker = null;
    this.rendererUrl = null;
    this.onState("failed", formatError(error));
    pending?.reject(error);
  }
  stop(state = "stopped") {
    ++this.generation;
    const pending = this.pending;
    this.pending = null;
    pending?.scope.close();
    this.worker?.terminate();
    this.worker = null;
    this.rendererUrl = null;
    this.onState(state);
    pending?.reject(new DOMException("Execution stopped", "AbortError"));
  }
  dispose() { this.disposed = true; this.stop("stopped"); }
}
