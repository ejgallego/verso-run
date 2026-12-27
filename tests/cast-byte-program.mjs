// Real Wasm execution of inline and anchored Cast packages through VIR's public
// prepareRuntime + createProgram boundary.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { root, packageDir, loadEsbuild } from "../scripts/cast-build.mjs";

// The browser fixtures use a controlled shell. Link the real modules as well,
// leaving only the editor-provided dependencies external.
await loadEsbuild().build({
  entryPoints: [resolve(root, "_out/cast-placement/run-widget.mjs")],
  bundle: true, write: false, format: "esm", platform: "browser",
  external: ["react", "react-dom", "@leanprover/infoview"],
});
console.log("PASS Run widget links against the registered VIR shell");

const vir = packageDir("lean_vir");
const virManifest = JSON.parse(await readFile(resolve(vir, "package.json"), "utf8"));
const nodeEntry = virManifest.exports["./node"] ?? "./web/src/vir-runtime-node.js";
const { prepareRuntime } = await import(pathToFileURL(resolve(vir, nodeEntry)));

const runtimeManifest = JSON.parse(await readFile(resolve(root, "_out/cast-placement/runtime.json"), "utf8"));
const wasmBytes = new Uint8Array(await readFile(resolve(root, "_out/cast-placement/runtime.wasm")));
const contracts = JSON.parse(await readFile(resolve(root, "_out/cast-placement/contracts.json"), "utf8"));

const wasmCopy = Uint8Array.from(wasmBytes);
const pendingRuntime = prepareRuntime({
  wasmBytes: wasmCopy,
  runtimeManifest,
  expectedRuntimeContentId: runtimeManifest.contentId,
});
// Verify pre-await input snapshotting on wasmBytes.
wasmCopy.fill(0);
const runtime = await pendingRuntime;

const programs = [];
try {
  for (const [index, file, input, expectedResult] of [
    [0, "greet", "Ada", "Hello, Ada!"],
    [1, "double", 21n, 42n],
  ]) {
    const row = contracts[index];
    const bytes = new Uint8Array(await readFile(resolve(root, `_out/cast-placement/${file}.irpkg`)));
    const expected = structuredClone(row.expectedExport);
    const pending = runtime.createProgram({
      irPackageSet: [bytes],
      expectedExports: { [row.description.callable]: expected },
    });
    // Exercise pre-await snapshot boundary on both package bytes and contract.
    bytes.fill(0);
    expected.result = { native: { type: { tag: "bool" } }, value: { tag: "boolean" } };
    const program = await pending;
    programs.push(program);
    const value = program.call(row.description.callable, input);
    assert.equal(value, expectedResult);
    console.log("PASS actual byte program", file, String(value));
  }
  programs[0].dispose();
  programs[0].dispose();
  assert.equal(programs[0].status, "disposed");
  assert.throws(() => programs[0].call(contracts[0].description.callable, "Ada"), /disposed/);
  assert.equal(programs[1].call(contracts[1].description.callable, 9n), 18n);
  const result = {
    runtimeContentId: runtimeManifest.contentId,
    leanRevision: runtimeManifest.descriptor.compatibility.leanRevision,
    checks: [
      "actual leanRun call",
      "actual leanRunAnchor call",
      "pre-await input snapshots",
      "independent program disposal",
      "post-disposal refusal",
    ],
    actualEditorObserved: false,
  };
  await writeFile(resolve(root, "_out/cast-placement/byte-program.json"), JSON.stringify(result, null, 2) + "\n");
} finally {
  for (const program of programs) program.dispose();
}
