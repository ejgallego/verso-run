# Run blocks in the Lean infoview

`VersoLeanRun.Cast` renders Manual documents containing `leanRun` and
`leanRunAnchor` blocks inside VS Code's Lean infoview using
[verso-cast](https://github.com/ejgallego/verso-cast) and VIR's infoview widget
shell.

## Architecture

| Layer | Responsibility | Key modules |
| --- | --- | --- |
| Shared contracts | Built-in VIR call signatures and Manual block decoding | `VersoLeanRun.Contract`, `VersoLeanRun.Manual` (`Block.leanRun.decode?`) |
| Server RPC | Resolve one admitted built-in Run entry from a checked `Page` snapshot and emit its `.irpkg` | `VersoLeanRun.Cast.Server` (`program`) |
| Lean view bridge | Configure `VersoCast.Manual.Preview.create` with KaTeX math and native `RunPlacement` leaves | `VersoLeanRun.Cast` (`View`, `widget`) |
| Native page host | Anchor RPC at line 0, track edits/close/open/server restarts, own `selection.signal`, call `usePage`/`renderPage` | `web/cast/page.js` |
| Native placement host | Stop each placement on page abort, preserve typed input across unrelated edits, cache Wasm bytes per session | `web/cast/widget.js`, `web/cast/backend.js` |
| Live playback | Share one trusted Lean program across placements, with a separate cell and timer for each live view | `VersoLeanRun.Playback`, `web/live.js` |
| Worker execution | Run compiled `.irpkg` bytes via `prepareRuntime` + `runtime.createProgram` in a dedicated module worker | `web/worker-core.js`, `web/cast/worker.js` |

## Ownership and lifecycle

1. **Whole-page selection (`web/cast/page.js`)**: `PageHost` anchors
   `EnvPosContext` at `{ uri, line: 0, character: 0 }` so ordinary cursor
   movement does not recreate RPC sessions. After `textDocument/didClose`,
   the infoview forwards no `didOpen`. A new edit or busy `$/lean/fileProgress`
   starts processing again. Cursor movement and a late idle notification
   leave the page closed. Server stop and restart are tracked separately.
   Whenever the page becomes stale, `PageAtUri` aborts
   `selection.signal` synchronously before rendering a replacement.
2. **Preview acquisition (`verso-cast/preview`)**: `usePage(selection, decode)`
   owns the `VersoCast.Manual.Preview.Server.document` RPC, validates URI and
   version, runs `decode(session, selection.signal, reply)`, retains the
   last-good snapshot across edits, cleans up without needing a live Lean
   runtime, and propagates fatal runtime errors to React's error boundary.
3. **Placement lifetime.** `RunPlacement` renders the shared `RunConsole` on
   VS Code's React. A layout effect subscribes to `page.signal`. Aborting the
   page stops the worker immediately. The effect removes its listener on
   cleanup. A placement can stay mounted through unrelated edits, preserving
   the reader's input until the replacement page is ready.
4. **Program acquisition.** Both backends implement `acquireCall` and
   `createWorker`. Repeated scalar calls can reuse a worker. Restarting a live
   session creates a fresh worker. The widget caches Wasm bytes from
   `Lean.Vir.Infoview.readAsset` by RPC session and path. The live controller
   and model worker verify the same bytes independently. If either reports a
   runtime verification failure, the next Run fetches fresh bytes. A late
   failure cannot evict another attempt's replacement.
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
- **Optional build targets**: `VersoLeanRunCast`, `LeanRunInfoviewDemo`, and
  `LeanRunInfoviewSetup` stay outside `@[default_target]` so ordinary site
  builds do not require bundling `CastWidget.mjs` or preparing `.vir/`.
- **Bundled fonts**: `scripts/cast-build.mjs` strips legacy `.woff`/`.ttf`
  fallbacks from Verso's vendored `katex.min.css`, embedding `.woff2` only.
