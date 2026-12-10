import { presenterKey } from "./contract.js";
import { singleFlight } from "./lifetime.js";

// Site publication and editor RPC implement the same plain AbortSignal boundary.
// Invocation state, controls, cancellation and worker ownership stay in the host.
export function createSiteBackend() {
  const publication = singleFlight(async signal => {
    const response = await fetch(new URL("./publication.json", import.meta.url), { signal });
    if (!response.ok) throw new Error(`Lean Run publication: HTTP ${response.status}`);
    return response.json();
  });
  return {
    async acquireCall(description, signal) {
      const plan = await publication.acquire(signal);
      if (signal?.aborted) throw signal.reason;
      const binding = plan.programs[description.program]?.[description.declaration];
      if (!binding) throw new Error(`No published program for ${description.declaration}`);
      if (!binding.expectedExport) throw new Error(`No published VIR signature for ${description.declaration}`);
      const url = path => new URL(path, new URL("../", import.meta.url)).href;
      const programRequest = {
        runtimeModule: url(plan.runtimeModule),
        runtimeManifest: url(plan.runtimeManifest),
        programManifest: url(binding.manifest),
        expectedExport: binding.expectedExport,
      };
      const key = presenterKey(description.form);
      let rendererUrl = null;
      if (key) {
        if (!Object.hasOwn(plan.resultPresenters ?? {}, key))
          throw new Error(`No registered result presenter for type '${key}'`);
        const presenter = plan.resultPresenters[key];
        if (!presenter || typeof presenter !== "object" ||
            typeof presenter.rendererModule !== "string" || !presenter.rendererModule.length ||
            (presenter.workerModule != null &&
              (typeof presenter.workerModule !== "string" || !presenter.workerModule.length))) {
          throw new Error(`Malformed result presenter registration for type '${key}'`);
        }
        if (presenter.workerModule != null) programRequest.resultModule = url(presenter.workerModule);
        rendererUrl = url(presenter.rendererModule);
      }
      return { programRequest, rendererUrl };
    },
    createWorker() {
      return new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
    },
  };
}

export const siteBackend = createSiteBackend();

// The bytes VIR will fetch for a bundle: every program file, but only the
// module and Wasm of the runtime. Unknown shapes give no total.
function declaredBytes(envelope) {
  const descriptor = envelope?.descriptor;
  if (!Array.isArray(descriptor?.files)) return null;
  const roles = descriptor.kind === "runtime"
    ? new Set((descriptor.fileEntries ?? [])
      .filter(entry => ["runtimeModule", "wasm"].includes(entry.role)).map(entry => entry.path))
    : null;
  let total = 0;
  for (const file of descriptor.files) {
    if (!roles || roles.has(file.path)) total += Number(file.byteLength) || 0;
  }
  return total;
}

// VIR fetches and verifies each file itself. While it opens the program, count
// the bytes it receives against the totals its two manifests declare.
function countingFetch(request, report) {
  // Each manifest's byte count: undefined until fetched, null if unreadable.
  const manifests = new Map([[request.runtimeManifest, undefined], [request.programManifest, undefined]]);
  let loaded = 0, last = 0;
  const total = () => {
    const counts = [...manifests.values()];
    return counts.every(bytes => typeof bytes === "number") ? counts.reduce((sum, bytes) => sum + bytes, 0) : null;
  };
  const send = force => {
    const now = Date.now();
    if (!force && now - last < 200) return;
    last = now;
    const all = total();
    report(all !== null && loaded >= all ? "start" : "download", loaded, all);
  };
  const plain = globalThis.fetch;
  return async (resource, init) => {
    const response = await plain(resource, init);
    const url = resource instanceof Request ? resource.url : String(resource);
    if (manifests.has(url)) {
      manifests.set(url, await response.clone().json().then(declaredBytes, () => null));
      send(true);
      return response;
    }
    if (!response.body) return response;
    const counted = response.body.pipeThrough(new TransformStream({
      transform(chunk, controller) { loaded += chunk.byteLength; send(false); controller.enqueue(chunk); },
      flush() { send(true); },
    }));
    return new Response(counted, { status: response.status, statusText: response.statusText, headers: response.headers });
  };
}

export async function openSiteProgram(request, description, signal, report = () => {}) {
  // This worker opens one program, and nothing else fetches while it does.
  const plain = globalThis.fetch;
  globalThis.fetch = countingFetch(request, report);
  try {
    const { createProgram } = await import(request.runtimeModule);
    return await createProgram({
      runtimeManifestUrl: new URL(request.runtimeManifest),
      programManifestUrl: new URL(request.programManifest),
      signal,
      expectedExports: { [description.callable]: request.expectedExport },
    });
  } finally {
    globalThis.fetch = plain;
  }
}
