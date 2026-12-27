import React from "react";
import consoleCss from "../lean-run.css";
import css from "./cast.css";
import VirShell, { prepareRuntime } from "__VIR_SHELL__";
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

const wasmFlights = new WeakMap();
function wasmFlightFor(session, wasmPath, expectedContentId) {
  let byKey = wasmFlights.get(session);
  if (!byKey) {
    byKey = new Map();
    wasmFlights.set(session, byKey);
  }
  const key = `${expectedContentId}:${wasmPath}`;
  let flight = byKey.get(key);
  if (!flight) {
    flight = singleFlight(async signal => {
      if (wasmPath === "") {
        const reply = await session.call("Lean.Vir.Infoview.readRuntime", {}, { abortSignal: signal });
        if (!reply || typeof reply !== "object" ||
            typeof reply.contentId !== "string" || !/^[0-9a-f]{64}$/.test(reply.contentId) ||
            !reply.descriptor || typeof reply.descriptor !== "object" ||
            typeof reply.wasmBase64 !== "string" || !reply.wasmBase64.length) {
          throw new Error("Invalid infoview embedded runtime reply");
        }
        if (reply.contentId !== expectedContentId) {
          const error = new Error(
            `Infoview embedded runtime mismatch (expected ${expectedContentId}, got ${reply.contentId}); restart the Lean server.`);
          error.phase = "integrity";
          throw error;
        }
        return decodeBase64(reply.wasmBase64);
      }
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
    byKey.set(key, flight);
  }
  return flight;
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
    ? "Infoview runtime manifest is missing; run lake build VersoLeanRunCastSetup (or lake run setup-cast) and restart Lean."
    : (!matchesSelection || !page.signal || aborted)
    ? unavailableMessage
    : null;

  const owner = runtime?.controllerFor(page.session);
  React.useLayoutEffect(() => owner?.retain(), [owner]);

  const backend = React.useMemo(
    () => (disabledReason ? null : editorBackend(page, runtime, createRunWorker, owner)),
    [disabledReason, runtime, owner, page.session, page.signal, page.snapshotRef, page.uri, page.version],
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
  const expectedContentId = props.expectedRuntimeContentId;
  const wasmPath = props.wasmPath === undefined ? "" : props.wasmPath;
  const runtime = React.useMemo(() => {
    if (!manifest || typeof manifest !== "object" ||
        typeof expectedContentId !== "string" || !/^[0-9a-f]{64}$/.test(expectedContentId) ||
        typeof wasmPath !== "string") {
      return null;
    }
    const owners = new WeakMap();
    return {
      controllerFor(session) {
        if (!owners.has(session)) owners.set(session, createControllerOwner());
        return owners.get(session);
      },
      manifest,
      contentId: expectedContentId,
      async openPlayback(session, wasmBytes, signal) {
        const flight = playbackFlightFor(session);
        const playback = await flight.acquire(signal);
        const runtime = await prepareRuntime({ wasmBytes, runtimeManifest: manifest,
          expectedRuntimeContentId: expectedContentId, signal });
        try {
          return await runtime.createProgram({
            irPackageSet: playback.packages.map(bytes => Uint8Array.from(bytes)),
            expectedExports: playback.expectedExports, signal,
          });
        } catch (error) {
          if (!signal?.aborted && flight.value === playback) flight.evict();
          throw error;
        }
      },
      wasmFlight(session) { return wasmFlightFor(session, wasmPath, expectedContentId); },
    };
  }, [manifest, expectedContentId, wasmPath]);
  return React.createElement(RuntimeContext.Provider, { value: runtime },
    React.createElement("style", null, consoleCss),
    React.createElement("style", null, css),
    React.createElement("style", null, mathCss),
    React.createElement(CastWidget, { ...props, runPlacement: RunPlacement, mathComponent: MathFormula }));
}
