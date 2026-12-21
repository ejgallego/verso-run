import { Scope, waitForSignal } from "./lifetime.js";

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

// A replayed layout effect can share the load observation for the same
// document. Each wait still owns its paint callbacks and cancellation.
export function waitForPreview(frame, signal, progress = {}) {
  return new Promise((resolve, reject) => {
    let paint, finished = false;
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
    const visibility = () => { if (progress.loaded && document.hidden) finish(false); };
    const loaded = () => {
      progress.loaded = true;
      if (document.hidden) finish(false);
      else paint = requestAnimationFrame(() => {
        paint = requestAnimationFrame(() => finish(false));
      });
    };
    signal.addEventListener("abort", aborted, { once: true });
    document.addEventListener("visibilitychange", visibility);
    if (signal.aborted) aborted();
    else if (progress.loaded) loaded();
    else frame.addEventListener("load", loaded, { once: true });
  });
}

// Paint the surface chosen by the view. Only the view can make it visible.
export async function paintLiveFrame(surface, kind, content, loadCanvas, signal) {
  if (!surface) throw new Error("Missing staged live preview");
  if (kind === "canvas") {
    const { drawCanvas } = await waitForSignal(loadCanvas(), signal);
    if (!signal.aborted) drawCanvas(surface, content);
  } else {
    surface.setAttribute("srcdoc", content);
    await waitForPreview(surface, signal);
  }
}
