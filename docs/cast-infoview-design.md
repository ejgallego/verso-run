# Run blocks in the Lean infoview

`VersoLeanRun.Cast` renders Manual documents containing `leanRun` and
`leanRunAnchor` blocks inside VS Code's Lean infoview using
[verso-cast](https://github.com/ejgallego/verso-cast) and VIR's infoview widget
shell.

## Architecture

| Layer | Responsibility | Key modules |
| --- | --- | --- |
| Shared contracts | Built-in VIR call signatures and Manual block decoding | `VersoLeanRun.Contract`, `VersoLeanRun.Manual` (`Block.leanRun.decode?`) |
| Server RPC | Resolve one admitted built-in Run entry from a checked `Page` snapshot and emit its `.irpkg` | `VersoLeanRun.Cast.Server` (`program`, `programAtVersion`) |
| Lean view bridge | Configure `VersoCast.Manual.Preview.create` with KaTeX math and native `RunPlacement` leaves | `VersoLeanRun.Cast` (`View`, `widget`) |
| Native page host | Anchor RPC at line 0, track edits/close/open/server restarts, own `selection.signal`, call `usePage`/`renderPage` | `web/cast/page.js` |
| Native placement host | Manage per-block RAII `Scope(page.signal)`, preserve typed input across unrelated edits, cache Wasm bytes per session | `web/cast/placement.js`, `web/cast/backend.js` |
| Worker execution | Run compiled `.irpkg` bytes via `prepareRuntime` + `runtime.createProgram` in a dedicated module worker | `web/worker-core.js`, `web/cast/worker.js` |

## Embed Run in a Manual panel

The checked document must start with `module`. VIR requires a module even when
the only selected function comes from an import. Check that the chapter can
import the host library from a module before enabling Run controls. If the
library still requires a non-module chapter, keep the chapter preview separate
and open the runnable examples in a module with the standalone panel.

Build `lake build VersoLeanRunCastEmbed` before generating any standalone widget
assets. Import `VersoLeanRun.Cast.Renderer` in the view and
`meta import VersoLeanRun.Cast.Server` in the module loaded by the editor.
Include `meta import all VersoLeanRun.Cast.Renderer` when packaging the VIR view.

Register `RunPlacement` under `"leanRun"` in the panel's
`VersoCast.Renderer.HostComponents.create` lookup. Use
`createBoundary(React).Boundary` from `verso-cast/boundary`. Keep the panel's
other registrations. With the resulting `hosts` and the Manual highlighter,
wrap the panel's renderer record.

```lean
let renderers := VersoLeanRun.Cast.Renderer.withLeanRun styles
  { base with host? := some hosts } (highlighter? := some highlighter)
```

The helper adds `blockIdentity?`, `hostBlock?` and `renderBlock?`. Both inline
and anchored examples produce `Block.leanRun`. The highlighter handles the
external source format in the pinned Verso. Omit it if the panel already
handles that format. The base renderer keeps its other extensions.

Import `RunPlacement`, `RunHostProvider`, `runConsoleCss` and `runCastCss` from
`web/cast/placement.js` in one bundle with the panel's React instance. Load the
two styles in that order. Use the CSS text loader and supply `__RUN_WORKER__`
with the bundled `web/cast/worker.js` source as in `scripts/bundle-cast-demo.mjs`.

```js
const page = { session, signal, uri, version };
return React.createElement(RunHostProvider, { page, matchesSelection, runtime }, preview);
```

Use the displayed document's RPC session, URI and checked version. Abort its
signal on edit, close or replacement. Set `matchesSelection` to false while
displaying stale content. With a Cast `snapshotRef` on `page`, the worker
backend requests `program`. Otherwise it requests `programAtVersion` for that
version. Both routes check the same entry and signature.

Pass a stable runtime from `createRunRuntime({ manifest, wasmPath, contentId })`
for RPC-backed assets. A host with embedded Wasm can supply
`{ manifest, contentId, bytes: async (session, signal) => wasmBytes.slice() }`.
Use the locked VIR runtime's content ID. The standalone panel remains
available through `VersoLeanRun.Cast.widget` after the usual Cast demo setup.

## Ownership and lifecycle

1. **Whole-page selection (`web/cast/page.js`)**: `PageHost` anchors
   `EnvPosContext` at `{ uri, line: 0, character: 0 }` so ordinary cursor
   movement does not recreate RPC sessions. `PageAtUri` tracks `processing`
   (`textDocument/didChange`, `$/lean/fileProgress`), `closed`
   (`textDocument/didClose`, `textDocument/didOpen`), and `serverStopped`
   (`serverStopped`, `serverRestarted`) independently, so cursor movement cannot
   revive a closed file. Whenever the page becomes stale, `PageAtUri` aborts
   `selection.signal` synchronously before rendering a replacement.
2. **Preview acquisition (`verso-cast/preview`)**: `usePage(selection, decode)`
   owns the `VersoCast.Manual.Preview.Server.document` RPC, validates URI and
   version, runs `decode(session, selection.signal, reply)`, retains the
   last-good snapshot across edits, cleans up without needing a live Lean
   runtime, and propagates fatal runtime errors to React's error boundary.
3. **Placement RAII (`web/cast/placement.js`)**: `RunPlacement` renders the shared
   `<RunConsole>` component from `web/ui.js` directly on VS Code's React (no
   vendored Preact or `innerHTML` bridge) from the block's `description`. When
   the displayed page matches the active selection, `RunPlacement` attaches
   `editorBackend(...)` inside a `Scope(page.signal)` from `web/lifetime.js`,
   while `PageAtUri` surfaces a subtle header notice if `reply.hasErrors` is
   true. Unrelated edits elsewhere in the file keep the component mounted so
   reader-typed inputs survive; aborting `page.signal` or unmounting disposes
   the placement and terminates its worker synchronously.
4. **Shared host/backend boundary (`web/host.js`, `web/backend.js`)**: Both
   published sites (`siteBackend`) and the infoview (`editorBackend`) implement
   the same plain `AbortSignal` backend interface (`acquireCall`, `createWorker`).
   `ExperimentHost` reuses an already-loaded worker on repeated **Run** calls
   without re-issuing acquisition RPCs, and `placement.js` caches
   `Lean.Vir.Infoview.readAsset` Wasm bytes per RPC session with ref-counted
   cancellation. All built-in views (`text`, `html`, `sequence`, `automaton`,
   `canvas`, `scene3d`) serialize in the worker (`VersoLeanRun.Preview` for HTML/CSP)
   and mount through the shared React UI (`web/ui.js`) and lazy-loaded 2D/3D
   modules (`web/canvas.js`, `web/scene3d.js`) with zero extra presenter bundles
   or RPCs.
5. **Server admission (`src/cast-embed/VersoLeanRun/Cast/Server.lean`)**: The
   `VersoLeanRun.Cast.Server.program` (snapshot ref) and
   `VersoLeanRun.Cast.Server.programAtVersion` (expected document version) RPCs
   enforce per-entry soundness on a version-matched `Page` snapshot (matching
   Lean's `#eval` boundary):
   unrelated errors elsewhere in the file do not block unaffected Run blocks,
   while entries with conflicting duplicate bindings, custom result presenters,
   mismatched signatures, missing IR/externs, or compiled IR `sorryDep?` fail
   with `.invalidParams` when run. Proof-erased `Prop` `sorry` remains allowed,
   consistent with `#eval` and batch `verso-run`. The browser never selects an
   arbitrary compiler root or supplies the expected signature.

## Current scope and follow-ups

- **All built-in views supported**: Scalar (`String`, `Nat`, `Bool`, `UInt64`),
  `Html` (including Illuminate SVG), `SequenceView`, `AutomatonView`,
  `CanvasView`, and `Scene3DView` Run blocks execute in the infoview. Custom `ResultPresenter`
  entries are rejected on the server and disabled up front in `RunPlacement`.
- **Embeddable vs standalone targets**: `VersoLeanRunCastEmbed` (`VersoLeanRun.Cast.Renderer`,
  `VersoLeanRun.Cast.Server`) has no `Vir.Infoview.Widget` import or `CastWidget.mjs`
  prerequisite, so combined panels (such as `verso-blueprint`) can embed Run blocks
  via `VersoLeanRun.Cast.Renderer.withLeanRun` and `web/cast/placement.js`.
  `VersoLeanRunCast`, `LeanRunInfoviewDemo`, and `LeanRunInfoviewSetup` stay outside
  `@[default_target]` so ordinary site builds do not require bundling `CastWidget.mjs`
  or preparing `.vir/`.
- **Bundled fonts**: `scripts/cast-build.mjs` strips legacy `.woff`/`.ttf`
  fallbacks from Verso's vendored `katex.min.css`, embedding `.woff2` only.
