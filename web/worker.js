// Published-site worker: opens VIR programs from validated site manifests.
import { openSiteProgram } from "./backend.js";
import { workerHandler } from "./worker-core.js";
onmessage = workerHandler(openSiteProgram);
