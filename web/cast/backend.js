import { presentationKind } from "../contract.js";
import { waitForSignal } from "../lifetime.js";

const CUSTOM_UNSUPPORTED_MESSAGE = "Custom result presenters are not supported in the infoview preview yet";
const RUNTIME_FAILURE_PHASES = new Set(["integrity", "runtime-manifest", "runtime-creation", "compatibility"]);
const VIEW_KINDS = new Set(["html", "sequence", "automaton"]);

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
  const joinSignal = signal => {
    const signals = [signal, page.signal].filter(Boolean);
    return signals.length > 1 ? AbortSignal.any(signals) : signals[0];
  };
  return {
    async acquireCall(description, signal) {
      if (signal?.aborted) throw signal.reason;
      if (presentationKind(description.form) === "custom") {
        throw new Error(CUSTOM_UNSUPPORTED_MESSAGE);
      }
      if (!current()) throw new Error("Wait for a current checked page before running this example");
      const joined = joinSignal(signal);
      const work = (async () => {
        const reply = await page.session.call("VersoLeanRun.Cast.Server.program", {
          snapshotRef: page.snapshotRef,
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
    async acquireView(kind, signal) {
      if (signal?.aborted) throw signal.reason;
      if (!VIEW_KINDS.has(kind)) throw new Error(`Unsupported infoview view '${kind}'`);
      if (!current()) throw new Error("Wait for a current checked page before displaying this view");
      const joined = joinSignal(signal);
      const work = (async () => {
        let prepared, bundle;
        try {
          [prepared, bundle] = await Promise.all([
            runtime.preparedRuntime(page.session, joined),
            runtime.presenterBundle(page.session, joined),
          ]);
        } catch (error) {
          if (typeof error?.phase === "string" && RUNTIME_FAILURE_PHASES.has(error.phase)) {
            runtime.evict?.(page.session);
          }
          throw error;
        }
        if (joined?.aborted) throw joined.reason;
        if (!current()) throw new Error("The displayed page was replaced");
        const spec = bundle.specs[kind];
        if (!spec) throw new Error(`Missing infoview ${kind} presenter contract`);
        const expectedExports = { [spec.declaration]: spec.expectedExport };
        if (kind === "automaton") {
          expectedExports[spec.commitDeclaration] = spec.commitExpectedExport;
        }
        const program = await prepared.createProgram({
          irPackageSet: bundle.irPackageSet,
          expectedExports,
          signal: joined,
        });
        if (joined?.aborted || !current()) {
          try { program.dispose(); } catch {}
          throw joined?.aborted ? joined.reason : new Error("The displayed page was replaced");
        }
        return {
          program,
          declaration: spec.declaration,
          commitDeclaration: spec.commitDeclaration,
        };
      })();
      return joined ? waitForSignal(work, joined) : work;
    },
  };
}
