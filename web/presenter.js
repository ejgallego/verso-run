// Release the drawing buffer even when a detached element is still reachable.
export function releaseCanvas(canvas) {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

// Sandboxed iframe load and double-RAF paint backpressure shared by the
// declarative HTML and automaton preview components.
export const PREVIEW_TIMEOUT_MS = 15000;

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
