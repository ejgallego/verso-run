import React from "react";
import { createRoot } from "react-dom/client";
import Widget from "../web/cast/widget.js";
import { peer } from "@cast-test/infoview-peer";
import { createVirRuntime } from "lean-vir";
import { createBrowserHostBindings } from "lean-vir/host-bindings";
import { createBrowserReactHostBindings } from "lean-vir/react-host-bindings";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const check = (value, message) => { if (!value) throw Error(message); };
const act = action => React.act(async () => { await action(); });
const until = async (predicate, timeout = 30000) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw Error("Timed out waiting for condition");
};

const toBase64 = bytes => {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
};

window.checkPlacement = async () => {
  const checks = [];
  const uri = "file:///CastEditorFixture.lean";
  const [wasmBytes, viewPackage, documentJson, contracts, runtimeManifest, greetPkg, doublePkg, countPkg] =
    await Promise.all([
      fetch("runtime.wasm").then(r => r.arrayBuffer()).then(b => new Uint8Array(b)),
      fetch("view.irpkg").then(r => r.arrayBuffer()).then(b => new Uint8Array(b)),
      fetch("document.json").then(r => r.text()),
      fetch("contracts.json").then(r => r.json()),
      fetch("runtime.json").then(r => r.json()),
      fetch("greet.irpkg").then(r => r.arrayBuffer()).then(b => new Uint8Array(b)),
      fetch("double.irpkg").then(r => r.arrayBuffer()).then(b => new Uint8Array(b)),
      fetch("count.irpkg").then(r => r.arrayBuffer()).then(b => new Uint8Array(b)),
    ]);
  const wasmBase64 = toBase64(wasmBytes);
  const corruptWasmBase64 = toBase64(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
  const packagesByDeclaration = {
    greet: toBase64(greetPkg),
    "LeanRunInfoview.double": toBase64(doublePkg),
    count: toBase64(countPkg),
  };

  const virRuntime = await createVirRuntime({
    wasmBytes,
    irPackageSet: [viewPackage],
    hostBindings: createBrowserHostBindings({ reactHostBindings: createBrowserReactHostBindings }),
  });
  globalThis.castPlacementView = virRuntime.call("VersoLeanRun.Cast.View");

  const fixture = {
    uri,
    version: 1,
    hasErrors: false,
    documentJson,
    sourceMapJson: '{"entries":[]}',
    reference: Object.freeze({ __rpcref: "page-1" }),
    wrongSignature: false,
    corruptWasm: false,
    badAssetReply: false,
    sorryDeclarations: new Set(),
    holdNextProgram: false,
    heldProgram: null,
    readAssetCalls: 0,
    programCalls: 0,
    docRequests: [],
  };

  peer.session = {
    call(method, params, options) {
      if (method === "Lean.Vir.Infoview.readAsset") {
        fixture.readAssetCalls++;
        if (fixture.badAssetReply) {
          return Promise.resolve({ path: "wrong/path.wasm", dataBase64: wasmBase64 });
        }
        return Promise.resolve({
          path: params.path,
          dataBase64: fixture.corruptWasm ? corruptWasmBase64 : wasmBase64,
        });
      }
      if (method === "VersoCast.Manual.Preview.Server.document") {
        const reply = {
          uri: fixture.uri,
          version: fixture.version,
          snapshotRef: fixture.reference,
          documentJson: fixture.documentJson,
          sourceMapJson: fixture.sourceMapJson,
          hasErrors: fixture.hasErrors,
        };
        fixture.docRequests.push({ signal: options.abortSignal, version: fixture.version });
        return Promise.resolve(reply);
      }
      if (method === "VersoLeanRun.Cast.Server.program") {
        fixture.programCalls++;
        check(params.snapshotRef === fixture.reference, "program RPC retains exact captured snapshotRef");
        if (fixture.sorryDeclarations.has(params.declaration)) {
          return Promise.reject({
            code: -32602,
            message: `Cannot run ${params.declaration}: it depends on sorry or an elaboration error`,
          });
        }
        const contract = contracts.find(row => row.description.declaration === params.declaration);
        check(contract, `known contract for ${params.declaration}`);
        const expectedExport = fixture.wrongSignature
          ? { args: [{ native: { type: { tag: "bool" } }, value: { tag: "boolean" } }],
              result: { native: { type: { tag: "bool" } }, value: { tag: "boolean" } }, effect: "pure" }
          : contract.expectedExport;
        const reply = {
          uri: fixture.uri,
          version: fixture.version,
          callable: contract.description.callable,
          expectedExport,
          packageBase64: packagesByDeclaration[params.declaration],
        };
        if (fixture.holdNextProgram) {
          fixture.holdNextProgram = false;
          return new Promise(resolve => {
            fixture.heldProgram = { resolve: () => resolve(reply), signal: options.abortSignal };
          });
        }
        return Promise.resolve(reply);
      }
      throw Error(`Unexpected RPC method: ${method}`);
    },
  };

  const workers = [];
  const NativeWorker = globalThis.Worker;
  globalThis.Worker = class extends NativeWorker {
    constructor(...args) {
      super(...args);
      this.states = [];
      this.addEventListener("message", event => this.states.push(event.data.state));
      workers.push(this);
    }
    terminate() {
      this.terminated = true;
      return super.terminate();
    }
  };

  const root = createRoot(document.getElementById("app"));
  const slots = () => [...document.querySelectorAll('[data-lean-run-context="infoview"]')];
  const submit = index => slots()[index].querySelector("form").requestSubmit();
  const runAndExpect = async (index, expectedText) => {
    submit(index);
    await until(() => slots()[index]?.dataset.state === "success");
    const actual = slots()[index].querySelector(".lean-run-output").textContent;
    check(actual === expectedText, `expected '${expectedText}', got '${actual}'`);
  };

  const editAndFinish = async ({ hasErrors = false, nextDoc = documentJson } = {}) => {
    await act(() => {
      fixture.version++;
      fixture.hasErrors = hasErrors;
      fixture.documentJson = nextDoc;
      fixture.reference = Object.freeze({ __rpcref: `page-${fixture.version}` });
      peer.notify("textDocument/didChange", {
        textDocument: { uri, version: fixture.version },
        contentChanges: [{ text: "edit" }],
      });
      check(workers.every(worker => worker.terminated),
        "edit invalidation terminates all owned workers synchronously before React cleanup");
    });
    await act(() => peer.notify("$/lean/fileProgress", {
      textDocument: { uri, version: fixture.version },
      processing: [],
    }));
    await until(() => {
      const container = document.querySelector("[data-cast-preview-current]");
      return container?.getAttribute("data-cast-preview-current") === "true";
    });
  };

  try {
    await act(() => root.render(React.createElement(React.StrictMode, null,
      React.createElement(Widget, { wasmPath: ".vir/infoview.wasm", runRuntimeManifest: runtimeManifest }))));
    await until(() => slots().length === 4 && slots().every(slot => !slot.querySelector('[type="submit"]').disabled));
    check(workers.length === 0, "checking never spawns workers");
    checks.push("StrictMode initial preview renders 4 enabled placements without spawning workers");

    // Malformed readAsset reply is rejected and not cached; corrupt Wasm fails integrity and evicts cache.
    fixture.badAssetReply = true;
    submit(0);
    await until(() => slots()[0].dataset.state === "failed");
    check(/Invalid infoview runtime asset reply/.test(slots()[0].querySelector(".lean-run-output").textContent),
      "malformed readAsset reply fails with clear diagnostic");
    fixture.badAssetReply = false;
    fixture.corruptWasm = true;
    submit(0);
    await until(() => slots()[0].dataset.state === "failed");
    const callsAfterCorrupt = fixture.readAssetCalls;
    fixture.corruptWasm = false;
    await runAndExpect(0, "Hello, Ada!");
    check(fixture.readAssetCalls === callsAfterCorrupt + 1,
      "integrity failure evicts cached Wasm so retry fetches fresh bytes");
    checks.push("malformed readAsset and corrupt Wasm evict cache so retry recovers");

    const callsAfterFirstGood = fixture.readAssetCalls;
    await runAndExpect(1, "42");
    await runAndExpect(2, "Hello, Grace!");
    check(fixture.readAssetCalls === callsAfterFirstGood,
      `readAsset cached across placements (expected ${callsAfterFirstGood}, got ${fixture.readAssetCalls})`);
    checks.push("real inline, anchored, and peer placements run through production module workers with cached Wasm");

    // Subsequent Run on an already-alive worker skips redundant program RPC.
    const programCallsBeforeRepeat = fixture.programCalls;
    slots()[0].querySelector("input").value = "Linus";
    await runAndExpect(0, "Hello, Linus!");
    check(fixture.programCalls === programCallsBeforeRepeat,
      "repeated Run on an alive worker does not re-issue program RPC");
    checks.push("repeated Run reuses alive worker without redundant RPC");

    // Long-running counter Stop terminates synchronous Wasm; peer stays callable.
    submit(3);
    await until(() => slots()[3].dataset.state === "running");
    const counterWorker = workers.at(-1);
    slots()[3].querySelector(".lean-run-stop").click();
    check(counterWorker.terminated && slots()[3].dataset.state === "stopped",
      "Stop terminates synchronous Wasm worker");
    await runAndExpect(0, "Hello, Linus!");
    checks.push("real long-running worker Stop preserves independent peer");

    // Pending acquisition Stop aborts RPC signal and suppresses late reply.
    fixture.holdNextProgram = true;
    submit(3);
    await until(() => Boolean(fixture.heldProgram));
    const workersBeforePendingStop = workers.length;
    slots()[3].querySelector(".lean-run-stop").click();
    check(fixture.heldProgram.signal.aborted, "Stop aborts pending program RPC signal");
    fixture.heldProgram.resolve();
    await new Promise(resolve => setTimeout(resolve, 50));
    check(workers.length === workersBeforePendingStop, "late RPC reply spawns no worker");
    checks.push("pending acquisition Stop aborts RPC and suppresses late worker creation");

    // Stale-version $/lean/fileProgress is ignored and cannot deadlock rapid edits.
    const supersededVersion = fixture.version;
    fixture.version++;
    fixture.reference = Object.freeze({ __rpcref: `page-${fixture.version}` });
    const docCallsBeforeRapidEdit = fixture.docRequests.length;
    await act(() => {
      peer.notify("textDocument/didChange", {
        textDocument: { uri, version: fixture.version },
        contentChanges: [{ text: "rapid edit" }],
      });
    });
    await act(() => {
      peer.notify("$/lean/fileProgress", {
        textDocument: { uri, version: supersededVersion },
        processing: [],
      });
    });
    await new Promise(resolve => setTimeout(resolve, 40));
    check(fixture.docRequests.length === docCallsBeforeRapidEdit,
      "stale-version fileProgress must not trigger premature document request");
    check(slots().every(slot => slot.querySelector('[type="submit"]').disabled),
      "controls stay disabled while waiting for current version");
    await act(() => {
      peer.notify("$/lean/fileProgress", {
        textDocument: { uri, version: fixture.version },
        processing: [],
      });
    });
    await until(() => slots().every(slot => !slot.querySelector('[type="submit"]').disabled));
    check(slots()[0].querySelector("input").value === "Linus",
      "unrelated edit preserves reader-typed input when block markup is unchanged");
    await runAndExpect(0, "Hello, Linus!");
    checks.push("stale-version fileProgress ignored; edit invalidation preserves typed input and recovers");

    // didClose stays closed across cursor movement (serverStopped undefined); didOpen revives.
    await act(() => {
      peer.notify("textDocument/didClose", { textDocument: { uri } });
    });
    check(workers.every(worker => worker.terminated), "didClose terminates all workers");
    check(slots().every(slot => slot.querySelector('[type="submit"]').disabled), "didClose disables controls");
    const docRequestsAfterClose = fixture.docRequests.length;
    await act(() => {
      peer.notify("stopped", undefined);
    });
    await new Promise(resolve => setTimeout(resolve, 40));
    check(fixture.docRequests.length === docRequestsAfterClose,
      "cursor movement (serverStopped undefined) must not revive a closed document");
    check(slots().every(slot => slot.querySelector('[type="submit"]').disabled),
      "controls stay disabled while closed");
    await act(() => {
      fixture.version++;
      fixture.reference = Object.freeze({ __rpcref: `page-${fixture.version}` });
      peer.notify("textDocument/didOpen", { textDocument: { uri, version: fixture.version } });
    });
    await until(() => slots().every(slot => !slot.querySelector('[type="submit"]').disabled));
    await runAndExpect(1, "42");
    checks.push("didClose stays retired across cursor movement and didOpen cleanly revives");

    // Per-entry soundness: page-level hasErrors shows a subtle header notice while
    // unaffected sound Run blocks stay runnable and broken/sorry entries fail cleanly.
    // Also verify PR #25 stale marking works inside Cast and clears on page edits.
    await runAndExpect(0, "Hello, Linus!");
    const slot0Input = slots()[0].querySelector("input");
    slot0Input.value = "Linus edited";
    slot0Input.dispatchEvent(new Event("input", { bubbles: true }));
    check(slots()[0].hasAttribute("data-stale"),
      "editing input after Run marks Cast output stale");
    check(slots()[0].querySelector(".lean-run-status").textContent === "Edited — Run to update",
      "stale Cast placement reports Edited status");
    slot0Input.value = "Linus";
    slot0Input.dispatchEvent(new Event("input", { bubbles: true }));
    check(!slots()[0].hasAttribute("data-stale"),
      "restoring input clears stale marker");
    slot0Input.value = "Linus edited";
    slot0Input.dispatchEvent(new Event("input", { bubbles: true }));
    check(slots()[0].hasAttribute("data-stale"), "precondition: slot 0 is stale before page edit");
    fixture.sorryDeclarations.add("greet");
    await editAndFinish({ hasErrors: true });
    check(!slots()[0].hasAttribute("data-stale"),
      "page rebind clears stale marker cleanly");
    const container = document.querySelector("[data-cast-preview-current]");
    const headerStatus = document.querySelector('[data-cast-preview-shell] [role="status"]');
    check(container.getAttribute("data-cast-page-errors") === "true",
      "page with errors sets data-cast-page-errors on the preview section");
    check(headerStatus.textContent === "Page has Lean errors",
      `preview header shows concise error notice, got '${headerStatus.textContent}'`);
    check(/unaffected Run blocks stay runnable/.test(headerStatus.getAttribute("title") || ""),
      "preview header tooltip explains unaffected Run blocks stay runnable");
    check(slots().every(slot => !slot.querySelector('[type="submit"]').disabled),
      "hasErrors keeps Run controls enabled for per-entry admission");
    await runAndExpect(1, "42");
    const workersBeforeBroken = workers.length;
    submit(0);
    await until(() => slots()[0].dataset.state === "failed");
    check(/sorry or an elaboration error/.test(slots()[0].querySelector(".lean-run-output").textContent),
      "broken/sorry entry reports clear per-entry refusal");
    check(workers.length === workersBeforeBroken, "refused sorry entry spawns no worker");
    fixture.sorryDeclarations.clear();
    await editAndFinish({ hasErrors: false });
    check(container.getAttribute("data-cast-page-errors") === null,
      "clearing page errors removes data-cast-page-errors");
    check(headerStatus.textContent === "",
      "clearing page errors clears header notice");
    slot0Input.value = "Linus";
    await runAndExpect(0, "Hello, Linus!");
    checks.push("per-entry soundness keeps sound blocks runnable alongside page errors, refuses sorry entries, and handles stale state cleanly");

    // Non-scalar presentation is disabled up front; collapsed := true renders <details>.
    const variantDoc = documentJson
      .replace('"presentation":{"kind":"text"}', '"presentation":{"kind":"html"}')
      .replace('"collapsed":false', '"collapsed":true');
    check(variantDoc !== documentJson, "fixture contains scalar and collapsed tags to replace");
    const workersBeforeNonScalar = workers.length;
    await editAndFinish({ nextDoc: variantDoc });
    check(slots()[0].querySelector('[type="submit"]').disabled, "non-scalar placement disabled up front");
    check(/scalar/i.test(slots()[0].querySelector(".lean-run-status").textContent),
      "non-scalar placement explains limitation");
    check(workers.length === workersBeforeNonScalar, "non-scalar placement spawns no worker");
    check(document.querySelector("details.lean-run-source > summary")?.textContent === "View Lean implementation",
      "collapsed := true renders source inside <details class='lean-run-source'>");
    await editAndFinish({ nextDoc: documentJson });
    checks.push("non-scalar placement is disabled up front and collapsed := true renders <details>");

    // Independent signature mismatch fails before execution and explicit retry succeeds.
    fixture.wrongSignature = true;
    submit(0);
    await until(() => slots()[0].dataset.state === "failed");
    const diagnostic = slots()[0].querySelector(".lean-run-output").textContent;
    check(/Could not run/.test(diagnostic) && /signature|contract|export|mismatch/i.test(diagnostic),
      `signature mismatch produces clear diagnostic: ${diagnostic}`);
    check(workers.at(-1).terminated && !workers.at(-1).states.includes("running"),
      "mismatched callable rejected before execution");
    fixture.wrongSignature = false;
    await runAndExpect(0, "Hello, Ada!");
    checks.push("independent signature refusal fails cleanly and retry succeeds");

    // VersoCast cursor-following, debug timing panel, and highlight-changes controls.
    fixture.sourceMapJson = JSON.stringify({
      entries: [{ path: "part-root-block-0", range: { start: { line: 0, character: 0 }, end: { line: 10, character: 0 } } }],
    });
    await editAndFinish({ nextDoc: documentJson });
    const headerCheckboxes = [...document.querySelectorAll('[data-cast-preview-shell] input[type="checkbox"]')];
    check(headerCheckboxes.length === 2, "header renders Debug and Follow cursor toggles");
    const [debugToggle, followToggle] = headerCheckboxes;
    check(!debugToggle.checked && followToggle.checked, "Follow cursor defaults on and Debug defaults off");
    await until(() => Boolean(document.querySelector("article .vir-verso-block-focused")));
    await act(() => { followToggle.click(); });
    check(!document.querySelector("article .vir-verso-block-focused"), "unchecking Follow cursor clears focus outline");
    await act(() => { followToggle.click(); });
    await until(() => Boolean(document.querySelector("article .vir-verso-block-focused")));
    await act(() => { debugToggle.click(); });
    const debugBox = document.querySelector("[data-cast-debug]");
    check(debugBox && debugBox.textContent.includes("Highlight changes"), "Debug reveals Highlight changes toggle");
    check(debugBox.textContent.includes("Last edit") || debugBox.textContent.includes("Refresh"),
      "Debug renders VersoCast timing panel");
    await act(() => { debugToggle.click(); });
    fixture.sourceMapJson = '{"entries":[]}';
    checks.push("VersoCast cursor following, Highlight changes, and debug timing panel work end-to-end");
  } finally {
    await act(() => root.unmount());
    globalThis.Worker = NativeWorker;
    virRuntime.dispose();
  }
  check(workers.every(worker => worker.terminated), "unmount terminates all owned workers");
  check(peer.subscriptions === 0, "unmount releases all native editor subscriptions");
  checks.push("unmount releases all workers and native subscriptions");
  return checks;
};
