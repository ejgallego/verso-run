// Published-site worker: opens VIR programs from a runtime manifest and a program pack.
import { openSiteProgram } from "./backend.js";
import { workerHandler } from "./worker-core.js";
onmessage = workerHandler(openSiteProgram, { ownsCanvasPixels: true });
