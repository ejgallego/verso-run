import React from "react";
import consoleCss from "../lean-run.css";
import castCss from "./cast.css";
import workerSource from "__RUN_WORKER__";
import { presentationKind } from "../contract.js";
import { singleFlight } from "../lifetime.js";
import { createRunUi } from "../ui.js";
import { editorBackend, decodeBase64 } from "./backend.js";

export { consoleCss as runConsoleCss, castCss as runCastCss };

export const RunRuntimeContext = React.createContext(null);
export const RunPageContext = React.createContext(null);

const { RunConsole } = createRunUi(React);

// Each console owns its worker. All workers load the same bundled script.
let workerBlobUrl = null;
function createRunWorker() {
  workerBlobUrl ??= URL.createObjectURL(new Blob([workerSource], { type: "text/javascript" }));
  return new Worker(workerBlobUrl, { type: "module" });
}

const wasmFlights = new WeakMap();
function wasmFlightFor(session, wasmPath) {
  let byPath = wasmFlights.get(session);
  if (!byPath) {
    byPath = new Map();
    wasmFlights.set(session, byPath);
  }
  let flight = byPath.get(wasmPath);
  if (!flight) {
    flight = singleFlight(async signal => {
      const reply = await session.call("Lean.Vir.Infoview.readAsset", { path: wasmPath }, { abortSignal: signal });
      if (!reply || typeof reply !== "object" || reply.path !== wasmPath ||
          typeof reply.dataBase64 !== "string" || !reply.dataBase64.length) {
        throw new Error(`Invalid infoview runtime asset reply for '${wasmPath}'`);
      }
      return decodeBase64(reply.dataBase64);
    }, {
      timeoutMs: 15000,
      timeoutMessage: "Infoview runtime loading timed out. Choose Run to retry.",
    });
    byPath.set(wasmPath, flight);
  }
  return flight;
}

/**
 * Create a cached runtime handle for `editorBackend` backed by
 * `Lean.Vir.Infoview.readAsset`. Hosts that already carry embedded VIR Wasm
 * bytes (such as `verso-blueprint`) may instead pass any object matching
 * `{ manifest, contentId, bytes(session, signal), evict?(session) }`.
 */
export function createRunRuntime({ manifest, wasmPath, contentId }) {
  if (!manifest || typeof manifest !== "object" || typeof wasmPath !== "string" || !wasmPath.length) {
    return null;
  }
  return {
    manifest,
    contentId,
    bytes(session, signal) { return wasmFlightFor(session, wasmPath).acquire(signal); },
    evict(session) { wasmFlights.get(session)?.get(wasmPath)?.evict(); },
  };
}

export function RunRuntimeProvider({ runtime, children }) {
  return React.createElement(RunRuntimeContext.Provider, { value: runtime }, children);
}

export function RunPageProvider({ page, matchesSelection, children }) {
  const value = React.useMemo(
    () => ({ page: page ?? null, matchesSelection: Boolean(matchesSelection) }),
    [page, matchesSelection],
  );
  return React.createElement(RunPageContext.Provider, { value }, children);
}

/**
 * Convenience provider for combined Infoview panels (e.g. `verso-blueprint`)
 * that supply `{ page, matchesSelection }` and optionally `runtime` together
 * around the rendered Cast preview tree.
 */
export function RunHostProvider({ page, matchesSelection, runtime, children }) {
  const inner = React.createElement(RunPageProvider, { page, matchesSelection }, children);
  return runtime !== undefined
    ? React.createElement(RunRuntimeProvider, { runtime }, inner)
    : inner;
}

let infoviewInstance = 0;

/**
 * Cast `HostComponents` block placement component for `Block.leanRun`
 * (`VersoLeanRun.Cast.Renderer.withLeanRun`).
 *
 * Accepts Cast `HostMount` props (`description`, `collapsed`, `attributes`,
 * `children`) and reads `{ page, matchesSelection }` / `runtime` from
 * `RunPageContext` and `RunRuntimeContext`.
 */
export function RunPlacement({ description, collapsed, attributes, children }) {
  const runtime = React.useContext(RunRuntimeContext);
  const { page, matchesSelection } = React.useContext(RunPageContext) ?? {};

  const controllerRef = React.useRef(null);
  const instanceRef = React.useRef(null);
  if (!instanceRef.current) instanceRef.current = `lean-run-cast-${++infoviewInstance}`;

  const descriptionText = React.useMemo(() => JSON.stringify(description), [description]);

  const signal = page?.signal ?? null;
  const [aborted, setAborted] = React.useState(() => Boolean(signal?.aborted));

  React.useLayoutEffect(() => {
    const isAborted = Boolean(signal?.aborted);
    setAborted(isAborted);
    if (!signal || isAborted) return;
    const onAbort = () => {
      controllerRef.current?.stop("idle");
      setAborted(true);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    return () => signal.removeEventListener("abort", onAbort);
  }, [signal]);

  const unavailableMessage = "Waiting for a current checked page…";
  const isCustom = presentationKind(description.form) === "custom";
  const disabledReason = isCustom
    ? "Custom result presenters are not supported in the infoview preview yet"
    : !runtime
    ? "Infoview runtime manifest is missing; run setup-cast-demo.py and restart Lean."
    : (!matchesSelection || !page || !signal || aborted)
    ? unavailableMessage
    : null;

  const backend = React.useMemo(
    () => (disabledReason ? null : editorBackend(page, runtime, createRunWorker)),
    [disabledReason, runtime, page?.session, page?.signal, page?.snapshotRef, page?.uri, page?.version],
  );

  const consoleNode = React.createElement("div", {
    className: "lean-run",
    "data-lean-run-context": "infoview",
    "data-experiment": descriptionText,
  }, React.createElement(RunConsole, {
    description,
    backend,
    context: "infoview",
    instanceId: instanceRef.current,
    disabledReason,
    controllerRef,
  }));

  const sourceNode = collapsed
    ? React.createElement("details", { className: "lean-run-source" },
        React.createElement("summary", null, "View Lean implementation"),
        children)
    : children;

  return React.createElement("section", attributes ?? {}, sourceNode, consoleNode);
}
