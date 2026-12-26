import React from "react";
import { prepareRuntime } from "lean-vir";
import playback from "../../.vir/playback.json";
import consoleCss from "../lean-run.css";
import css from "./cast.css";
import VirShell from "__VIR_SHELL__";
import workerSource from "__RUN_WORKER__";
import katex from "__KATEX__";
import mathCss from "__KATEX_CSS__";
import { createMathComponent } from "verso-cast/katex";
import { createInfoviewWidget } from "verso-cast/infoview";
import { PreviewPanel } from "verso-cast/preview";
import { parseDescription } from "../contract.js";
import { singleFlight } from "../lifetime.js";
import { createRunUi } from "../ui.js";
import { editorBackend, decodeBase64 } from "./backend.js";

const RuntimeContext = React.createContext(null);
const MathFormula = createMathComponent(katex);
const { RunConsole } = createRunUi(React);

const CastWidget = createInfoviewWidget(VirShell, props =>
  React.createElement(PreviewPanel, {
    ...props,
    retryLabel: "Retry preview",
    pageErrorTitle: "Page has Lean errors — unaffected Run blocks stay runnable.",
  }));

// One shared module-lifetime Blob URL for the bundled worker script (never
// recreated per worker, so terminating workers needs no wrapper monkey-patch).
let workerBlobUrl = null;
function createRunWorker() {
  if (!workerBlobUrl) {
    workerBlobUrl = URL.createObjectURL(new Blob([workerSource], { type: "text/javascript" }));
  }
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

let infoviewInstance = 0;

export function RunPlacement({ page, matchesSelection, description }) {
  const runtime = React.useContext(RuntimeContext);
  const controllerRef = React.useRef(null);
  const instanceRef = React.useRef(null);
  if (!instanceRef.current) instanceRef.current = `lean-run-cast-${++infoviewInstance}`;

  const parsed = React.useMemo(() => parseDescription(description), [description]);
  const [aborted, setAborted] = React.useState(() => Boolean(page.signal?.aborted));

  React.useLayoutEffect(() => {
    const signal = page.signal;
    const isAborted = Boolean(signal?.aborted);
    setAborted(isAborted);
    if (!signal || isAborted) return;
    const onAbort = () => {
      controllerRef.current?.stop("idle");
      setAborted(true);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    return () => signal.removeEventListener("abort", onAbort);
  }, [page.signal]);

  const unavailableMessage = "Waiting for a current checked page…";
  const isCustom = parsed.form.presentation.kind === "custom";
  const disabledReason = isCustom
    ? "Custom result presenters are not supported in the infoview preview yet"
    : !runtime
    ? "Infoview runtime manifest is missing; run setup-cast-demo.py and restart Lean."
    : (!matchesSelection || !page.signal || aborted)
    ? unavailableMessage
    : null;

  const backend = React.useMemo(
    () => (disabledReason ? null : editorBackend(page, runtime, createRunWorker)),
    [disabledReason, runtime, page.session, page.signal, page.snapshotRef, page.uri, page.version],
  );

  return React.createElement("div", {
    className: "lean-run",
    "data-lean-run-context": "infoview",
    "data-experiment": description,
  }, React.createElement(RunConsole, {
    description: parsed,
    backend,
    context: "infoview",
    instanceId: instanceRef.current,
    disabledReason,
    controllerRef,
  }));
}

export default function Widget(props) {
  const manifest = props.runRuntimeManifest;
  const wasmPath = props.wasmPath;
  const runtime = React.useMemo(() => {
    if (!manifest || typeof manifest !== "object" || typeof wasmPath !== "string" || !wasmPath.length) {
      return null;
    }
    return {
      manifest,
      contentId: __RUN_RUNTIME_CONTENT_ID__,
      async openPlayback(wasmBytes, signal) {
        const runtime = await prepareRuntime({ wasmBytes, runtimeManifest: manifest,
          expectedRuntimeContentId: __RUN_RUNTIME_CONTENT_ID__, signal });
        return runtime.createProgram({
          irPackageSet: playback.packages.map(bytes => Uint8Array.from(bytes)),
          expectedExports: playback.expectedExports, signal,
        });
      },
      wasmFlight(session) { return wasmFlightFor(session, wasmPath); },
    };
  }, [manifest, wasmPath]);
  return React.createElement(RuntimeContext.Provider, { value: runtime },
    React.createElement("style", null, consoleCss),
    React.createElement("style", null, css),
    React.createElement("style", null, mathCss),
    React.createElement(CastWidget, { ...props, runPlacement: RunPlacement, mathComponent: MathFormula }));
}
