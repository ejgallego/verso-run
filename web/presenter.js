import { Scope, waitForSignal } from "./lifetime.js";

// Each placement has one current view. A live advance also holds playback
// until both the worker and the presenter finish, in either order.
export class Presentation {
  token = 0;
  #pending = null;

  reset(error) {
    this.#pending?.reject(error ?? new DOMException("Presentation stopped", "AbortError"));
    this.#pending = null;
    return ++this.token;
  }

  // Both showing and intentionally skipping a frame release the next step.
  finish(token, result) {
    if (token !== this.token) return false;
    this.#pending?.resolve(result);
    this.#pending = null;
    ++this.token;
    return true;
  }

  async advance(send) {
    const token = this.reset();
    const paint = new Promise((resolve, reject) => { this.#pending = { resolve, reject }; });
    // Dispatch synchronously, turning even a thrown exception into a rejection.
    const worker = new Promise(resolve => resolve(send()));
    try {
      const [result] = await Promise.all([paint, worker]);
      return result;
    } finally {
      // A failed worker may never have staged a frame. Leave a newer run alone.
      if (this.token === token) this.reset();
    }
  }
}

// Release the drawing buffer even when a detached element is still reachable.
export function releaseCanvas(canvas) {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

// Sandboxed iframe load and double-RAF paint backpressure shared by the
// declarative HTML, sequence and live preview components.
export const PREVIEW_TIMEOUT_MS = 15000;

// A scope for one frame's paint that closes with a TimeoutError if it stalls.
export function previewScope(initial = false, timeout = PREVIEW_TIMEOUT_MS) {
  const scope = new Scope();
  const message = initial
    ? "View loading timed out. Try Run again."
    : "Frame loading timed out. Try Run again.";
  const timer = setTimeout(() => scope.close(new DOMException(message, "TimeoutError")), timeout);
  scope.add(() => clearTimeout(timer));
  return scope;
}

export function waitForPreview(frame, signal) {
  return new Promise((resolve, reject) => {
    let paint, hasLoaded = false, finished = false;
    const finish = (failed, reason) => {
      if (finished) return;
      finished = true;
      cancelAnimationFrame(paint);
      frame.removeEventListener("load", loaded);
      signal.removeEventListener("abort", aborted);
      document.removeEventListener("visibilitychange", visibility);
      if (failed) reject(reason); else resolve();
    };
    const aborted = () => finish(true, signal.reason);
    // A loaded document will paint on return to the tab. Do not wait for RAF
    // while hidden, but never commit a document whose load is still pending.
    const visibility = () => { if (hasLoaded && document.hidden) finish(false); };
    const loaded = () => {
      hasLoaded = true;
      if (document.hidden) finish(false);
      else paint = requestAnimationFrame(() => {
        paint = requestAnimationFrame(() => finish(false));
      });
    };
    frame.addEventListener("load", loaded, { once: true });
    signal.addEventListener("abort", aborted, { once: true });
    document.addEventListener("visibilitychange", visibility);
    if (signal.aborted) aborted();
  });
}

// A live view owns two surfaces of one kind: sandboxed iframes for HTML or
// canvases for drawings. Each frame paints into the hidden surface while the
// current one stays visible, so a slow or superseded frame never blanks the view.
export class LiveFrames {
  constructor(loadCanvas, timeout = PREVIEW_TIMEOUT_MS) {
    this.loadCanvas = loadCanvas;
    this.timeout = timeout;
    this.surfaces = [null, null];
    this.active = 0;
    // Stable ref callbacks, so a re-render does not detach the surfaces.
    this.refs = [0, 1].map(slot => element => { this.surfaces[slot] = element; });
  }
  // The caller owns one stage at a time. Cancel it before replacing or
  // resetting the view, as AutomatonView does in its layout effect cleanup.
  // Paint into the hidden surface. `done` resolves with that slot once the frame
  // can be shown, or with null if `cancel` ran first. A paint failure or a
  // timeout rejects. Showing the slot is the caller's decision.
  stage(kind, content, initial = false) {
    const slot = 1 - this.active;
    const surface = this.surfaces[slot];
    const scope = previewScope(initial, this.timeout);
    const paint = async () => {
      if (!surface) throw new Error("Missing staged live preview");
      if (kind === "canvas") {
        const { drawCanvas } = await waitForSignal(this.loadCanvas(), scope.signal);
        if (!scope.signal.aborted) drawCanvas(surface, content);
      } else {
        surface.setAttribute("srcdoc", content);
        await waitForPreview(surface, scope.signal);
      }
    };
    const done = paint().then(
      () => {
        if (scope.signal.aborted) return null;
        scope.close();
        return slot;
      },
      error => {
        if (scope.signal.aborted && scope.signal.reason?.name !== "TimeoutError") return null;
        scope.close();
        throw error;
      },
    );
    return { done, cancel: () => scope.close() };
  }
  show(slot) { this.active = slot; }
  reset() { this.active = 0; }
  // Capture both canvases now: React clears refs before effect cleanups run.
  releaser() {
    const canvases = this.surfaces.slice();
    return () => canvases.forEach(releaseCanvas);
  }
}
