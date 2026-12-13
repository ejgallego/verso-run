import { presentationKind } from "../contract.js";
import { waitForSignal } from "../lifetime.js";

const CUSTOM_UNSUPPORTED_MESSAGE = "Custom result presenters are not supported in the infoview preview yet";
const RUNTIME_FAILURE_PHASES = new Set(["integrity", "runtime-manifest", "runtime-creation", "compatibility"]);

export function decodeBase64(value) {
  if (typeof value !== "string") throw new TypeError("Expected base64 string");
  if (typeof Uint8Array.fromBase64 === "function") return Uint8Array.fromBase64(value);
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; ++i) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// This backend retains the displayed snapshot, never a global latest reference.
export function editorBackend(page, runtime, createWorker) {
  const current = () => !!page.signal && !page.signal.aborted;
  return {
    async acquireCall(description, signal) {
      if (signal?.aborted) throw signal.reason;
      if (presentationKind(description.form) === "custom") {
        throw new Error(CUSTOM_UNSUPPORTED_MESSAGE);
      }
      if (!current()) throw new Error("Wait for a current checked page before running this example");
      const signals = [signal, page.signal].filter(Boolean);
      const joined = signals.length > 1 ? AbortSignal.any(signals) : signals[0];
      const work = (async () => {
        const reply = page.snapshotRef
          ? await page.session.call("VersoLeanRun.Cast.Server.program", {
              snapshotRef: page.snapshotRef,
              document: description.program,
              declaration: description.declaration,
            }, { abortSignal: joined })
          : await page.session.call("VersoLeanRun.Cast.Server.programAtVersion", {
              expectedVersion: page.version,
              document: description.program,
              declaration: description.declaration,
            }, { abortSignal: joined });
        if (joined?.aborted) throw joined.reason;
        if (!current() || !reply || typeof reply !== "object" ||
            reply.uri !== page.uri || reply.version !== page.version ||
            reply.callable !== description.callable ||
            typeof reply.packageBase64 !== "string" || !reply.packageBase64.length ||
            !reply.expectedExport || typeof reply.expectedExport !== "object") {
          throw new Error("The Run package does not match the displayed page");
        }
        const wasmBytes = await runtime.bytes(page.session, joined);
        if (joined?.aborted) throw joined.reason;
        if (!current()) throw new Error("The displayed page was replaced");
        return {
          programRequest: {
            wasmBytes,
            runtimeManifest: runtime.manifest,
            expectedRuntimeContentId: runtime.contentId,
            expectedExport: reply.expectedExport,
            irPackageSet: [decodeBase64(reply.packageBase64)],
          },
        };
      })();
      return joined ? waitForSignal(work, joined) : work;
    },
    createWorker() {
      if (!current()) throw new Error("The displayed page was replaced");
      return createWorker();
    },
    onFailure({ phase }) {
      // Evict cached Wasm bytes if runtime verification fails so fixing disk assets recovers on retry.
      if (phase && RUNTIME_FAILURE_PHASES.has(phase)) runtime.evict?.(page.session);
    },
  };
}
