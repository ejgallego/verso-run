import { waitForSignal } from "../lifetime.js";

const CUSTOM_UNSUPPORTED_MESSAGE = "Custom result presenters are not supported in the infoview preview yet";

export function decodeBase64(value) {
  if (typeof value !== "string") throw new TypeError("Expected base64 string");
  if (typeof Uint8Array.fromBase64 === "function") return Uint8Array.fromBase64(value);
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; ++i) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// Capture the displayed selection before any asynchronous work. A standalone
// preview has an exact snapshot. A combined host can supply a checked version.
export function editorBackend({ session, signal: selection, uri, version, snapshotRef }, runtime, createWorker) {
  const current = () => !!selection && !selection.aborted;
  return {
    controllerOwner: runtime.controllerOwner,
    async acquireCall(description, signal) {
      if (signal?.aborted) throw signal.reason;
      if (description.form.presentation.kind === "custom") {
        throw new Error(CUSTOM_UNSUPPORTED_MESSAGE);
      }
      if (!current()) throw new Error("Wait for a current checked page before running this example");
      const signals = [signal, selection].filter(Boolean);
      const joined = signals.length > 1 ? AbortSignal.any(signals) : signals[0];
      const work = (async () => {
        const entry = { document: description.program, declaration: description.declaration };
        const options = { abortSignal: joined };
        const reply = snapshotRef === undefined
          ? await session.call("VersoLeanRun.Cast.Server.programAtVersion", { ...entry, expectedVersion: version }, options)
          : await session.call("VersoLeanRun.Cast.Server.program", { ...entry, snapshotRef }, options);
        if (joined?.aborted) throw joined.reason;
        if (!current() || !reply || typeof reply !== "object" ||
            reply.uri !== uri || reply.version !== version ||
            reply.callable !== description.callable ||
            typeof reply.packageBase64 !== "string" || !reply.packageBase64.length ||
            !reply.expectedExport || typeof reply.expectedExport !== "object") {
          throw new Error("The Run package does not match the displayed page");
        }
        const prepared = await runtime.preparation.acquire(joined);
        if (joined?.aborted) throw joined.reason;
        if (!current()) throw new Error("The displayed page was replaced");
        return {
          openPlayback: signal => runtime.openPlayback(prepared, signal),
          programRequest: {
            preparedRuntime: prepared.share(),
            expectedRuntimeContentId: runtime.expectedRuntimeContentId,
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
  };
}
