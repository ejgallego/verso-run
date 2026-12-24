import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  root, packageDir, loadEsbuild, readRuntimeManifest, virExportPlugin,
  bundleWorker, workerSourcePlugin, castPlugin,
} from "./cast-build.mjs";

const { build } = loadEsbuild();
const vir = packageDir("lean_vir");
const cast = packageDir("verso-cast");
const peer = resolve(cast, "tests/reference-manual/infoview-peer.mjs");
const math = process.argv.includes("--math");
const output = resolve(root, math ? "_out/cast-math" : "_out/cast-placement");
const runtime = await readRuntimeManifest();
const virPlugin = await virExportPlugin([".", "./host-bindings", "./react-host-bindings"]);
const workerText = math ? "" : await bundleWorker(build, virPlugin);

await mkdir(output, { recursive: true });
await build({
  absWorkingDir: root,
  entryPoints: [math ? "tests/cast-math.browser.mjs" : "tests/cast-placement.browser.mjs"],
  outfile: resolve(output, "app.js"),
  bundle: true,
  format: "esm",
  loader: { ".css": "text" },
  define: { __RUN_RUNTIME_CONTENT_ID__: JSON.stringify(runtime.contentId) },
  // The editor supplies a single React instance. A parent checkout may also
  // have React installed, which would leave VIR using a different dispatcher.
  alias: {
    react: resolve(vir, "node_modules/react"),
    "react-dom": resolve(vir, "node_modules/react-dom"),
  },
  plugins: [
    await castPlugin(build),
    virPlugin,
    workerSourcePlugin(workerText),
    {
      name: "controlled-editor",
      setup(builder) {
        builder.onResolve({ filter: /^(@leanprover\/infoview|@cast-test\/infoview-peer)$/ }, () => ({ path: peer }));
        builder.onResolve({ filter: /^__VIR_SHELL__$/ }, () => ({
          path: resolve(root, math ? "tests/cast-math-shell.mjs" : "tests/cast-placement-shell.mjs"),
        }));
      },
    },
  ],
});
await writeFile(
  resolve(output, "index.html"),
  '<link rel="icon" href="data:,"><div id="app"></div><script type="module" src="app.js"></script>',
);
