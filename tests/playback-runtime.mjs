// Use the same Wasm, program bytes and contracts as the editor host.
// The acceptance runner passes the directory produced by PlaybackFixture.lean.
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { packageDir } from "../scripts/cast-build.mjs";

const vir = packageDir("lean_vir");
const manifest = JSON.parse(await readFile(resolve(vir, "package.json"), "utf8"));
const { prepareRuntime } = await import(pathToFileURL(resolve(vir, manifest.exports["./node"] ?? "web/src/vir-runtime-node.js")));
const asset = name => readFile(resolve(process.argv[2], name));
const { contentId, descriptor, packages, expectedExports } = JSON.parse(await asset("playback.json"));
const runtime = await prepareRuntime({
  wasmBytes: await asset("runtime.wasm"), runtimeManifest: { contentId, descriptor },
  expectedRuntimeContentId: contentId,
});
export const openPlayback = signal => runtime.createProgram({
  irPackageSet: packages.map(bytes => Uint8Array.from(bytes)), expectedExports, signal,
});
