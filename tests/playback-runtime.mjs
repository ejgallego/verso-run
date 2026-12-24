// Use the same Wasm, program bytes and contracts as the editor host.
// Run lake exe lean-run-infoview-assets first.
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { packageDir } from "../scripts/cast-build.mjs";

const vir = packageDir("lean_vir");
const manifest = JSON.parse(await readFile(resolve(vir, "package.json"), "utf8"));
const { prepareRuntime } = await import(pathToFileURL(resolve(vir, manifest.exports["./node"] ?? "web/src/vir-runtime-node.js")));
const asset = name => readFile(new URL("../.vir/" + name, import.meta.url));
const runtimeManifest = JSON.parse(await asset("infoview-runtime.json"));
const { packages, expectedExports } = JSON.parse(await asset("playback.json"));
const runtime = await prepareRuntime({
  wasmBytes: await asset("infoview.wasm"), runtimeManifest,
  expectedRuntimeContentId: runtimeManifest.contentId,
});
export const openPlayback = signal => runtime.createProgram({
  irPackageSet: packages.map(bytes => Uint8Array.from(bytes)), expectedExports, signal,
});
