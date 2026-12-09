# Run blocks in the Lean infoview

`VersoLeanRun.Cast` renders Manual documents containing `leanRun` and
`leanRunAnchor` blocks inside VS Code's Lean infoview using
[verso-cast](https://github.com/ejgallego/verso-cast) and VIR's infoview widget
shell.

## Architecture

| Layer | Responsibility | Key modules |
| --- | --- | --- |
| Shared contracts | Built-in VIR call signatures and Manual block decoding | `VersoLeanRun.Contract`, `VersoLeanRun.Manual` (`Block.leanRun.decode?`) |
| Server RPC | Resolve one admitted built-in Run entry from a checked `Page` snapshot (`program`) and supply the shared `VersoLeanRunPresenter` package set (`presenter`) | `VersoLeanRun.Cast.Server` (`program`, `presenter`) |
| Lean view bridge | Configure `VersoCast.Manual.Preview.create` with KaTeX math and native `RunPlacement` leaves | `VersoLeanRun.Cast` (`View`, `widget`) |
| Native page host | Anchor RPC at line 0, track edits/close/open/server restarts, own `selection.signal`, call `usePage`/`renderPage` | `web/cast/page.js` |
| Native placement host | Manage per-block RAII `Scope(page.signal)`, preserve typed input across unrelated edits, cache Wasm bytes per session | `web/cast/widget.js`, `web/cast/backend.js` |
| Worker execution | Run compiled `.irpkg` bytes via `prepareRuntime` + `runtime.createProgram` in a dedicated module worker | `web/worker-core.js`, `web/cast/worker.js` |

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
3. **Placement RAII (`web/cast/widget.js`)**: `RunPlacement` splits DOM
   initialization (`[description, controlsHtml]`) from execution binding so
   edits elsewhere in the file preserve reader-typed inputs. When the displayed
   page matches the active selection, `RunPlacement` attaches
   `enhance(element, editorBackend(...))` inside a `Scope(page.signal)` from
   `web/lifetime.js`, while `PageAtUri` surfaces a subtle header notice if
   `reply.hasErrors` is true. Aborting `page.signal` or unmounting disposes the
   placement and terminates its worker synchronously.
4. **Shared host/backend boundary (`web/host.js`, `web/backend.js`)**: Both
   published sites (`siteBackend`) and the infoview (`editorBackend`) implement
   the same plain `AbortSignal` backend interface (`acquireCall`, `createWorker`,
   `acquireView`). `ExperimentHost` reuses an already-loaded worker on repeated
   **Run** calls without re-issuing acquisition RPCs, and `widget.js` caches
   `Lean.Vir.Infoview.readAsset` Wasm bytes per RPC session with ref-counted
   cancellation.
5. **Server admission (`src/cast/VersoLeanRun/Cast/Server.lean`)**: The
   `VersoLeanRun.Cast.Server.program` RPC enforces per-entry soundness on a
   version-matched `Page` snapshot (matching Lean's `#eval` boundary):
   unrelated errors elsewhere in the file do not block unaffected Run blocks,
   while entries with conflicting duplicate bindings, custom result presenters,
   mismatched signatures, missing IR/externs, or compiled IR `sorryDep?` fail
   with `.invalidParams` when run. Proof-erased `Prop` `sorry` remains allowed,
   consistent with `#eval` and batch `verso-run`. The browser never selects an
   arbitrary compiler root or supplies the expected signature. The shared
   `VersoLeanRun.Cast.Server.presenter` RPC serves `VersoLeanRunPresenter`'s
   embedded package set and compiler-derived DOM contracts once per session for
   `Html`, `SequenceView`, and `AutomatonView` blocks.

## Current scope and follow-ups

- **All built-in Run views supported**: Scalar (`String`, `Nat`, `Bool`,
  `UInt64`), `Lean.Html` (including Illuminate SVG drawing commands),
  `SequenceView`, and `AutomatonView` blocks execute in the infoview through
  the same `editorBackend` + `ViewHost` path used by published sites. Custom
  `ResultPresenter` blocks remain disabled up front in `RunPlacement` and
  rejected by `Cast.Server` until custom JS/CSS asset loading under VS Code's
  webview CSP is designed.
- **Optional build targets**: `VersoLeanRunCast`, `LeanRunInfoviewDemo`, and
  `LeanRunInfoviewSetup` stay outside `@[default_target]` so ordinary site
  builds do not require bundling `CastWidget.mjs` or preparing `.vir/`.
- **Bundled fonts**: `scripts/cast-build.mjs` strips legacy `.woff`/`.ttf`
  fallbacks from Verso's vendored `katex.min.css`, embedding `.woff2` only.
