import React from "react";
import consoleCss from "../lean-run.css";
import css from "./cast.css";
import VirShell from "__VIR_SHELL__";
import workerSource from "__RUN_WORKER__";
import katex from "__KATEX__";
import mathCss from "__KATEX_CSS__";
import { createMathComponent } from "verso-cast/katex";
import { presentationKind } from "../contract.js";
import { Scope, singleFlight } from "../lifetime.js";
import { enhance } from "../renderer.js";
import { PageHost } from "./page.js";
import { editorBackend, decodeBase64 } from "./backend.js";

const RuntimeContext = React.createContext(null);
const MathFormula = createMathComponent(katex);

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

export function RunPlacement({ page, matchesSelection, description, controlsHtml }) {
  const runtime = React.useContext(RuntimeContext);
  const slot = React.useRef(null);

  // Keep DOM initialization scoped to the block's own markup so edits elsewhere
  // in the file preserve reader-typed input values.
  React.useLayoutEffect(() => {
    const element = slot.current;
    element.innerHTML = controlsHtml;
    element.dataset.experiment = description;
    const textarea = element.querySelector("textarea");
    if (textarea) textarea.value = JSON.parse(description).initialInput;
    return () => {
      element.replaceChildren();
      delete element.dataset.experiment;
      delete element.dataset.state;
      delete element.dataset.enhanced;
      delete element.dataset.instance;
      element.removeAttribute("data-stale");
    };
  }, [description, controlsHtml]);

  React.useLayoutEffect(() => {
    const element = slot.current;
    const disable = reason => {
      element.dataset.state = "disabled";
      element.removeAttribute("data-stale");
      for (const button of element.querySelectorAll("button")) button.disabled = true;
      const status = element.querySelector(".lean-run-status");
      if (status) status.textContent = reason;
      const output = element.querySelector(".lean-run-output");
      if (output) output.textContent = "";
      const note = element.querySelector(".lean-run-input-note");
      if (note) note.textContent = "";
    };
    const parsed = JSON.parse(description);
    if (presentationKind(parsed.form) === "custom") {
      disable("Custom result presenters are not supported in the infoview preview yet");
      return;
    }
    if (!runtime) {
      disable("Infoview runtime manifest is missing; run setup-cast-demo.py and restart Lean.");
      return;
    }
    const unavailableMessage = "Waiting for a current checked page…";
    if (!matchesSelection || !page.signal || page.signal.aborted) {
      disable(unavailableMessage);
      return;
    }
    const scope = new Scope(page.signal);
    scope.add(() => disable(unavailableMessage));
    try {
      const backend = editorBackend(page, runtime, createRunWorker);
      const owner = enhance(element, backend);
      if (owner) scope.add(() => owner.dispose());
    } catch (error) {
      scope.close();
      throw error;
    }
    return () => scope.close();
  }, [runtime, matchesSelection, page.signal, page.session, page.snapshotRef,
    page.uri, page.version, description, controlsHtml]);

  return React.createElement("div", {
    ref: slot,
    className: "lean-run",
    "data-lean-run-context": "infoview",
  });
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
      bytes(session, signal) { return wasmFlightFor(session, wasmPath).acquire(signal); },
      evict(session) { wasmFlights.get(session)?.get(wasmPath)?.evict(); },
    };
  }, [manifest, wasmPath]);
  return React.createElement(RuntimeContext.Provider, { value: runtime },
    React.createElement("style", null, consoleCss),
    React.createElement("style", null, css),
    React.createElement("style", null, mathCss),
    React.createElement(VirShell, {
      ...props,
      pageHost: PageHost,
      runPlacement: RunPlacement,
      mathComponent: MathFormula,
    }));
}
