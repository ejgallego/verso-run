// One worker owns one VIR program. Terminating this worker cancels synchronous calls.
import { decodeInput, validateTarget, formatPublishedResult, parseForm, sameForm, hasSession } from "./contract.js";
import { errorPhase, formatError } from "./lifetime.js";
import { normalizeResult, defaultNormalizeResult } from "./result.js";

function diagnostic(error, phase, declaration, cleanupError) {
  const parts = [formatError(error)];
  if (cleanupError !== undefined) parts.push("Cleanup: " + formatError(cleanupError));
  const reason = parts.join(": ");
  const help = phase
    ? "This example's execution resources could not be loaded or verified. Try Run again; if it still fails, contact the document author."
    : "Try Run again; if it still fails, contact the document author.";
  return `Could not run ${declaration}. ${help}\nDetails: ${reason}`;
}

// Opt in only when each result gives the worker exclusive ownership of its
// pixels. VIR's readWasmBytes copies out of Wasm on each lift, even on reuse.
export function workerHandler(openProgram, { ownsCanvasPixels = false } = {}) {
  let program = null;
  let description = null;
  let creating = false;
  let session = null;
  let controls = null;
  let displayFinished = false;
  let normalizing = false;
  let resultModule = null;
  // Opening reports its progress to the host, which shows it and restarts its
  // stall deadline on every report.
  const open = async (data, form) => {
    if (!data.programRequest) throw new Error("Missing worker program request");
    description = { ...data.description, form };
    resultModule = data.programRequest.resultModule ?? null;
    creating = true;
    const progress = (phase, loaded = 0, total = null) =>
      postMessage({ requestId: data.requestId, state: "progress", phase, loaded, total });
    progress("open");
    // Cancellation inside a dedicated worker happens via worker.terminate().
    program = await openProgram(data.programRequest, description, undefined, progress);
    creating = false;
  };
  return async ({ data }) => {
    const { requestId } = data;
    try {
      if (!["open", "invoke", "advance", "dispatch"].includes(data.operation) || creating || normalizing) {
        throw new Error("Invalid or overlapping worker request");
      }
      const form = parseForm(data.description.form);
      if (data.operation === "open") {
        if (program) throw new Error("The worker program is already open");
        await open(data, form);
        postMessage({ requestId, state: "opened" });
        return;
      }
      const argument = data.operation === "invoke" ? decodeInput(form.input.kind, data.input) : undefined;
      if (!program) {
        if (data.operation !== "invoke") throw new Error("No live session to advance");
        await open(data, form);
      }
      if (description.declaration !== data.description.declaration ||
          !sameForm(description.form, form) ||
          description.callable !== data.description.callable ||
          (data.programRequest && resultModule !== (data.programRequest.resultModule ?? null))) {
        throw new Error("Worker experiment identity changed");
      }
      const kind = form.presentation.kind;
      const display = kind === "display";
      let result;
      // Lean freezes terminal frames. A late request cannot supply a new
      // accepted target for a frame that the model will never update.
      if (displayFinished) throw new Error("Display session finished. Restart requires a fresh worker");
      if (data.operation === "dispatch") {
        if (!display || !session) throw new Error("No display session for this event");
        validateTarget(data.input, controls);
        result = session.dispatch(data.input);
        // Keep the accepted snapshot with its frames, including later advances.
        controls = controls.map((control, i) => ({ ...control, value: data.input[i] }));
      } else if (data.operation === "advance") {
        if (!session || typeof session.advance !== "function") throw new Error("No live session to advance");
        result = session.advance();
      } else {
        // Reinitialisation gets a fresh worker: no retired callback accumulates.
        if (session) throw new Error("Restart requires a fresh worker");
        // Only invoke leaves the loading state. The host already announced
        // advancing when it accepted a Step or an edit.
        postMessage({ requestId, state: "running" });
        result = program.call(description.callable, argument);
        if (hasSession(form)) {
          session = display ? result?.session : result;
          if (typeof session?.advance !== "function" ||
              (display && typeof session.dispatch !== "function")) throw new Error("Lean returned an invalid live session");
          if (display) controls = result.controls;
          result = session.initial;
        }
      }
      // Only observations and control data leave the worker. Never clone the callbacks.
      if (display) {
        displayFinished = result.demand === "done" || result.demand === "error";
        result = { frame: result.frame, demand: result.demand, controls };
      }
      if (kind === "custom") {
        normalizing = true;
        const packet = resultModule
          ? await normalizeResult(resultModule, result, description)
          : defaultNormalizeResult(result);
        normalizing = false;
        postMessage({ requestId, state: "success", result: packet.result }, packet.transfer);
      } else if (kind === "canvas" || (display && form.presentation.frame === "canvas")) {
        normalizing = true;
        const { validateCanvasView } = await import("./canvas-contract.js");
        let formatted = display
          ? formatPublishedResult(form, result, validateCanvasView)
          : validateCanvasView(result);
        const canvas = display ? formatted.frame.content : formatted;
        normalizing = false;
        const transfer = [];
        if (canvas.pixels.kind === "some") {
          let bytes = canvas.pixels.value;
          // A borrowed view can be reused by its provider. Never transfer its
          // backing store or unrelated bytes outside a subview.
          if (!ownsCanvasPixels || bytes.byteOffset !== 0 || bytes.byteLength !== bytes.buffer.byteLength) {
            bytes = new Uint8Array(bytes);
            const snapshot = { ...canvas, pixels: { kind: "some", value: bytes } };
            formatted = display
              ? { ...formatted, frame: { ...formatted.frame, content: snapshot } }
              : snapshot;
          }
          transfer.push(bytes.buffer);
        }
        postMessage({ requestId, state: "success", result: formatted }, transfer);
      } else if (kind === "scene3d") {
        normalizing = true;
        const { validateScene3DView } = await import("./scene3d-contract.js");
        const formatted = validateScene3DView(result);
        normalizing = false;
        const transfer = [];
        const seen = new Set();
        const own = bytes => {
          if (bytes.byteLength === 0) return bytes;
          if (bytes.byteOffset !== 0 || bytes.byteLength !== bytes.buffer.byteLength || seen.has(bytes.buffer)) {
            bytes = bytes.slice();
          }
          seen.add(bytes.buffer);
          transfer.push(bytes.buffer);
          return bytes;
        };
        for (const mesh of formatted.meshes) {
          mesh.positions = own(mesh.positions);
          mesh.normals = own(mesh.normals);
          mesh.colors = own(mesh.colors);
          mesh.indices = own(mesh.indices);
        }
        for (const line of formatted.lines) {
          line.positions = own(line.positions);
          line.colors = own(line.colors);
        }
        for (const cloud of formatted.points) {
          cloud.positions = own(cloud.positions);
          cloud.colors = own(cloud.colors);
        }
        postMessage({ requestId, state: "success", result: formatted }, transfer);
      } else {
        postMessage({ requestId, state: "success", result: formatPublishedResult(form, result) });
      }
    } catch (error) {
      creating = false;
      normalizing = false;
      let cleanupError;
      try { program?.dispose(); } catch (cleanup) { cleanupError = cleanup; }
      program = null;
      session = null;
      controls = null;
      displayFinished = false;
      const phase = errorPhase(error);
      postMessage({
        requestId,
        state: "failed",
        phase,
        error: diagnostic(error, phase, data.description?.declaration ?? "this example", cleanupError),
      });
    }
  };
}
