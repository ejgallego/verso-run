import React from "react";
import consoleCss from "../lean-run.css";
import css from "./cast.css";
import VirShell, { acquireRuntimeWasm, prepareRuntime } from "__VIR_SHELL__";
import workerSource from "__RUN_WORKER__";
import katex from "__KATEX__";
import mathCss from "__KATEX_CSS__";
import { createMathComponent } from "verso-cast/katex";
import { createInfoviewWidget } from "verso-cast/infoview";
import { PreviewPanel } from "verso-cast/preview";
import { hasPlaybackExports, parseDescription } from "../contract.js";
import { createControllerOwner } from "../live.js";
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

// Each widget configuration keeps one verified module per editor session.
// The preparation never retains the RPC buffer or an instantiated model.
function sessionRuntime(rpcSession, wasmPath, expectedRuntimeContentId, manifest) {
  const preparation = singleFlight(async signal => {
    try {
      const { wasmBytes, runtimeManifest } = await acquireRuntimeWasm({
        rpcSession, signal, ...(wasmPath ? { wasmPath } : { expectedRuntimeContentId }),
      });
      return await prepareRuntime({
        wasmBytes, runtimeManifest: runtimeManifest ?? manifest, expectedRuntimeContentId, signal,
      });
    } catch (cause) {
      signal.throwIfAborted();
      throw new Error("Could not load the Lean runtime. Choose Run to retry. If this persists, restart the Lean server.", { cause });
    }
  }, {
    timeoutMs: 15000,
    timeoutMessage: "Infoview runtime loading timed out. Choose Run to retry.",
  });
  return {
    controllerOwner: createControllerOwner(),
    expectedRuntimeContentId,
    preparation,
    async openPlayback(runtime, signal) {
      const flight = playbackFlightFor(rpcSession);
      const playback = await flight.acquire(signal);
      try {
        return await runtime.createProgram({
          irPackageSet: playback.packages, expectedExports: playback.expectedExports, signal,
        });
      } catch (error) {
        if (!signal?.aborted && flight.value === playback) flight.evict();
        throw error;
      }
    },
  };
}

const playbackFlights = new WeakMap();
function playbackFlightFor(session) {
  let flight = playbackFlights.get(session);
  if (!flight) {
    flight = singleFlight(async signal => {
      const reply = await session.call("VersoLeanRun.Cast.Server.playback", {}, { abortSignal: signal });
      if (!reply || typeof reply !== "object" ||
          !hasPlaybackExports(reply.expectedExports) ||
          !Array.isArray(reply.packagesBase64) || !reply.packagesBase64.length ||
          !reply.packagesBase64.every(item => typeof item === "string" && item.length > 0)) {
        throw new Error("Invalid infoview playback controller reply");
      }
      return {
        expectedExports: reply.expectedExports,
        packages: reply.packagesBase64.map(decodeBase64),
      };
    }, {
      timeoutMs: 15000,
      timeoutMessage: "Infoview playback loading timed out. Choose Run to retry.",
    });
    playbackFlights.set(session, flight);
  }
  return flight;
}

let infoviewInstance = 0;

export function RunPlacement({ page, matchesSelection, description }) {
  const runtime = React.useContext(RuntimeContext)?.(page.session);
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
    ? "Infoview runtime manifest is missing; run lake build VersoLeanRunCastSetup (or lake run setup-cast) and restart Lean."
    : (!matchesSelection || !page.signal || aborted)
    ? unavailableMessage
    : null;

  React.useLayoutEffect(() => runtime?.controllerOwner.retain(), [runtime]);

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
  const hasManifest = manifest !== null && typeof manifest === "object" && !Array.isArray(manifest);
  const expectedContentId = props.expectedRuntimeContentId;
  const wasmPath = props.wasmPath === undefined ? "" : props.wasmPath;
  // Cursor updates decode fresh props. Embedded reads supply their own verified
  // manifest. Only a project asset depends on the widget's full descriptor.
  const assetKey = wasmPath && hasManifest ? JSON.stringify(manifest) : null;
  const runtime = React.useMemo(() => {
    if (!hasManifest ||
        typeof expectedContentId !== "string" || !/^[0-9a-f]{64}$/.test(expectedContentId) ||
        typeof wasmPath !== "string") {
      return null;
    }
    const assetManifest = assetKey === null ? null : JSON.parse(assetKey);
    const sessions = new WeakMap();
    return session => {
      if (!sessions.has(session)) {
        sessions.set(session, sessionRuntime(session, wasmPath, expectedContentId, assetManifest));
      }
      return sessions.get(session);
    };
  }, [hasManifest, assetKey, expectedContentId, wasmPath]);
  return React.createElement(RuntimeContext.Provider, { value: runtime },
    React.createElement("style", null, consoleCss),
    React.createElement("style", null, css),
    React.createElement("style", null, mathCss),
    React.createElement(CastWidget, { ...props, runPlacement: RunPlacement, mathComponent: MathFormula }));
}
