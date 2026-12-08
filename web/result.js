import { Scope, waitForSignal } from "./lifetime.js";

function collectReachableBuffers(root) {
  const buffers = new Set(), visited = new Set(), pending = [root];
  while (pending.length) {
    const value = pending.pop();
    if (!value || typeof value !== "object" || visited.has(value)) continue;
    visited.add(value);
    if (value instanceof ArrayBuffer) buffers.add(value);
    else if (ArrayBuffer.isView(value)) buffers.add(value.buffer);
    else if (value instanceof Map) for (const [key, item] of value) pending.push(key, item);
    else if (value instanceof Set) for (const item of value) pending.push(item);
    else for (const item of Object.values(value)) pending.push(item);
  }
  return buffers;
}

// Default worker pass when a ResultPresenter omits workerModule: clone to isolate
// runtime-owned storage, then transfer all reachable owned ArrayBuffers.
export function defaultNormalizeResult(value) {
  const result = structuredClone(value);
  return { result, transfer: [...collectReachableBuffers(result)] };
}

// Trusted author code receives an owned copy, never a runtime-owned backing
// store. Successful posting can transfer only buffers reachable from its result.
export async function normalizeResult(moduleUrl, value, description) {
  const scope = new Scope();
  const deadline = setTimeout(
    () => scope.close(new Error("Result normalization timed out. Try Run again.")), 15000);
  scope.add(() => clearTimeout(deadline));
  try {
    const adapter = await waitForSignal(import(moduleUrl), scope.signal);
    if (typeof adapter.normalizeResult !== "function")
      throw new Error("Result presenter must export normalizeResult(value, description, { signal })");
    const adapted = await waitForSignal(
      Promise.resolve(adapter.normalizeResult(
        structuredClone(value),
        structuredClone(description),
        { signal: scope.signal }
      )),
      scope.signal
    );
    if (!adapted || typeof adapted !== "object" || !Object.hasOwn(adapted, "result"))
      throw new Error("Result presenter must return { result, transfer? }");
    const transfer = adapted.transfer ?? [];
    if (!Array.isArray(transfer) || transfer.some(buffer => !(buffer instanceof ArrayBuffer)) ||
        new Set(transfer).size !== transfer.length)
      throw new Error("Result presenter transfer list must contain unique ArrayBuffers");
    const buffers = collectReachableBuffers(adapted.result);
    if (transfer.some(buffer => !buffers.has(buffer)))
      throw new Error("Result presenter transfer buffers must be reachable from result");
    return { result: adapted.result, transfer };
  } finally {
    scope.close();
  }
}
