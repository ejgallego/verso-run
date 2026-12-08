// Bundle the Cast infoview widget and independent worker from this checkout's
// Lake-managed dependencies and prepared runtime manifest.
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  root, loadEsbuild, readRuntimeManifest, virExportPlugin,
  bundleWorker, workerSourcePlugin, castPlugin,
} from "./cast-build.mjs";

const { build } = loadEsbuild();
const runtime = await readRuntimeManifest();
const virPlugin = await virExportPlugin(["."]);
const workerText = await bundleWorker(build, virPlugin);

const widget = await build({
  absWorkingDir: root,
  entryPoints: ["web/cast/widget.js"],
  bundle: true,
  format: "esm",
  platform: "browser",
  write: false,
  external: ["react", "@leanprover/infoview", "__VIR_SHELL__"],
  loader: { ".css": "text" },
  define: { __RUN_RUNTIME_CONTENT_ID__: JSON.stringify(runtime.contentId) },
  plugins: [virPlugin, await castPlugin(build), workerSourcePlugin(workerText)],
});

await mkdir(resolve(root, ".vir-generated"), { recursive: true });
await writeFile(resolve(root, ".vir-generated/CastWidget.mjs"), widget.outputFiles[0].contents);
console.log(`Prepared Cast widget (${(widget.outputFiles[0].contents.byteLength / 1024).toFixed(1)} KiB) and independent worker`);
