import { documentFields } from "./cast-document.mjs";
import React from "react";
import { createRoot } from "react-dom/client";
import { RunPlacement, RunRuntimeProvider } from "../web/cast/placement.js";
import Widget from "../web/cast/widget.js";
import { EditorContext, peer } from "@cast-test/infoview-peer";
import { createVirRuntime, prepareRuntime } from "lean-vir";
import { createBrowserHostBindings } from "lean-vir/host-bindings";
import { createBrowserReactHostBindings } from "lean-vir/react-host-bindings";

const check = (value, message) => { if (!value) throw Error(message); };
const act = async action => {
  const prev = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  try {
    return await React.act(async () => { await action(); });
  } finally {
    globalThis.IS_REACT_ACT_ENVIRONMENT = prev;
  }
};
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
  const [wasmBytes, viewPackage, documentJson, contracts, richDocumentJson, richContracts,
    runtimeManifest, playbackReply, greetPkg, doublePkg, countPkg,
    htmlCardPkg, chainDiagramPkg, stackViewPkg, lifeViewPkg, gradientCanvasPkg, torusScenePkg] =
    await Promise.all([
      fetch("runtime.wasm").then(r => r.arrayBuffer()).then(b => new Uint8Array(b)),
      fetch("view.irpkg").then(r => r.arrayBuffer()).then(b => new Uint8Array(b)),
      fetch("document.json").then(r => r.text()),
      fetch("contracts.json").then(r => r.json()),
      fetch("rich-document.json").then(r => r.text()),
      fetch("rich-contracts.json").then(r => r.json()),
      fetch("runtime.json").then(r => r.json()),
      fetch("playback.json").then(r => r.json()),
      fetch("greet.irpkg").then(r => r.arrayBuffer()).then(b => new Uint8Array(b)),
      fetch("double.irpkg").then(r => r.arrayBuffer()).then(b => new Uint8Array(b)),
      fetch("count.irpkg").then(r => r.arrayBuffer()).then(b => new Uint8Array(b)),
      fetch("htmlCard.irpkg").then(r => r.arrayBuffer()).then(b => new Uint8Array(b)),
      fetch("chainDiagram.irpkg").then(r => r.arrayBuffer()).then(b => new Uint8Array(b)),
      fetch("stackView.irpkg").then(r => r.arrayBuffer()).then(b => new Uint8Array(b)),
      fetch("lifeView.irpkg").then(r => r.arrayBuffer()).then(b => new Uint8Array(b)),
      fetch("gradientCanvas.irpkg").then(r => r.arrayBuffer()).then(b => new Uint8Array(b)),
      fetch("torusScene.irpkg").then(r => r.arrayBuffer()).then(b => new Uint8Array(b)),
    ]);
  const allContracts = [...contracts, ...richContracts];
  const wasmBase64 = toBase64(wasmBytes);
  const corruptWasmBase64 = toBase64(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
  const packagesByDeclaration = {
    greet: toBase64(greetPkg),
    "LeanRunInfoview.double": toBase64(doublePkg),
    count: toBase64(countPkg),
    htmlCard: toBase64(htmlCardPkg),
    chainDiagram: toBase64(chainDiagramPkg),
    "LeanRunSequence.Examples.stackView": toBase64(stackViewPkg),
    "LeanRunSequence.Life.lifeView": toBase64(lifeViewPkg),
    "LeanRunRendered.Examples.gradientCanvas": toBase64(gradientCanvasPkg),
    "LeanRunRendered.Examples.torusScene": toBase64(torusScenePkg),
  };

  const virRuntime = await createVirRuntime({
    wasmBytes,
    irPackageSet: [viewPackage],
    hostBindings: createBrowserHostBindings({ reactHostBindings: createBrowserReactHostBindings }),
  });
  const View = virRuntime.call("VersoLeanRun.Cast.View");
  let failCounter = true;
  function FaultInjection(props) {
    if (failCounter && JSON.parse(props.description).declaration === "count") {
      throw new Error("Injected counter error");
    }
    return React.createElement(RunPlacement, props);
  }
  globalThis.castPlacementView = props => {
    check(props.runPlacement === RunPlacement, "standalone host supplies the reusable placement");
    return React.createElement(View, { ...props, runPlacement: FaultInjection });
  };

  const fixture = {
    uri,
    version: 1,
    hasErrors: false,
    documentJson,
    sourceEntries: [],
    reference: Object.freeze({ __rpcref: "page-1" }),
    wrongSignature: false,
    wrongWorkerRuntime: false,
    corruptWasm: false,
    badAssetReply: false,
    badRuntimeReply: false,
    mismatchedRuntimeContentId: false,
    badPlaybackReply: false,
    playbackExports: playbackReply.expectedExports,
    corruptPlayback: false,
    sorryDeclarations: new Set(),
    holdNextProgram: false,
    heldProgram: null,
    readRuntimeCalls: 0,
    readAssetCalls: 0,
    playbackCalls: 0,
    programCalls: 0,
    docRequests: [],
  };

  peer.session = {
    call(method, params, options) {
      if (method === "Lean.Vir.Infoview.readRuntime") {
        fixture.readRuntimeCalls++;
        if (fixture.badRuntimeReply) {
          return Promise.resolve({ contentId: "not-hex", descriptor: null, wasmBase64: "" });
        }
        return Promise.resolve({
          contentId: fixture.mismatchedRuntimeContentId ? "0".repeat(64) : runtimeManifest.contentId,
          descriptor: runtimeManifest.descriptor,
          wasmBase64: fixture.corruptWasm ? corruptWasmBase64 : wasmBase64,
        });
      }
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
      if (method === "VersoLeanRun.Cast.Server.playback") {
        fixture.playbackCalls++;
        if (fixture.badPlaybackReply) {
          return Promise.resolve({ expectedExports: null, packagesBase64: [] });
        }
        if (fixture.corruptPlayback) {
          return Promise.resolve({
            expectedExports: playbackReply.expectedExports,
            packagesBase64: [toBase64(new Uint8Array([1, 2, 3, 4]))],
          });
        }
        return Promise.resolve({ ...playbackReply, expectedExports: fixture.playbackExports });
      }
      if (method === "VersoCast.Manual.Preview.Server.document") {
        const reply = {
          uri: fixture.uri,
          version: fixture.replyVersion ?? fixture.version,
          snapshotRef: fixture.reference,
          ...documentFields(fixture.documentJson, fixture.sourceEntries),
          hasErrors: fixture.hasErrors,
        };
        fixture.docRequests.push({ signal: options.abortSignal, version: fixture.version, expected: params.expectedVersion });
        if (fixture.holdDocument) return fixture.holdDocument.then(() => reply);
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
        const contract = allContracts.find(row => row.description.declaration === params.declaration);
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
    postMessage(data, ...rest) {
      if (data.operation === "open") {
        const request = data.programRequest;
        if (fixture.wrongWorkerRuntime) request.expectedRuntimeContentId = "0".repeat(64);
        this.module = request.preparedRuntime?.module;
        check(this.module instanceof WebAssembly.Module &&
          !("wasmBytes" in request) && !("runtimeManifest" in request),
          "the worker receives only the prepared runtime snapshot and program inputs");
      }
      return super.postMessage(data, ...rest);
    }
    terminate() {
      this.terminated = true;
      return super.terminate();
    }
  };

  const caught = [];
  const root = createRoot(document.getElementById("app"), { onCaughtError: error => caught.push(error) });
  const slots = () => [...document.querySelectorAll('[data-lean-run-context="infoview"]')];
  const submit = index => slots()[index].querySelector("form").requestSubmit();
  const runAndExpect = async (index, expectedText) => {
    submit(index);
    await until(() => slots()[index]?.dataset.state === "success");
    const actual = slots()[index].querySelector(".lean-run-output").textContent;
    check(actual === expectedText, `expected '${expectedText}', got '${actual}'`);
  };

  const progress = processing => act(() => peer.notify("$/lean/fileProgress", {
    textDocument: { uri, version: fixture.version }, processing,
  }));

  const editAndFinish = async ({ hasErrors = false, nextDoc = documentJson, restart = false } = {}) => {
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
    if (restart) {
      // The server can resume processing before the first page request completes.
      let release;
      fixture.holdDocument = new Promise(resolve => { release = resolve; });
      await act(() => peer.notify("restarted", {}));
      await until(() => fixture.docRequests.at(-1)?.version === fixture.version);
      const pending = fixture.docRequests.at(-1);
      await progress([{}]);
      check(pending.signal.aborted, "resumed processing cancels the pending preview");
      fixture.holdDocument = null;
      release();
    }
    await progress([]);
    await until(() => {
      const container = document.querySelector("[data-cast-preview-current]");
      return container?.getAttribute("data-cast-preview-current") === "true";
    });
  };

  const revealed = [];
  const editor = {
    events: { serverStopped: "stopped", serverRestarted: "restarted" },
    async revealLocation(location) { revealed.push(location); },
  };
  let cursorLine = 5;
  const mount = (generation, wasmPath = "", expectedRuntimeContentId = runtimeManifest.contentId,
    manifest = wasmPath ? runtimeManifest : null) => act(() => root.render(React.createElement(React.StrictMode, null,
    React.createElement(EditorContext.Provider, { value: editor },
      React.createElement(Widget, {
        // The Infoview decodes fresh JSON props when the cursor moves.
        pos: { uri, line: cursorLine, character: 0 }, generation, wasmPath,
        expectedRuntimeContentId, runRuntimeManifest: structuredClone(manifest),
      })))));
  const moveCursor = (wasmPath = "") => {
    cursorLine++;
    return mount(1, wasmPath);
  };

  try {
    await mount(1);
    const fault = '[data-verso-kind="host-error"]';
    await until(() => document.querySelector(fault));
    check(caught.length === 1 && caught[0].message === "Injected counter error" &&
      slots().length === 3 && [...document.querySelectorAll("pre code.hl.lean")].some(
        source => source.textContent.includes("public def count")), "failed controls leave source and siblings visible");
    failCounter = false;
    await act(() => document.querySelector(fault + " button").click());
    checks.push("a failed placement keeps its highlighted source and siblings visible and retries locally");
    await until(() => slots().length === 4 && slots().every(slot => !slot.querySelector('[type="submit"]').disabled));
    check(workers.length === 0, "checking never spawns workers");
    checks.push("StrictMode initial preview renders 4 enabled placements without spawning workers");

    const narrow = slots()[0];
    narrow.style.width = "21rem";
    narrow.style.overflowWrap = "anywhere";
    const [run, stop] = narrow.querySelectorAll("form button");
    check(run.offsetTop === stop.offsetTop &&
      run.offsetTop > narrow.querySelector("input").offsetTop &&
      narrow.scrollWidth <= narrow.clientWidth, "narrow host keeps Run and Stop together below the input");
    narrow.style.removeProperty("width");
    narrow.style.removeProperty("overflow-wrap");
    checks.push("narrow embedded controls keep both actions on one row");

    const sources = [...document.querySelectorAll("pre code.hl.lean")].map(node => node.textContent);
    check(sources.some(text => text.includes("public def greet")) &&
      sources.some(text => text.includes("LeanRunInfoview.double")),
      "inline and anchored Lean source render as highlighted code");
    check(!document.body.textContent.includes("[block extension: Verso.Genre.Manual.Block.lean]"),
      "external source blocks never fall back to extension placeholders");
    checks.push("inline and anchored Lean sources retain highlighted code in Cast");

    // Exercise Cast's keyboard handling inside the actual Run panel. Only an
    // open tooltip may consume Escape on behalf of the surrounding Infoview.
    const sample = document.querySelector("pre code.hl.lean[data-verso-hovers]");
    check(sample, "source supports keyboard inspection");
    const token = [...sample.querySelectorAll("[data-verso-token-index][tabindex]")]
      .find(node => node.textContent === "String");
    check(token, "greeting signature has a keyboard-inspectable String token");
    const press = key => token.dispatchEvent(new KeyboardEvent("keydown", {
      key, bubbles: true, cancelable: true,
    }));
    await act(() => { token.focus(); press("Enter"); });
    check(sample.querySelector('[role="tooltip"]'), "Enter opens the token tooltip");
    await act(() => { check(!press("Escape"), "open tooltip claims Escape"); });
    check(!sample.querySelector('[role="tooltip"]'), "Escape closes the tooltip");
    check(document.activeElement === token && slots().length === 4, "Escape keeps focus and the Run panel");
    const hostEscapes = [];
    const onHostEscape = event => {
      if (event.key === "Escape") hostEscapes.push(event.defaultPrevented);
    };
    document.addEventListener("keydown", onHostEscape);
    try {
      check(press("Escape"), "a second Escape is available to the enclosing host");
      check(hostEscapes.length === 1 && hostEscapes[0] === false,
        `enclosing host receives second Escape unclaimed (seen: ${JSON.stringify(hostEscapes)})`);
    } finally {
      document.removeEventListener("keydown", onHostEscape);
    }
    checks.push("token inspection claims Escape only while open and retains focus");

    // Malformed readRuntime and mismatched contentId replies are rejected and not cached;
    // corrupt Wasm fails integrity and evicts cache.
    fixture.badRuntimeReply = true;
    submit(0);
    await until(() => slots()[0].dataset.state === "failed");
    check(/Could not load the Lean runtime.*INVALID_DESCRIPTOR/s.test(slots()[0].querySelector(".lean-run-output").textContent),
      "malformed readRuntime reply fails with clear diagnostic");
    fixture.badRuntimeReply = false;
    fixture.mismatchedRuntimeContentId = true;
    submit(0);
    await until(() => slots()[0].dataset.state === "failed");
    check(/CONTENT_ID_MISMATCH/.test(slots()[0].querySelector(".lean-run-output").textContent),
      "mismatched readRuntime contentId fails with clear diagnostic");
    fixture.mismatchedRuntimeContentId = false;
    fixture.corruptWasm = true;
    submit(0);
    await until(() => slots()[0].dataset.state === "failed");
    const callsAfterCorrupt = fixture.readRuntimeCalls;
    check(fixture.readAssetCalls === 0,
      `default embedded runtime must not call readAsset (got ${fixture.readAssetCalls})`);
    check(fixture.playbackCalls === 0,
      `scalar runs must not request playback RPC (got ${fixture.playbackCalls})`);
    check(workers.length === 0, "no worker starts before the runtime is verified");
    fixture.corruptWasm = false;
    // Once verified, preparation survives controller and program failures.
    await editAndFinish({ nextDoc: richDocumentJson });
    await until(() => slots().length === 6 && !slots()[3].querySelector('[type="submit"]').disabled);
    fixture.badPlaybackReply = true;
    submit(3);
    await until(() => slots()[3].dataset.state === "failed");
    check(fixture.readRuntimeCalls === callsAfterCorrupt + 1, "failed preparation retries with fresh Wasm");
    check(fixture.playbackCalls === 1, "malformed playback reply recorded one RPC");
    const callsAfterBadPlayback = fixture.readRuntimeCalls;
    fixture.badPlaybackReply = false;
    fixture.corruptPlayback = true;
    submit(3);
    await until(() => slots()[3].dataset.state === "failed");
    check(fixture.playbackCalls === 2, "retry after malformed playback fetched fresh playback RPC");
    check(fixture.readRuntimeCalls === callsAfterBadPlayback, "corrupt playback preserves the verified module");
    fixture.corruptPlayback = false;
    const signatures = Object.entries(playbackReply.expectedExports);
    check(signatures.length === 2, "the native fixture supplies both playback contracts");
    for (const entries of [[], ...signatures.map(entry => [entry])]) {
      fixture.playbackExports = Object.fromEntries(entries);
      submit(3);
      await until(() => ["failed", "success"].includes(slots()[3].dataset.state));
      check(slots()[3].dataset.state === "failed" &&
        /Invalid infoview playback controller reply/.test(slots()[3].querySelector(".lean-run-output").textContent),
        "incomplete playback signatures must fail before invocation");
      check(!workers.at(-1).states.includes("running"), "the rejected model never runs");
    }
    fixture.playbackExports = playbackReply.expectedExports;
    const beforeRetry = fixture.playbackCalls;
    submit(3);
    await until(() => ["success", "failed"].includes(slots()[3].dataset.state));
    check(slots()[3].dataset.state === "success" && fixture.readRuntimeCalls === callsAfterBadPlayback &&
      fixture.playbackCalls === beforeRetry + 1,
      `corrupt playback eviction recovers on explicit retry while reusing good Wasm (wasm=${fixture.readRuntimeCalls}, playback=${fixture.playbackCalls})`);
    await editAndFinish({ nextDoc: documentJson });
    await until(() => slots().length === 4 && !slots()[0].querySelector('[type="submit"]').disabled);
    await runAndExpect(0, "Hello, Ada!");
    checks.push("malformed readRuntime, playback RPC, corrupt playback, worker and live controller failures recover on retry");

    const callsAfterFirstGood = fixture.readRuntimeCalls;
    const greetingWorker = workers.at(-1);
    await moveCursor();
    check(!greetingWorker.terminated && slots()[0].querySelector(".lean-run-output").textContent === "Hello, Ada!",
      "cursor movement preserves the scalar result and worker");
    await runAndExpect(1, "42");
    await runAndExpect(2, "Hello, Grace!");
    check(fixture.readRuntimeCalls === callsAfterFirstGood,
      `readRuntime cached across placements (expected ${callsAfterFirstGood}, got ${fixture.readRuntimeCalls})`);
    check(workers.every(worker => worker.module === workers[0].module),
      "worker requests in one session refer to the same compiled module");
    checks.push("independent placements share one prepared runtime without sending Wasm bytes");

    // Subsequent Run on an already-alive worker skips redundant program RPC.
    const programCallsBeforeRepeat = fixture.programCalls;
    slots()[0].querySelector("input").value = "Linus";
    await runAndExpect(0, "Hello, Linus!");
    check(fixture.programCalls === programCallsBeforeRepeat,
      "repeated Run on an alive worker does not re-issue program RPC");
    checks.push("repeated Run reuses alive worker without redundant RPC");

    // Explicit wasmPath opts into readAsset (with malformed-reply rejection) while
    // keeping default embedded runtime separate.
    await mount(1, ".vir/infoview.wasm", runtimeManifest.contentId, null);
    check(slots().every(slot => slot.querySelector('[type="submit"]').disabled),
      "a staged project asset cannot run without an independent descriptor");
    await mount(1, ".vir/infoview.wasm");
    await until(() => slots().length === 4 && !slots()[0].querySelector('[type="submit"]').disabled);
    fixture.badAssetReply = true;
    submit(0);
    await until(() => slots()[0].dataset.state === "failed");
    check(/asset response path mismatch/.test(slots()[0].querySelector(".lean-run-output").textContent),
      "malformed explicit readAsset reply fails with clear diagnostic");
    fixture.badAssetReply = false;
    fixture.corruptWasm = true;
    const beforeBadAsset = workers.length;
    submit(0);
    await until(() => slots()[0].dataset.state === "failed");
    check(workers.length === beforeBadAsset, "a project asset must match the independent manifest before opening");
    fixture.corruptWasm = false;
    await runAndExpect(0, "Hello, Linus!");
    check(fixture.readAssetCalls === 3,
      `explicit wasmPath routed to readAsset (expected 3 calls, got ${fixture.readAssetCalls})`);
    const assetWorker = workers.at(-1);
    await moveCursor(".vir/infoview.wasm");
    await runAndExpect(0, "Hello, Linus!");
    check(!assetWorker.terminated && fixture.readAssetCalls === 3,
      "cursor movement preserves the verified project asset");
    // A changed project descriptor must still be verified, even at the same path and ID.
    const changed = structuredClone(runtimeManifest);
    changed.descriptor.files.find(file => file.path === "runtime.wasm").byteLength++;
    await mount(1, ".vir/infoview.wasm", runtimeManifest.contentId, changed);
    check(assetWorker.terminated, "changed asset manifest retires the previous worker");
    submit(0);
    await until(() => ["failed", "success"].includes(slots()[0].dataset.state));
    check(slots()[0].dataset.state === "failed" && fixture.readAssetCalls === 4 &&
      workers.at(-1) === assetWorker, "invalid asset manifest fails before worker creation");
    await mount(1, "");
    await until(() => slots().length === 4 && !slots()[0].querySelector('[type="submit"]').disabled);
    checks.push("cursor movement preserves scalar outputs and workers while changed asset manifests force verification");
    checks.push("explicit wasmPath routes cleanly to readAsset with malformed-reply recovery");

    // A new build can expect a different runtime while the editor keeps its RPC session.
    const readsBeforeUpdate = fixture.readRuntimeCalls;
    await mount(1, "", "0".repeat(64));
    submit(0);
    await until(() => slots()[0].dataset.state === "failed");
    check(fixture.readRuntimeCalls === readsBeforeUpdate + 1 &&
      /runtime content ID mismatch/.test(slots()[0].querySelector(".lean-run-output").textContent),
      "changed runtime identity must recheck the embedded reply before launching a worker");
    await mount(1);
    await runAndExpect(0, "Hello, Linus!");
    checks.push("embedded runtime cache respects a changed content ID in the same session");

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

    // VS Code sends no didOpen. Neither cursor movement nor a final idle reopens a file.
    await act(() => {
      peer.notify("textDocument/didClose", { textDocument: { uri } });
    });
    check(workers.every(worker => worker.terminated), "didClose terminates all workers");
    check(slots().length === 0, "didClose clears the previous document");
    const docRequestsAfterClose = fixture.docRequests.length;
    await act(() => {
      peer.notify("stopped", undefined);
    });
    await new Promise(resolve => setTimeout(resolve, 40));
    check(fixture.docRequests.length === docRequestsAfterClose,
      "cursor movement (serverStopped undefined) must not revive a closed document");
    check(slots().length === 0, "controls stay unmounted while closed");
    await progress([]);
    check(fixture.docRequests.length === docRequestsAfterClose, "late idle leaves a closed page retired");
    fixture.reference = Object.freeze({ __rpcref: "page-reopened" });
    await progress([{}]);
    check(fixture.docRequests.length === docRequestsAfterClose, "reopening waits for Lean to finish");
    await progress([]);
    await until(() => slots().length === 4 && slots().every(slot => !slot.querySelector('[type="submit"]').disabled));
    check(slots()[0].querySelector("input").value === "Ada", "reopening starts with the document preset");
    await runAndExpect(1, "42");
    checks.push("a busy and idle pair reopens a closed document at the same version");

    await act(() => peer.notify("textDocument/didClose", { textDocument: { uri } }));
    fixture.version = 0;
    await editAndFinish();
    await runAndExpect(1, "42");
    checks.push("an edit also reopens a closed document after Lean finishes");

    // Per-entry soundness: page-level hasErrors shows a subtle header notice while
    // unaffected sound Run blocks stay runnable and broken/sorry entries fail cleanly.
    // Also verify PR #25 stale marking works inside Cast and clears on page edits.
    await runAndExpect(0, "Hello, Ada!");
    const slot0Input = slots()[0].querySelector("input");
    slot0Input.value = "Linus edited";
    slot0Input.dispatchEvent(new Event("input", { bubbles: true }));
    check(slots()[0].hasAttribute("data-stale"),
      "editing input after Run marks Cast output stale");
    check(slots()[0].querySelector(".lean-run-status").textContent === "Edited — Run to update",
      "stale Cast placement reports Edited status");
    slot0Input.value = "Ada";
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

    // Custom presentation is disabled up front; collapsed := true renders <details>.
    const variant = JSON.parse(documentJson);
    const greeting = variant.content
      .flatMap(block => block.kind === "concat" ? block.value : [])
      .map(block => block.fields?.container?.data)
      .find(data => data?.declaration === "greet");
    check(greeting?.form.presentation.kind === "text" && greeting.collapsed === false,
      "the first greeting is a visible text placement");
    greeting.form.presentation = { kind: "custom", resultType: "CustomWidget" };
    greeting.collapsed = true;
    const workersBeforeCustom = workers.length;
    await editAndFinish({ nextDoc: JSON.stringify(variant) });
    check(slots()[0].querySelector('[type="submit"]').disabled, "custom presenter placement disabled up front");
    check(/custom/i.test(slots()[0].querySelector(".lean-run-status").textContent),
      "custom presenter placement explains limitation");
    check(workers.length === workersBeforeCustom, "custom presenter placement spawns no worker");
    check(document.querySelector("details.lean-run-source > summary")?.textContent === "View Lean implementation",
      "collapsed := true renders source inside <details class='lean-run-source'>");
    await editAndFinish({ nextDoc: documentJson });
    checks.push("custom presenter placement is disabled up front and collapsed := true renders <details>");

    // All 5 built-in rich views (Html, Illuminate SVG, SequenceView, AutomatonView, CanvasView)
    // run in Cast infoview with zero extra presenter RPCs.
    await editAndFinish({ nextDoc: richDocumentJson });
    await until(() => slots().length === 6 && slots().every(slot => !slot.querySelector('[type="submit"]').disabled));
    // 1. Html card with escaping check and stale-edit marking
    const htmlInput = slots()[0].querySelector("input");
    htmlInput.value = "<b>& Ada";
    submit(0);
    await until(() => slots()[0].dataset.state === "success");
    const htmlFrame = slots()[0].querySelector("iframe.lean-run-preview");
    check(htmlFrame && htmlFrame.getAttribute("sandbox") === "" && !htmlFrame.hidden,
      "Html view renders inside sandboxed iframe");
    check(htmlFrame.getAttribute("srcdoc")?.includes("&lt;b&gt;&amp; Ada"),
      "Html view escapes user input in Lean Preview.document");
    htmlInput.value = "edited card";
    htmlInput.dispatchEvent(new Event("input", { bubbles: true }));
    check(slots()[0].hasAttribute("data-stale"),
      "editing input marks Html preview stale until Run");
    // 2. Illuminate SVG diagram
    submit(1);
    await until(() => slots()[1].dataset.state === "success");
    const svgFrame = slots()[1].querySelector("iframe.lean-run-preview");
    const svgDoc = svgFrame?.getAttribute("srcdoc") || "";
    check(svgDoc.includes("<svg") && svgDoc.includes(">1<") && svgDoc.includes(">3<"),
      `Illuminate SVG renders inside sandboxed iframe (got: ${svgDoc.slice(0, 200)})`);
    // 3. SequenceView stack stepper
    submit(2);
    await until(() => slots()[2].dataset.state === "success");
    check(slots()[2].querySelector(".lean-run-sequence-position")?.textContent.includes("Step 1 of 6"),
      "SequenceView renders initial step");
    await act(() => { slots()[2].querySelector(".lean-run-sequence-next").click(); });
    check(slots()[2].querySelector(".lean-run-sequence-position")?.textContent.includes("Step 2 of 6"),
      "SequenceView Next button advances step without another worker call");
    const tracePlay = slots()[2].querySelector(".lean-run-play");
    const traceDelay = slots()[2].querySelector(".lean-run-delay select");
    await act(() => {
      traceDelay.value = "100";
      traceDelay.dispatchEvent(new Event("change", { bubbles: true }));
      tracePlay.click();
    });
    await until(() => tracePlay.textContent === "Replay");
    check(slots()[2].querySelector(".lean-run-scrubber").value === "5",
      "recorded playback reaches the last frame in the infoview");
    await act(() => {
      traceDelay.value = "2000";
      traceDelay.dispatchEvent(new Event("change", { bubbles: true }));
      tracePlay.click();
    });
    await act(() => { tracePlay.click(); });
    check(tracePlay.textContent === "Play" && slots()[2].querySelector(".lean-run-scrubber").value === "0",
      "Replay rewinds and Pause keeps the selected frame");
    // 4. AutomatonView Game of Life: Step, Stop, and edit-invalidation Restart cleanup
    const playbackCallsBeforeRichLife = fixture.playbackCalls;
    submit(3);
    await until(() => slots()[3].dataset.state === "success");
    check(fixture.playbackCalls === playbackCallsBeforeRichLife,
      `live AutomatonView reuses session-cached playback RPC (expected ${playbackCallsBeforeRichLife}, got ${fixture.playbackCalls})`);
    const lifeWorker1 = workers.at(-1);
    check(slots()[3].querySelector(".lean-run-sequence-position")?.textContent === "Generation 0",
      "AutomatonView mounts Generation 0");
    await moveCursor();
    check(!lifeWorker1.terminated && slots()[3].querySelector(".lean-run-sequence-position")?.textContent === "Generation 0",
      "cursor movement preserves the live worker and frame");
    check(slots()[3].querySelector(".lean-run-delay select").value === "200" &&
      !slots()[3].querySelector(".lean-run-scrubber"), "live timing is independent and only recordings seek");
    slots()[3].querySelector(".lean-run-step").click();
    await until(() => slots()[3].querySelector(".lean-run-sequence-position")?.textContent === "Generation 1");
    check(slots()[3].querySelector('iframe[data-preview="current"]')?.getAttribute("srcdoc")?.includes("Game of Life generation 1,"),
      "AutomatonView Step advances to Generation 1");
    checks.push("cursor movement preserves live playback and the next step");
    await act(() => { slots()[3].querySelector(".lean-run-stop").click(); });
    check(lifeWorker1.terminated && slots()[3].dataset.state === "stopped",
      "Stop terminates live Automaton worker");
    check(slots()[3].querySelector(".lean-run-automaton")?.hidden,
      "Stop hides Automaton view");
    // A seed that cannot start a session reports its message once, at the field.
    const seedField = slots()[3].querySelector("textarea");
    const seed = seedField.value;
    seedField.value = "#\n..";
    submit(3);
    await until(() => slots()[3].dataset.state === "invalid input");
    const inputError = slots()[3].querySelector(".lean-run-input-error");
    check(!inputError.hidden && inputError.textContent.length > 0 &&
      getComputedStyle(inputError).display !== "none",
      "invalid Automaton seed shows its message at the field");
    check(seedField.getAttribute("aria-invalid") === "true" &&
      seedField.getAttribute("aria-describedby")?.split(" ").includes(inputError.id),
      "invalid Automaton seed marks the field and describes it with the message");
    check(getComputedStyle(slots()[3].querySelector(".lean-run-automaton")).display === "none" &&
      slots()[3].querySelector(".lean-run-output").textContent === "",
      "invalid Automaton seed shows no second copy of the message");
    slots()[3].querySelector(".lean-run-stop").click();
    seedField.value = seed;
    // Restart automaton, edit seed to trigger Restart label + note, then simulate a Lean file edit
    submit(3);
    await until(() => slots()[3].dataset.state === "success");
    check(fixture.playbackCalls === playbackCallsBeforeRichLife,
      `restarting AutomatonView reuses cached playback controller (expected ${playbackCallsBeforeRichLife}, got ${fixture.playbackCalls})`);
    check(inputError.hidden && !seedField.hasAttribute("aria-invalid"),
      "a valid seed clears the field message");
    const lifeTextarea = slots()[3].querySelector("textarea");
    await act(() => {
      lifeTextarea.value = "##\n##";
      lifeTextarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    check(slots()[3].querySelector('[type="submit"]').textContent === "Restart",
      "editing active Automaton input updates submit button to Restart");
    check(slots()[3].querySelector(".lean-run-input-note").textContent.includes("Restart"),
      "editing active Automaton input shows Restart note");
    // 5. CanvasView 2D pixel buffer + vector overlay
    submit(4);
    await until(() => slots()[4].dataset.state === "success");
    const canvas = slots()[4].querySelector("canvas.lean-run-canvas-surface");
    check(canvas && canvas.width === 64 && canvas.height === 64, "CanvasView renders 64x64 canvas");
    const ctx = canvas.getContext("2d");
    const corner = [...ctx.getImageData(0, 0, 1, 1).data];
    const center = [...ctx.getImageData(32, 32, 1, 1).data];
    check(JSON.stringify(corner) === "[0,0,180,255]" && JSON.stringify(center) === "[245,180,40,255]",
      `CanvasView pixel buffer and vector overlay match expected colors (corner=${corner}, center=${center})`);
    check(slots()[4].querySelector(".lean-run-canvas-caption")?.textContent === "64x64 RGB gradient with vector overlay",
      "CanvasView renders caption");
    // 6. Scene3DView WebGL2 interactive 3D torus
    submit(5);
    await until(() => slots()[5].dataset.state === "success");
    const canvas3d = slots()[5].querySelector("canvas.lean-run-scene3d-surface");
    check(canvas3d && canvas3d.width === 360 && canvas3d.height === 240, "Scene3DView renders 360x240 WebGL2 canvas");
    const gl3d = canvas3d.getContext("webgl2");
    check(Boolean(gl3d), "Scene3DView acquires WebGL2 context");
    const px3d = new Uint8Array(360 * 240 * 4);
    gl3d.readPixels(0, 0, 360, 240, gl3d.RGBA, gl3d.UNSIGNED_BYTE, px3d);
    let nonBg3d = 0;
    for (let i = 0; i < px3d.length; i += 4) {
      if (Math.abs(px3d[i] - 18) > 8 || Math.abs(px3d[i + 1] - 24) > 8 || Math.abs(px3d[i + 2] - 34) > 8) ++nonBg3d;
    }
    check(nonBg3d > 2000, `Scene3DView renders shaded 3D torus pixels (nonBg=${nonBg3d})`);
    check(slots()[5].querySelector(".lean-run-scene3d-caption")?.textContent === "16x16 parametric torus",
      "Scene3DView renders caption");
    // Lean file edit while Automaton has Restart label/note must terminate workers and reset Restart UI cleanly.
    await act(() => {
      fixture.version++;
      fixture.reference = Object.freeze({ __rpcref: `page-${fixture.version}` });
      peer.notify("textDocument/didChange", {
        textDocument: { uri, version: fixture.version },
        contentChanges: [{ text: "edit rich" }],
      });
      check(workers.every(worker => worker.terminated),
        "edit invalidation terminates active rich-view workers synchronously");
    });
    check(slots()[3].querySelector('[type="submit"]').textContent === "Run",
      "edit invalidation resets Automaton submit button from Restart back to Run");
    check(slots()[3].querySelector(".lean-run-input-note").textContent === "",
      "edit invalidation clears Automaton Restart note");
    await act(() => peer.notify("$/lean/fileProgress", {
      textDocument: { uri, version: fixture.version },
      processing: [],
    }));
    await until(() => slots().every(slot => !slot.querySelector('[type="submit"]').disabled));
    await editAndFinish({ nextDoc: documentJson });
    await until(() => slots().length === 4 && slots().every(slot => !slot.querySelector('[type="submit"]').disabled));
    checks.push("all 6 built-in rich views (Html, Illuminate SVG, SequenceView, AutomatonView, CanvasView, Scene3DView) execute, stop, and reset cleanly in Cast infoview");

    // Change the independent ID in transit, after host preparation succeeded.
    const beforeWrongRuntime = fixture.readRuntimeCalls;
    fixture.wrongWorkerRuntime = true;
    submit(0);
    await until(() => slots()[0].dataset.state === "failed");
    check(workers.at(-1).terminated && !workers.at(-1).states.includes("running") &&
      /runtime content identity/.test(slots()[0].querySelector(".lean-run-output").textContent),
      "worker rejects a snapshot with the wrong runtime ID before invoking Lean");
    fixture.wrongWorkerRuntime = false;
    await runAndExpect(1, "42");
    check(fixture.readRuntimeCalls === beforeWrongRuntime, "a worker failure preserves the verified module");
    checks.push("worker verifies its runtime ID independently and a peer can still start");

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
    fixture.sourceEntries = [{
      path: "part-root-block-0",
      range: { start: { line: "0", character: "0" }, end: { line: "10", character: "0" } },
    }];
    await editAndFinish({ nextDoc: documentJson });
    const headerCheckboxes = [...document.querySelectorAll('[data-cast-preview-shell] input[type="checkbox"]')];
    check(headerCheckboxes.length === 2, "header renders Debug and Follow cursor toggles");
    const [debugToggle, followToggle] = headerCheckboxes;
    check(!debugToggle.checked && followToggle.checked, "Follow cursor defaults on and Debug defaults off");
    await until(() => Boolean(document.querySelector("article .vir-verso-block-focused")));
    document.querySelector("article .vir-verso-block-focused")
      .dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    const location = revealed[0];
    check(revealed.length === 1 && location.uri === uri &&
      location.range.start.line === 0 && location.range.start.character === 0 &&
      location.range.end.line === 10 && location.range.end.character === 0,
      "double-click reveals the current document with numeric LSP coordinates");
    checks.push("structured source ranges round-trip through editor navigation");
    await act(() => { followToggle.click(); });
    check(!document.querySelector("article .vir-verso-block-focused"), "unchecking Follow cursor clears focus outline");
    await act(() => { followToggle.click(); });
    await until(() => Boolean(document.querySelector("article .vir-verso-block-focused")));
    await act(() => { debugToggle.click(); });
    const debugBox = document.querySelector("[data-cast-debug]");
    check(debugBox && debugToggle.closest("header").textContent.includes("Highlight changes"), "Debug reveals Highlight changes toggle");
    const timing = debugBox.querySelector('[data-verso-debug-panel][aria-label="Preview timing"]');
    check(timing?.querySelector("[data-verso-debug-headline]")?.textContent.includes(`v${fixture.version}`),
      "opening Debug shows the completed preview, including its version");
    check(debugBox.closest("[data-cast-preview-shell]") === debugToggle.closest("[data-cast-preview-shell]"),
      "the panel stays with the sticky controls when following a distant block");
    check(timing.querySelector('[data-verso-phase="render"]'), "Debug reports the render phase");
    await editAndFinish({ restart: true });
    check(timing.querySelector("[data-verso-debug-headline]").textContent.includes(`Last edit · v${fixture.version}`),
      "Debug updates on the next checked edit");
    check(timing.querySelector('[data-verso-phase="lean"]') &&
      timing.querySelectorAll("[data-verso-sample-nanos]").length >= 2,
      "Debug includes Lean processing and a trend of completed updates");
    for (const processing of [[{}], []]) {
      await act(() => peer.notify("$/lean/fileProgress", {
        textDocument: { uri, version: fixture.version }, processing,
      }));
    }
    await until(() => timing.querySelector("[data-verso-debug-headline]").textContent.includes(`Refresh · v${fixture.version}`));
    check(!timing.querySelector('[data-verso-phase="lean"]'), "a later refresh does not reuse the completed edit");
    // Restart replaces the RPC session without reopening the document.
    const previous = fixture.version++;
    fixture.reference = Object.freeze({ __rpcref: "after-restart" });
    await act(() => peer.notify("textDocument/didChange", {
      textDocument: { uri, version: fixture.version }, contentChanges: [{ text: "restart" }],
    }));
    fixture.replyVersion = previous;
    await act(() => peer.notify("restarted", {}));
    const stale = fixture.docRequests.at(-1);
    check(document.querySelector('[data-cast-preview-current="false"]') &&
      slots().every(slot => slot.querySelector('[type="submit"]').disabled),
      "a restarted session rejects a stale reply and leaves all placements disabled");
    for (const processing of [[{}], []]) {
      await act(() => peer.notify("$/lean/fileProgress", {
        textDocument: { uri, version: previous }, processing,
      }));
    }
    check(fixture.docRequests.at(-1) === stale, "older progress cannot refresh the restarted session");
    fixture.replyVersion = undefined;
    await progress([]);
    await until(() => timing.querySelector("[data-verso-debug-headline]").textContent.includes(`Last edit · v${fixture.version}`));
    await runAndExpect(1, "42");
    checks.push("RPC restart preserves the pending edit across stale progress and replies");

    await act(() => { debugToggle.click(); });
    fixture.sourceEntries = [];
    checks.push("VersoCast cursor following, Highlight changes, and debug timing panel work end-to-end");

    await progress([{ kind: 2 }]);
    check(workers.every(worker => worker.terminated), "fatal progress retires the active worker");
    const retry = document.querySelector("[data-cast-preview-shell] button");
    check(retry?.textContent === "Retry preview", "fatal progress offers recovery without an idle event");
    await act(() => retry.click());
    await until(() => slots().length === 4 && !slots()[1].querySelector('[type="submit"]').disabled);
    await runAndExpect(1, "42");
    checks.push("terminal Lean progress permits an explicit retry");

    // A stopped language server can still report progress for its last document.
    const beforeStop = fixture.docRequests.length;
    submit(3);
    await until(() => slots()[3].dataset.state === "running");
    const stoppedWorker = workers.at(-1);
    await act(() => peer.notify("stopped", undefined));
    check(!stoppedWorker.terminated && fixture.docRequests.length === beforeStop,
      "cursor noise leaves the running worker and selection intact");
    await act(() => {
      peer.notify("stopped", { reason: "shutdown" });
      check(workers.every(worker => worker.terminated), "server shutdown terminates workers synchronously");
    });
    for (const processing of [[{}], [{ kind: 2 }], []]) {
      await progress(processing);
      check(fixture.docRequests.length === beforeStop, "late progress cannot request a stopped preview");
      check(![...document.querySelectorAll("[data-cast-preview-shell] button")].some(
        button => button.textContent === "Retry preview"), "late progress cannot offer a retry");
      check(slots().every(slot => slot.querySelector('[type="submit"]').disabled),
        "late progress cannot enable Run");
    }
    let releaseRestart;
    fixture.reference = Object.freeze({ __rpcref: "after-shutdown" });
    fixture.holdDocument = new Promise(resolve => { releaseRestart = resolve; });
    await act(() => peer.notify("restarted", {}));
    await until(() => fixture.docRequests.length > beforeStop);
    check(slots().every(slot => slot.querySelector('[type="submit"]').disabled),
      "Run waits for the new server's reply");
    fixture.holdDocument = null;
    await act(() => releaseRestart());
    await until(() => slots().length === 4 && !slots()[1].querySelector('[type="submit"]').disabled);
    await runAndExpect(1, "42");
    check(fixture.docRequests.length === beforeStop + 1, "restart requests exactly one fresh preview");
    checks.push("server shutdown ignores late progress until a matching restart reply");

    await mount(null);
    check(slots().length === 0 && workers.every(worker => worker.terminated),
      "runtime replacement releases the previous generation and its workers");
    const beforeReload = fixture.docRequests.length;
    fixture.version++;
    fixture.reference = Object.freeze({ __rpcref: "after-reload" });
    await act(() => peer.notify("textDocument/didChange", {
      textDocument: { uri, version: fixture.version }, contentChanges: [{ text: "between generations" }],
    }));
    // A replacement session must prove its own controller contract.
    const oldSession = peer.session;
    peer.session = { call: (...args) => oldSession.call(...args) };
    const previousRuntimeCalls = fixture.readRuntimeCalls;
    const previousPlaybackCalls = fixture.playbackCalls;
    fixture.badPlaybackReply = true;
    await mount(2);
    check(fixture.docRequests.length === beforeReload, "replacement waits for the edit made while loading");
    await progress([]);
    await until(() => slots().length === 4 && !slots()[1].querySelector('[type="submit"]').disabled);
    check(fixture.docRequests.at(-1).expected === fixture.version, "the replacement requests the edited version");
    await runAndExpect(1, "42");
    check(fixture.readRuntimeCalls === previousRuntimeCalls + 1, "a new session verifies its own runtime");
    await editAndFinish({ nextDoc: richDocumentJson });
    await until(() => slots().length === 6 && !slots()[3].querySelector('[type="submit"]').disabled);
    submit(3);
    await until(() => ["failed", "success"].includes(slots()[3].dataset.state));
    check(slots()[3].dataset.state === "failed" && fixture.playbackCalls === previousPlaybackCalls + 1,
      "new session must reject its own bad playback reply instead of reusing a previous controller");
    fixture.badPlaybackReply = false;
    submit(3);
    await until(() => slots()[3].dataset.state === "success");
    check(fixture.playbackCalls === previousPlaybackCalls + 2, "session retries with fresh controller bytes");
    checks.push("replacement sessions require both playback exports and recover on retry");
    checks.push("the document survives a missing VIR generation and retains edits until the next preview");

    // A second Manual host supplies its own checked version and no Cast snapshot.
    const selection = new AbortController();
    const counter = contracts.find(row => row.description.declaration === "count");
    const requests = [];
    const page = {
      uri, version: 42, signal: selection.signal,
      session: {
        async call(method, params, options) {
          check(method === "VersoLeanRun.Cast.Server.programAtVersion" &&
            params.expectedVersion === 42 && !("snapshotRef" in params) &&
            params.document === counter.description.program && params.declaration === "count",
            "combined host requests the displayed version and declaration");
          requests.push(options.abortSignal);
          return { uri, version: 42, callable: counter.description.callable,
            expectedExport: counter.expectedExport, packageBase64: packagesByDeclaration.count };
        },
      },
    };
    const hostRuntime = await prepareRuntime({
      wasmBytes, runtimeManifest, expectedRuntimeContentId: runtimeManifest.contentId,
    });
    let preparations = 0;
    const prepare = () => { ++preparations; return hostRuntime; };
    const panel = current => React.createElement(RunRuntimeProvider, {
      expectedRuntimeContentId: runtimeManifest.contentId, prepare,
    }, [0, 1].map(key => React.createElement(RunPlacement, {
      key, page: { ...page }, matchesSelection: current, description: JSON.stringify(
        key ? { ...counter.description, initialInput: "5" } : counter.description),
    })));
    await act(() => root.render(panel(false)));
    check(slots().length === 2 && slots().every(slot => slot.querySelector('[type="submit"]').disabled) &&
      !requests.length, "stale embedded controls cannot acquire a program");
    await act(() => root.render(panel(true)));
    submit(0);
    await until(() => slots()[0].dataset.state === "running");
    const first = workers.at(-1);
    await runAndExpect(1, "10");
    const second = workers.at(-1);
    await act(() => root.render(panel(true)));
    check(requests.length === 2 && preparations === 1 && first !== second &&
      first.module === second.module && first.module === hostRuntime.share().module &&
      !first.terminated && !second.terminated, "equal props retain independent workers with a shared module");
    slots()[0].querySelector(".lean-run-stop").click();
    check(first.terminated && !second.terminated, "Stop is scoped to one embedded placement");
    await runAndExpect(1, "10");
    await act(() => {
      selection.abort();
      check(second.terminated, "retiring the embedded page stops its remaining worker synchronously");
    });
    check(slots().every(slot => slot.querySelector('[type="submit"]').disabled),
      "a retired page disables both controls");
    checks.push("combined host uses the checked version and keeps duplicate placements independent until abort");
  } finally {
    await act(() => root.unmount());
    globalThis.Worker = NativeWorker;
    virRuntime.dispose();
  }
  check(caught.length === 1, "unexpected placement errors: " + caught.slice(1).join(", "));
  check(workers.every(worker => worker.terminated), "unmount terminates all owned workers");
  check(peer.subscriptions === 0, "unmount releases all native editor subscriptions");
  checks.push("unmount releases all workers and native subscriptions");
  return checks;
};
