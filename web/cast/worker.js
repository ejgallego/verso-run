// The worker has no RPC, React or editor handles. Its program inputs are bytes
// selected by the native placement backend and independently admitted by VIR.
import { prepareRuntime } from "lean-vir";
import { workerHandler } from "../worker-core.js";

onmessage = workerHandler(async (request, description, signal) => {
  const runtime = await prepareRuntime({
    wasmBytes: request.wasmBytes,
    runtimeManifest: request.runtimeManifest,
    expectedRuntimeContentId: request.expectedRuntimeContentId,
    signal,
  });
  return runtime.createProgram({
    irPackageSet: request.irPackageSet,
    expectedExports: { [description.callable]: request.expectedExport },
    signal,
  });
}, { ownsCanvasPixels: true });
