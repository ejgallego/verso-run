// Only the compiled module crosses the runtime boundary. Each worker
// checks the build ID and owns its instance, program and mutable state.
import { prepareRuntime } from "lean-vir";
import { workerHandler } from "../worker-core.js";

onmessage = workerHandler(async (request, description, signal) => {
  const runtime = await prepareRuntime({
    preparedRuntime: request.preparedRuntime,
    expectedRuntimeContentId: request.expectedRuntimeContentId,
    signal,
  });
  return runtime.createProgram({
    irPackageSet: request.irPackageSet,
    expectedExports: { [description.callable]: request.expectedExport },
    signal,
  });
}, { ownsCanvasPixels: true });
