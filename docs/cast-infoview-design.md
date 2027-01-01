# Run blocks in the Lean infoview

`VersoLeanRun.Cast` renders Manual documents containing `leanRun` and
`leanRunAnchor` blocks inside VS Code's Lean infoview using
[verso-cast](https://github.com/ejgallego/verso-cast) and VIR's infoview widget
shell.

## Architecture

| Layer | Responsibility | Key modules |
| --- | --- | --- |
| Shared contracts | Built-in VIR call signatures and Manual block decoding | `VersoLeanRun.Contract`, `VersoLeanRun.Manual` (`Block.leanRun.decode?`) |
| Server RPC | Resolve one admitted built-in Run entry from a checked `Page` snapshot and emit its `.irpkg`; serve `VersoLeanRun.Playback` on demand | `VersoLeanRun.Cast.Server` (`program`, `programAtVersion`, `playback`) |
| Setup props | Construct `VersoLeanRun.Cast.widgetProps` directly from `Vir.Resources.Runtime.bundle` without disk JSON quoting | `VersoLeanRun.Cast.Setup` |
| Lean view bridge | Configure `VersoCast.Manual.Preview.create` with KaTeX math and native `RunPlacement` leaves | `VersoLeanRun.Cast` (`View`, `widget`) |
| Cast page host | Observe editor events, anchor RPC at line 0 and present the checked page | `verso-cast/infoview`, `verso-cast/preview` |
| Native placement host | Stop each placement on page abort, preserve typed input across unrelated edits, share a prepared runtime within a widget and session | `web/cast/placement.js`, `web/cast/backend.js` |
| Live playback | Share the controller within a widget and RPC session, with a separate cell and timer for each live view | `VersoLeanRun.Playback`, `web/live.js` |
| Worker execution | Run compiled `.irpkg` bytes via `prepareRuntime` + `runtime.createProgram` in a dedicated module worker | `web/worker-core.js`, `web/cast/worker.js` |

The widget captures executable Lean code at elaboration time. Pair each
application import in `VersoLeanRun.Cast` with a plain `meta import` so
Lake tracks changes to private helpers in its dependencies. A list of
`meta import all` declarations can miss those edits on Lean 4.37.1.
See [VIR’s incremental build guidance](https://github.com/leanprover/lean-vir/pull/439).

## Embedding in another Manual preview

Build `VersoLeanRunCastEmbed` and add `public meta import VersoLeanRun.Cast.Server`
to a module chapter. The library leaves the standalone widget bundle out of the
build. Use `program` with the displayed Cast snapshot when available. Otherwise,
call `programAtVersion` on the displayed document’s RPC session with
`expectedVersion`, `document` and `declaration`. The server checks the version
before and after preparation. Both paths use the same declaration and signature
checks. Retire the request when the editor closes or replaces that document,
even if the next open uses the same version number.

Import `VersoLeanRun.Cast.Renderer` in the host widget and pair it with a
plain `meta import`. Create the renderer once when creating the component.

```lean
let render ← VersoLeanRun.Cast.Renderer.withLeanRun styles base highlighter placement boundary
```

For each page, apply `render` to a `VersoLeanRun.Cast.Renderer.Selection` with
its session, abort signal, URI, version and `matchesSelection`. Set
`snapshotRef?` only for a Cast Manual snapshot. The returned renderers retain
the host’s links and navigation. The source stays outside the controls’ error
boundary. An old page can remain readable with `matchesSelection := false`.

Pass `RunPlacement` from `web/cast/placement.js` and the `Boundary` from
`createBoundary(React)` in `verso-cast/boundary` as the two components.
Wrap the document in `RunRuntimeProvider` from the same placement module.
Supply the locked `expectedRuntimeContentId` and a stable
`prepare(session, signal)` that returns a verified VIR `PreparedRuntime`.
A host that already owns one can use `prepare: () => prepared`. The provider
checks its content ID before use. Each placement still owns its own worker.

The host bundler loads CSS as text and supplies `__RUN_WORKER__` using
`bundleWorker` and `workerSourcePlugin` from `scripts/cast-build.mjs`.
The standalone [widget](../web/cast/widget.js) shows the equivalent setup
for a host that loads the runtime on demand.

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
   The panel renders through `Lean.Vir.Infoview.embeddedWidget`. Its module
   identity follows the verified pack and stays stable across program edits.
   Run imports the named loaders from `Lean.Vir.Infoview.widget`. An explicit
   project Wasm path applies only to the worker and playback runtime. The
   panel keeps using the embedded pack.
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
   session creates a fresh worker. Each widget configuration prepares the
   runtime once per RPC session. VIR’s `acquireRuntimeWasm` reads and verifies
   the embedded runtime against the build’s content ID. An explicit project
   path selects a raw asset instead. In that case `prepareRuntime` verifies
   the asset against the build’s manifest and ID.

   Moving the cursor can send the same widget props as fresh JSON objects.
   The runtime stays live while the RPC session, content ID and path stay
   the same. For project assets the manifest contents must also match.
   A changed descriptor forces verification before a new worker starts.

   The widget keeps the prepared runtime and releases the original bytes.
   The playback controller opens its own program locally. A model worker
   receives the compiled module and compatibility data through
   `prepared.share()`, checks the build ID and creates its own instance.
   Stopping one worker leaves the other programs running. If preparation
   fails or the last waiter cancels, the next attempt starts a fresh read.
   A rejected program leaves the verified module available to its peers.
5. **Server admission (`src/cast-embed/VersoLeanRun/Cast/Server.lean`)**: The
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
  the runtime embedded by `Vir.Infoview`. Only the browser and Node tests
  write Wasm to disk, in their own output directories. Widget props carry
  the independent `expectedRuntimeContentId`. Only a staged Wasm asset
  needs the full runtime manifest in the props. The first
  live example fetches the controller from the playback RPC.
- **Bundled fonts**: `scripts/cast-build.mjs` strips legacy `.woff`/`.ttf`
  fallbacks from Verso's vendored `katex.min.css`, embedding `.woff2` only.
