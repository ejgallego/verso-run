// Bundle the Cast infoview widget and independent worker from this checkout's
// Lake-managed dependencies. Independent of runtime content IDs and playback IR.
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  root, loadEsbuild, virExportPlugin,
  bundleWorker, workerSourcePlugin, castPlugin,
} from "./cast-build.mjs";

const { build } = loadEsbuild();
const virPlugin = await virExportPlugin(["."]);
const workerText = await bundleWorker(build, virPlugin, { minify: true });

const widget = await build({
  absWorkingDir: root,
  entryPoints: ["web/cast/widget.js"],
  bundle: true,
  format: "esm",
  platform: "browser",
  minify: true,
  write: false,
  external: ["react", "@leanprover/infoview", "__VIR_SHELL__", "__VIR_LOADERS__"],
  loader: { ".css": "text" },
  plugins: [virPlugin, await castPlugin(build), workerSourcePlugin(workerText)],
});

await mkdir(resolve(root, ".vir-generated"), { recursive: true });
await writeFile(resolve(root, ".vir-generated/CastWidget.mjs"), widget.outputFiles[0].contents);
console.log(`Prepared Cast widget (${(widget.outputFiles[0].contents.byteLength / 1024).toFixed(1)} KiB) and independent worker`);
