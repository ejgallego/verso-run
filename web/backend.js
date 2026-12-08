import { presenterKey } from "./contract.js";
import { singleFlight, waitForSignal } from "./lifetime.js";

// Site publication and editor RPC implement the same plain AbortSignal boundary.
// Invocation state, controls, cancellation and worker ownership stay in the host.
export function createSiteBackend() {
  const publication = singleFlight(async signal => {
    const response = await fetch(new URL("./publication.json", import.meta.url), { signal });
    if (!response.ok) throw new Error(`Lean Run publication: HTTP ${response.status}`);
    return response.json();
  }, {
    timeoutMs: 15000,
    timeoutMessage: "Lean Run publication timed out. Choose Run to retry.",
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
    async acquireView(kind, signal) {
      // Presenter retries read the publication fresh so a rejected contract cannot pin a bad plan.
      const response = await fetch(new URL("./publication.json", import.meta.url), { signal });
      if (!response.ok) throw new Error(`View publication: HTTP ${response.status}`);
      const plan = await response.json();
      if (signal?.aborted) throw signal.reason;
      const presenter = plan.presenters?.[kind];
      if (!presenter?.expectedExport) throw new Error(`No published ${kind} presenter contract`);
      if (kind === "automaton" && !presenter.commit?.expectedExport) {
        throw new Error("No published automaton commit contract");
      }
      const expectedExports = { [presenter.declaration]: presenter.expectedExport };
      if (kind === "automaton") expectedExports[presenter.commit.declaration] = presenter.commit.expectedExport;
      const url = path => new URL(path, new URL("../", import.meta.url));
      const { createProgram } = await waitForSignal(import(url(plan.runtimeModule).href), signal);
      if (signal?.aborted) throw signal.reason;
      const program = await createProgram({
        runtimeManifestUrl: url(plan.runtimeManifest),
        programManifestUrl: url(presenter.manifest),
        signal,
        expectedExports,
      });
      return { program, declaration: presenter.declaration, commitDeclaration: presenter.commit?.declaration };
    },
  };
}

export const siteBackend = createSiteBackend();

export async function openSiteProgram(request, description, signal) {
  const { createProgram } = await import(request.runtimeModule);
  return createProgram({
    runtimeManifestUrl: new URL(request.runtimeManifest),
    programManifestUrl: new URL(request.programManifest),
    signal,
    expectedExports: { [description.callable]: request.expectedExport },
  });
}
