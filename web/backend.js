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
        programPack: url(binding.pack),
        expectedExport: binding.expectedExport,
      };
      let rendererUrl = null;
      if (description.form.presentation.kind === "custom") {
        const key = description.form.presentation.resultType;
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
      const openPlayback = (signal, progress) => {
        const { pack, expectedExports } = plan.playback ?? {};
        if (!pack || !expectedExports?.["VersoLeanRun.Playback.create"] || !expectedExports["VersoLeanRun.Playback.drive"])
          throw Error("Missing live playback contract");
        return openProgram({ ...programRequest, programPack: url(pack) }, expectedExports, signal, progress);
      };
      return { programRequest, rendererUrl, openPlayback };
    },
    createWorker() {
      return new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
    },
  };
}

export const siteBackend = createSiteBackend();

export function openSiteProgram(request, description, signal, report) {
  return openProgram(request, { [description.callable]: request.expectedExport }, signal, report);
}

export async function openProgram(request, expectedExports, signal, report = () => {}) {
  const { createProgram } = await import(request.runtimeModule);
  return createProgram({
    runtimeManifestUrl: new URL(request.runtimeManifest),
    programPackUrl: new URL(request.programPack),
    signal,
    expectedExports,
    onProgress({ phase, loaded, total }) {
      // The manifest and pack arrive concurrently. Only the subsequent runtime
      // payloads have one stable total suitable for a determinate progress bar.
      if (phase === "runtime-payloads") report("download", loaded, total);
      else if (phase === "runtime-manifest" || phase === "program-pack") report("download");
      else report("start");
    },
  });
}
