# Run blocks in the Lean infoview

`VersoLeanRun.Cast` renders Manual documents containing `leanRun` and
`leanRunAnchor` blocks inside VS Code's Lean infoview using
[verso-cast](https://github.com/ejgallego/verso-cast) and VIR's infoview widget
shell.

## Architecture

| Layer | Responsibility | Key modules |
| --- | --- | --- |
| Shared contracts | Built-in VIR call signatures and Manual block decoding | `VersoLeanRun.Contract`, `VersoLeanRun.Manual` (`Block.leanRun.decode?`) |
| Server RPC | Resolve one admitted built-in Run entry from a checked `Page` snapshot and emit its `.irpkg`; serve `VersoLeanRun.Playback` on demand | `VersoLeanRun.Cast.Server` (`program`, `playback`) |
| Setup props | Construct `VersoLeanRun.Cast.widgetProps` directly from `Vir.Resources.Runtime.bundle` without disk JSON quoting | `VersoLeanRun.Cast.Setup` |
| Lean view bridge | Configure `VersoCast.Manual.Preview.create` with KaTeX math and native `RunPlacement` leaves | `VersoLeanRun.Cast` (`View`, `widget`) |
| Cast page host | Observe editor events, anchor RPC at line 0 and present the checked page | `verso-cast/infoview`, `verso-cast/preview` |
| Native placement host | Stop each placement on page abort, preserve typed input across unrelated edits, cache Wasm bytes per session | `web/cast/widget.js`, `web/cast/backend.js` |
| Live playback | Share the controller within a widget and RPC session, with a separate cell and timer for each live view | `VersoLeanRun.Playback`, `web/live.js` |
| Worker execution | Run compiled `.irpkg` bytes via `prepareRuntime` + `runtime.createProgram` in a dedicated module worker | `web/worker-core.js`, `web/cast/worker.js` |

## Ownership and lifecycle

1. **Document lifetime.** Run wraps the VIR shell once with Cast's
   `createInfoviewWidget`. Cast subscribes to editor events above that shell
   and tracks the open file even while a new widget loads. Restarting the
   RPC session preserves the pending edit and its timing. A server shutdown
   clears that timing and stops workers immediately. Cast still tracks the
   latest version and waits for a restart before requesting another preview.
   Closing the file clears the preview, reader inputs and timing history.
   The editor does not forward `didOpen`, so an edit or busy progress starts
   a new preview. A late idle notification or cursor movement alone leaves
   the file closed.
2. **Preview requests.** Cast anchors the RPC session at line and
   character zero and connects that session to the document.
   Cast mounts `bridge.page` through `Preview` for this document epoch. The
   Lean component issues the RPC, checks the URI and version before decoding,
   and owns page history. Cast's Lean panel controls cursor following,
   change highlighting and Debug. Run passes `bridge.locate` to the host so
   a double-click on a current block reveals its source range in the editor.
   Run supplies its own retry label and guidance about errors in other blocks.
   A commit records the displayed version and consumes the edit time once.
   `PreviewTiming` records each update even while Debug is hidden. If Lean
   reports fatal progress without a final idle event, **Retry preview**
   requests the page again.
3. **Placement lifetime.** `RunPlacement` renders the shared `RunConsole` on
   VS Code's React. A layout effect subscribes to `page.signal`. Aborting the
   page stops the worker immediately. The effect removes its listener on
   cleanup. A placement can stay mounted through unrelated edits, preserving
   the reader's input until the replacement page is ready.
4. **Program acquisition.** Both backends implement `acquireCall` and
   `createWorker`. Repeated scalar calls can reuse a worker. Restarting a live
   session creates a fresh worker. By default (`wasmPath := ""`), both VIR's
   shell and the widget load and cache Wasm bytes from the embedded runtime RPC
   `Lean.Vir.Infoview.readRuntime` by RPC session (validating `contentId`
   against `expectedRuntimeContentId`), with no `.vir/` directory required in
   the editor checkout. Callers supplying an explicit `wasmPath` via
   `widgetPropsWith` route to `Lean.Vir.Infoview.readAsset` instead. The live
   controller and model worker verify the same bytes independently. If either
   reports a runtime verification failure, the next Run fetches fresh bytes. A
   late failure cannot evict another attempt's replacement.
5. **Server admission (`src/cast/VersoLeanRun/Cast/Server.lean`)**: The
   `VersoLeanRun.Cast.Server.program` RPC enforces per-entry soundness on a
   version-matched `Page` snapshot (matching Lean's `#eval` boundary):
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
- **Optional build targets**: `VersoLeanRunCast`, `VersoLeanRunCastSetup`, and
  `LeanRunInfoviewDemo` stay outside `@[default_target]` so ordinary site
  builds do not require bundling `CastWidget.mjs`. Editor previews use
  `Lean.Vir.Infoview.readRuntime` directly from `Vir.Infoview` without staging
  `.vir/infoview.wasm`; the optional `castInfoviewAssets` target stages
  `.vir/infoview.wasm` only for Node/browser test harnesses (and repairs
  missing or damaged bytes). Widget props carry the runtime manifest and
  independent `expectedRuntimeContentId`. The first live example fetches the
  controller from the playback RPC. The `castWidgetBundle` target tracks
  changes to the browser sources, and `lake run setup-cast` builds the bundle
  and preview targets.
- **Bundled fonts**: `scripts/cast-build.mjs` strips legacy `.woff`/`.ttf`
  fallbacks from Verso's vendored `katex.min.css`, embedding `.woff2` only.
