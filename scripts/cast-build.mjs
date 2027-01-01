import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PKG_ENV = {
  lean_vir: "LAKE_PKG_LEAN_VIR",
  "verso-cast": "LAKE_PKG_VERSO_CAST",
  verso: "LAKE_PKG_VERSO",
};

export const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
export const packageDir = name => {
  const envKey = PKG_ENV[name];
  const candidates = [
    envKey && process.env[envKey] ? resolve(process.env[envKey]) : null,
    process.env.LAKE_PACKAGES_DIR ? resolve(process.env.LAKE_PACKAGES_DIR, name) : null,
    resolve(root, ".lake/packages", name),
    resolve(root, "..", name),
  ].filter(Boolean);
  return candidates.find(dir => existsSync(dir)) ?? candidates[0];
};

export function loadEsbuild() {
  const vir = packageDir("lean_vir");
  const require = createRequire(resolve(vir, "package.json"));
  return require("esbuild");
}

export async function virExportPlugin(subpaths = ["."]) {
  const vir = packageDir("lean_vir");
  const manifest = JSON.parse(await readFile(resolve(vir, "package.json"), "utf8"));
  const entries = Object.fromEntries(
    subpaths.map(key => [
      key === "." ? "lean-vir" : "lean-vir/" + key.slice(2),
      resolve(vir, manifest.exports[key]),
    ]),
  );
  return {
    name: "lean-vir-exports",
    setup(builder) {
      builder.onResolve({ filter: /^lean-vir(?:\/.*)?$/ }, args => {
        if (Object.hasOwn(entries, args.path)) return { path: entries[args.path] };
      });
    },
  };
}

export async function bundleWorker(build, virPlugin, { minify = false } = {}) {
  const result = await build({
    absWorkingDir: root,
    entryPoints: ["web/cast/worker.js"],
    bundle: true,
    format: "esm",
    platform: "browser",
    minify,
    write: false,
    plugins: [virPlugin],
  });
  return result.outputFiles[0].text;
}

export function workerSourcePlugin(source) {
  return {
    name: "worker-source",
    setup(builder) {
      builder.onResolve({ filter: /^__RUN_WORKER__$/ }, () => ({ path: "worker", namespace: "inline" }));
      builder.onLoad({ filter: /.*/, namespace: "inline" }, () => ({
        contents: `export default ${JSON.stringify(source)};`,
      }));
    },
  };
}

// Reuse Cast's public JS entrypoints and KaTeX assets already pinned by Verso.
// Keep woff2 fonts only (all modern Electron/Chromium browsers support woff2),
// saving >1.1 MB of legacy woff/ttf fallbacks from the embedded widget bundle.
export async function castPlugin(build) {
  const cast = packageDir("verso-cast");
  const verso = packageDir("verso");
  const directory = resolve(verso, "vendored-js/katex");
  const manifest = JSON.parse(await readFile(resolve(cast, "package.json"), "utf8"));
  const rawCss = await readFile(resolve(directory, "katex.min.css"), "utf8");
  const fallbackPattern = /,url\([^)]+\.(?:woff|ttf)\)\s*format\("[^"]+"\)/g;
  const woff2OnlyCss = rawCss.replace(fallbackPattern, "");
  if (woff2OnlyCss === rawCss || /\.(?:woff|ttf)\b/.test(woff2OnlyCss)) {
    throw Error("KaTeX CSS fallback stripping did not remove all legacy .woff/.ttf font entries");
  }
  const css = await build({
    stdin: { contents: woff2OnlyCss, resolveDir: directory, loader: "css" },
    bundle: true,
    write: false,
    minify: true,
    loader: { ".woff2": "dataurl" },
  });
  return {
    name: "verso-cast",
    setup(builder) {
      builder.onResolve({ filter: /^verso-cast\/(boundary|infoview|katex|preview)$/ }, args => ({
        path: resolve(cast, manifest.exports["./" + args.path.slice("verso-cast/".length)]),
      }));
      builder.onResolve({ filter: /^__KATEX__$/ }, () => ({
        path: resolve(directory, "katex.min.js"),
      }));
      builder.onResolve({ filter: /^__KATEX_CSS__$/ }, () => ({
        path: "katex-css",
        namespace: "math",
      }));
      builder.onLoad({ filter: /.*/, namespace: "math" }, () => ({
        contents: `export default ${JSON.stringify(css.outputFiles[0].text)};`,
      }));
    },
  };
}
