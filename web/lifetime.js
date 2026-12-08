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
