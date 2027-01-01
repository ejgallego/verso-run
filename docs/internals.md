# How verso-run fits together

## Library boundaries

Separate Lake libraries own the model/view code, browser presentation,
and document authoring. Import `VersoLeanRun.Views` in ordinary Lean producer
modules. Document modules select `VersoLeanRun`, `VersoLeanRun.Blog`, or
`VersoLeanRun.Slides`; their native generators select the corresponding `Publish`
module.

| Library | Source directory | Owned modules |
| --- | --- | --- |
| `VersoLeanRunViews` | `src/views/` | `Views`, `Frame`, `Sequence`, `Display`, `DisplaySession`, `Automaton`, `Canvas`, `Scene3D`, `Result` |
| `VersoLeanRunPlayback` | `src/playback/` | `Playback` orders live requests and decides when to show a frame |
| `VersoLeanRunPlaybackAssets` | `src/playback-assets/` | `PlaybackAssets` supplies the controller pack and expected export signatures to native generators |
| `VersoLeanRunAuthoring` | `src/authoring/` | `Model`, `Callable`, `Anchored`, `Inline`, `Render`, `Collect`, `Contract`, `Preview` |
| `VersoLeanRun` | `src/manual/` | Manual facade and `Manual` |
| `VersoLeanRunPublish` | `src/publication/` | `Publish`, `Publication`, `ResultPresenter` |
| `VersoLeanRunBlog` | `src/blog/` | `Blog`, `Blog.Publish` |
| `VersoLeanRunSlides` | `src/slides/` | `Slides`, `Slides.Publish` |
| `VersoLeanRunCastEmbed` | `src/cast-embed/` | `Cast.Server`, `Cast.Renderer` (Manual preview RPCs and placements) |
| `VersoLeanRunCast` | `src/cast/` | `Cast` (standalone infoview preview) |
| `VersoLeanRunCastSetup` | `src/cast-setup/` | `Cast.Setup` (optional infoview props backed by `Vir.Resources.Runtime.bundle`) |

Each library's `srcDir` is disjoint. Module paths within these directories retain
their public Lean names, so moving files does not change imports. Explicit module
globs give every source one owner even where namespaces overlap; namespace-wide
roots would also claim modules in other libraries. `lake run check-library-ownership`
checks that every source is registered to the library whose directory contains it.

The views library needs no browser assets and imports no Verso or DOM bindings.
Its `Vir.Runtime` dependency uses VIR's compiler classifiers through `Vir.Host`
to validate JavaScript imports. The views library does not invoke the compiler.
`VersoLeanRun.Preview` imports only `VersoLeanRun.Views`
and owns HTML serialization and the sandbox CSP document shell inside the worker.
Authoring depends on views, preview, and the native compiler APIs.

View models and `Preview` use stdlib `Lean.Html` and import no Verso modules.
HTML syntax and rendering come from `Lean.Data.Html`. Built-in views (`text`,
`html`, `sequence`, `automaton`, `display`, `canvas`, `scene3d`) do not ship a separate main-thread
Wasm presenter; `web/ui.js` defines the shared React component tree
(`createRunUi(React)`) backed by vendored `preact/compat` (`web/vendor/preact.js`)
on published sites and VS Code's React in the Lean infoview, while `web/presenter.js`
and lazy-loaded `web/canvas.js` / `web/scene3d.js` handle sandboxed iframe waits and
2D/WebGL2 drawing with RAII cleanup. VIR packages
executable declarations together with their reachable IR dependencies.

`tests/client.py` checks source-directory ownership and import phases, then runs a
plain Lean producer through native and dedicated-worker execution without a
Verso document, page host or presenter. Compiler expectations are derived
independently by its native carrier. See [validation](validation.md).

The public view modules use Verso module prose and checked examples. Reference
generation is an explicit documentation step, without adding a prerequisite to
the view library. `literate.toml` selects that library for Verso's HTML pipeline;
the source freshness helper and preview commands are described in
[Contributing](../CONTRIBUTING.md#generated-library-reference).

## Common machinery and Manual integration

The shared authoring and publication modules have no dependency on `VersoManual`.
`Model` holds each block's experiment description; `Callable` checks and registers
its entry function; `Anchored` loads checked source regions; `Render` builds the
input and result controls. `Collect` finds Run blocks in a genre's document tree,
using that genre's extension decoder. `Publication` constructs the validated
output-file inventory without writing it.

`Inline` shares entry selection and retained command scopes after elaboration.
It reuses Verso's generic command engine, currently located in the Manual library;
it constructs no Manual AST. `Manual` supplies its native highlighted source and
Run wrapper. Blog supplies native Page/Post code blocks; Slides supplies its own
formatting-aware command engine and native fragmentized source. `Publish` decodes
Manual wrappers and writes the common plan into
the selected HTML layout. Public imports remain `VersoLeanRun` and
`VersoLeanRun.Publish`. Blog adapters collect typed Page/Post sites. Slides adapters
retain native source wrappers and compose Run resources with the stock formatter
asset plan. Both reuse the same model, source loader, console, and worker.
The [genre design](multi-genre.md) describes those boundaries.

## Resource ownership and site integration

Follow VIR's stock resource workflow, demonstrated by the
[lakefile](../lakefile.lean) and [carrier](../demo/resources/LeanRunGate/Resources.lean):

1. Register the document as a program library. `entry` validates and registers
   local entries with their actual types; imported functions get a document-owned
   forwarding export. Imports supply their compiled dependency closure. Ordinary
   producer modules need no VIR annotations or separate root resource bundles.
2. Register a disjoint resource carrier library with the explicit module resource facet
   in `needs`:

   ```lean
   lean_lib MyResources where
     srcDir := "resources"
     roots := #[`MySite.Resources]
     needs := #[`+MyChapter:virResourcePack]
   ```

   The demo registers the Manual chapter, Blog Page/Post and Slides deck as
   separate document roots. There are no JSON recipes or handwritten interface
   IDs. Keep document and carrier libraries disjoint.
3. Embed the complete prepared resource set in its carrier library. The chapter imports
   extension support, never its carrier:

   ```lean
   module
   public import Vir.Resources.Assets

   public def MySite.resources : Vir.Resources.ResourceSet :=
     include_vir_assets (modules := #[MyChapter])
   ```

   The include names the program module and returns a `ResourceSet` containing
   the locked runtime and prepared programs. Pass this complete value to the publisher.
   Module resource facets support custom source/build directories.
4. Import the chapter, carrier, and `VersoLeanRun.Publish` in the native generator:

   ```lean
   def main := manualMain (%doc MyChapter)
     (extraSteps := [VersoLeanRun.publish MySite.resources])
   ```

   Pass every required document's complete set. `combineResources` appends programs
   in order when both sets use the same runtime content identity. It checks a distinct
   runtime inventory before discarding it; identical inventories need no repeated check.
   Publication validates the final set once through VIR's `forSite`, which owns
   program compatibility, deduplication, and conflict checks. Manual, Blog, and Slides
   preserve the supplied runtime, and Slides checks theme and CSS filename collisions
   before writing output.

`preparePublication` is the common pure planner; its optional `resourcePrefix`
controls inventory paths. Manual uses `publish`, Blog uses `blogMain`, and Slides
uses `slidesMain`. Each accepts a complete `ResourceSet`. These experimental APIs
may change; check the publication API when updating the dependency.

The graph remains support → producer → document → program preparation → carrier →
native generator. No per-block packaging or second execution compiler is added.
Verso's standard external-code path prepares cached highlighting separately.

`Experiment.program` identifies the document placement group; `sourceLine` and
`sourceColumn` locate the block for diagnostics. `declaration` is the author-selected
Lean entry. `callable` is the full
compiled VIR export name.
`producerModule` identifies the callable's owning module. Forwarding exports
for imported entries belong to the document, leaving producer modules
unchanged. Source anchor names and callable export names remain separate.
`label` is the author's input caption and `parameter` the entry's parameter
name, when its type names one; rendering turns them into the input's caption
in static HTML, so neither reaches the browser description.
The native block metadata retains these identities and source locations for
collection and publication diagnostics. At HTML rendering, `data-experiment`
contains only `program`, `declaration`, `callable`, `form`, `initialInput`, and
`collapsed`. The browser uses document/entry identity to resolve the published
program pack and expected contract, and callable identity to select the export.
Producer ownership and source coordinates remain native; they are not sent to
the worker. Rendering uses an explicit whitelist rather than serializing the
complete native metadata record; `Experiment.browserDescription` in `Render`
defines that whitelist. Slides keeps its full wrap metadata through
native collection and publication, then uses Verso's block rewrite to project
only the experiment attribute before the stock renderer sees it. Native source
children, fragments, and other attributes retain their structure.

The publisher matches this module to the generated bundle's `logicalId` and
preserves the original index-to-pack mapping. Identical bundles deduplicate.
Distinct bundles with one logical ID fail `ResourceSet.forSite` validation with
`LOGICAL_ID_CONFLICT`, before per-form binding or output writes.

Bindings are keyed by document and author-selected declaration. Repeated placements
share one program pack and expected signature while retaining independent controls,
inputs, and workers. Changing the callable, pack, or scalar expectation for
that same key fails with `PUBLICATION_BINDING_CONFLICT`, reporting both source
locations before any publication writes. Input presets, collapsed state, and
String input mode do not change the callable contract. Result presentation can
change its transport type. Different
documents have independent binding namespaces. Ordered binding maps produce the
same publication bytes regardless of placement order.

Publication validates resources, module availability, and independent expectation
construction. VIR's `createProgram` validates actual root declarations and their
signatures before runtime instantiation. `forSite` does not check callable types;
there is no embedded-interface parser or reopening of producer files here.

VIR's `analyzeExportInterface` independently classifies the callable. Plain-text
calls use pure, homogeneous String/Nat/Bool/UInt64 signatures. Any of these
inputs may instead return `Html`, `Sequence α`, `Automaton α`, or their rendered
views or a `RuntimeM (DisplayView α)`. Model functions are pure. Live sessions
use the runtime effect. `Experiment.form : FormKind`
contains an `InputKind` and `PresentationKind`; multiline mode exists only inside
`InputKind.string`. Wire metadata uses the uniform structured shape
`{"input": ..., "presentation": ...}` (`{"kind": "string", "multiline": bool}` or
`{"kind": "nat"|"bool"|"uint64"}` paired with `{"kind": "text"|"html"|"sequence"|"automaton"|"canvas"|"scene3d"}`,
`{"kind": "display", "frame": "html"|"canvas"}`
or `{"kind": "custom", "resultType": "<Type>"}`). Legacy flat string tags, missing
fields, and unknown keys fail both native metadata decoding and the shared browser codec.

The site and Cast decode forms when reading placement JSON. Each host keeps
an immutable snapshot of its form. The worker validates each incoming form
once, including on open, and compares later commands with its opening form.
Worker identity includes string input mode and display frame type. Input
decoding and result validation reuse those checked fields.

Document-owned adapters wrap `Html`, `SequenceView`, `AutomatonView`, `Sequence α`,
and `Automaton α` entries with `Preview.renderHtml`, `Preview.renderSequence`, and
`Preview.renderAutomaton` so Lean escapes HTML and applies `Preview.document`
inside the dedicated worker. Plain `Sequence α` and `Automaton α` entries render
non-HTML states as escaped `ToString` text and preserve HTML states. The source
function keeps its model type. The compiler classifies the exported callable:
HTML returns `Preview.RenderedHtml`; sequences return `Sequence String`
(`Preview.RenderedSequence`); automata return `RuntimeM (AutomatonSession String)`
(`Preview.RenderedAutomatonView`); canvases return `CanvasView`; 3D scenes return
`Scene3DView`. Local scalar, `CanvasView`, `Scene3DView`, and custom-result entries
are exported directly; imported entries and HTML/sequence/automaton/display entries get a
document-owned adapter. Adapter names are checked for collisions, and repeated
placements reuse the same export. VIR transfers structured values through its
compiler-derived codec. Sequences cross the worker message boundary as recorded
frame data; automata send one frame at a time while their live callbacks remain
in the worker. VIR copies packed `ByteArray` values from Wasm into JavaScript
`Uint8Array` values. The worker transfers the owned buffers to the host.
The JavaScript bridge validates result shapes and bounds the transferred value's
string content, node count, and depth without interpreting HTML. Rendering,
escaping, and CSP wrapping remain in Lean.

The form determines the input control, presentation, and multiline mode.
Run builds a VIR `ExpectedSignature` from the form independently of the program
pack. Plain text preserves the scalar type. For other presentations, VIR classifies
the closed result type once, including its effect and nested layout. The form
supplies the one scalar argument. Publication uses `sameContract` to check repeated
bindings. The Infoview server uses `matches` to check the captured declaration
before preparing its package. Neither check depends on Lean argument names.

Publication plans and RPC replies use VIR’s `ExpectedSignature.toJsonValue`
to encode the expectation directly as
`{args, result, effect}` in `expectedExport`. The worker uses the full Lean
`callable` declaration as both expectation key and call name. A missing expectation
fails before worker creation. Missing declarations or argument/result/arity/effect
mismatches fail in VIR's program-validation phase before invocation. Native/browser
oracle comparisons establish the demonstrated semantic agreement.

The native executable embeds UI files and complete program/runtime bytes and runs
outside the checkout. Verso still requires a `lean-toolchain` marker in its working
directory or a parent. Retain `compiler.postponeCompile false`; native precompilation
and alternative embedding APIs remain deferred.

## Interaction and limits

Each placement opens its program in its own worker before it runs anything. Opening
fetches the publication plan, starts the worker and sends it an `open` message; VIR then
fetches, verifies and instantiates the runtime and program, and the worker replies
`opened`. Calls follow as `invoke`, `advance` and `dispatch` messages. The site worker forwards
VIR’s progress reports. The console shows “Downloading Lean” while VIR fetches the
runtime manifest and program pack in parallel. It shows the byte count while the
runtime payloads download, then “Starting Lean” during validation and compilation.
Each report restarts a 30-second stall deadline. VIR keeps its
own 120-second limit on acquiring resources.

Opening starts before Run when a reader is likely to run the example: when a page
console has stayed in view for half a second, when its slide is shown, or when the
reader points at or focuses the console. A Run during an opening waits for it. A
preparation that fails stays silent, and the next Run opens again and reports its own
failure. After a failure or a Stop, only Run opens the program again. A worker costs
about 30 MB, so a prepared program that no Run has used is released once its console
has been out of view for 15 seconds. When the browser asks to save data, only pointing
and focus prepare. Infoview placements open only on Run.

Each placement has one `Execution` in `web/execution.js`. It owns the host,
live player and current presentation. Commands read its latest snapshot
synchronously, so a second submit sees the first call even before React
renders. The console owns the draft input, focus and DOM. After committing
the matching snapshot, it takes the pending `lean-run-result` event once.
An older render cannot take a newer event, even if both states say success.

The console displays a snapshot only for the description, backend and
availability that produced it. A Cast refresh can change the result type
before React closes the old binding. The new presenter starts idle while
the old frame, player and worker retire. A draft survives a refresh of the
same declaration and initial input.

Stop, unmount, replacement and failure share one retirement path. The host
detaches the pending call, opening and worker before invoking cleanup. Each
callback checks the identity of the resource it belongs to. A late reply
or failure cannot affect the replacement. Stop terminates the worker even
during startup or synchronous execution. The next Run creates a fresh worker.
Concurrent placements can share a fetch. Cancelling its last waiter aborts
the fetch. Failed acquisitions
are evicted so an explicit retry can start again.

Editing an input cancels pending scalar, HTML or recorded work. A completed
result stays visible and is marked stale when the input differs from the
submitted value. Live edits apply on Restart, which can replace an advance
in progress. A staged frame from the old run can no longer become visible.
When restarting during playback, the console delivers the new initial
frame's success event before requesting the next step. Pausing before
delivery or stopping from a listener cancels automatic playback.

Natural inputs use validated decimal text. VIR returns nonnegative JavaScript
`BigInt` values; the worker formats exact decimal display text before posting the
result. No conversion to JavaScript `Number` occurs. Reject negatives, whitespace, decimals, exponent notation,
and non-digits before invoking. Limits are 4,096 UTF-16 code units for a String input, 256
digits for a Nat input, and 65,536 UTF-16 code units in output strings. Structured results also have
limits of 16,384 value nodes and 128 levels of nesting. These are
input/output bounds, not a Wasm heap budget. Stop provides actual interruption; execution
of trusted compiled code can allocate memory before an output limit is checked. Browser Lean elaboration, custom foreign-function providers, author-selected
browser IO/DOM/React exports, tactics, and general dependent interfaces are not
supported by Run forms. Shared React UI components (`web/ui.js`) together with
`web/presenter.js` and lazy-loaded `web/canvas.js` / `web/scene3d.js` manage
controls, sandboxed iframes, and 2D/WebGL2 canvases for built-in views without
exposing an arbitrary DOM interface to authors.

Forms group the highlighted source above a quiet input/result area, with aligned controls,
visible keyboard focus, and wrapping on narrow screens. They have labels, keyboard
submission, accessible status updates, escaped text output, and disabled controls until
enhancement. Source remains available without JavaScript, and TeX renders the same
highlighted source without interactive controls.


## Pinned dependencies

| Component | Pinned revision |
| --- | --- |
| Lean | `4.37.1` |
| Verso | `df1f1b371ac1dddb9f817ac91e54f4745ab6e0df` |
| VIR | `256b34f118e6175a70b42132b51875c322b14863` |
| Illuminate | `81c656a1af8a0a50a7c40c8a196f599bf35cdd56` |
| Slides | `803b9b2999de78811c6d8ee39ea749b4029f75f1` |
| Cast | `a2caf6849f3a094e1c48f1d109f1858d5a2ee8e6` (optional infoview preview) |
| Runtime content ID | `61bfcbf0ef1086ab0b2e41b72b5bdd5beef4aacf0721a8552e43f204b2439b73` |
| Preact (`preact/compat`) | `10.26.4` (tarball SHA256 `3ee2f67884ecaad0652a3bb75d1b6734518dc276f0af653e9fb2d24bfc441c27`, reproduced by `node scripts/vendor-preact.mjs --check`) |

Lake downloads and verifies the runtime for the pinned VIR revision. Authors
can skip SDK installation and Wasm compilation. The runtime uses compatibility
version 27, resource descriptor version 2, and manifest version 17. Its pack
SHA256 is
`ceb5b3a3f201a6ff056d8882be1ec2ba5ae82a8fbf4650f81a750d884376f47c`.

Verso now uses Lean's `Html` type and `html%{…}` syntax. Manual and Blog render
retained commands through the public `ExternalCode.leanBlock` API. The Verso
revision also includes the module-system import fix needed by the literate API
reference generator.

The independently pinned starter qualifies its own published baseline.
[Validation](validation.md) describes the separate starter and candidate-consumer gates.


## Sequence presentation boundary

`Frame α` pairs a value with a label and an optional error; `Sequence α` stores
an initial frame and the frames that follow it. Their lawful `Functor`
instances map values while retaining labels and errors. `List.scanl` records
exactly the requested transitions. `.view` uses an
`α → Html` function and maps the content to `Sequence Html`, also called `SequenceView`. Both sequences and
views require an initial record, making their nonempty invariant structural.
`Sequence.iterate` traces a pure `α → α` automaton for an explicit transition count;
`SequenceView.error` reports an input failure without inventing a model state.
Entry elaboration reduces the result type to recognize aliases before choosing
the presentation and independently classifies its actual export signature.

### Built-in view presenters

Document-owned adapters wrap `Lean.Html`, `SequenceView`, and `AutomatonView`
entries with `VersoLeanRun.Preview.renderHtml`, `renderSequence`, and
`renderAutomaton`. Lean owns HTML escaping (`Lean.Html.render`) and the sandbox
CSP shell (`VersoLeanRun.Preview.document`) inside the dedicated worker. Canvas
and 3D presenters draw from the transferred buffers.

On the browser side, `web/ui.js` defines a single declarative React component
tree (`createRunUi(React)`) shared between published sites (mounted via
`web/renderer.js` and vendored `preact/compat` in `web/vendor/preact.js`) and
the Cast infoview (rendered directly on VS Code's React in `web/cast/placement.js`).
`web/presenter.js` paints live frames and waits for sandboxed iframe loads.
The worker checks 2D and 3D payloads with `web/canvas-contract.js` and
`web/scene3d-contract.js` on demand. The main thread loads `web/canvas.js`
and `web/scene3d.js` for drawing, orbit controls and WebGL2 cleanup. On Run,
the view components retain a shown view on screen, inert and `aria-busy`, until
the next result replaces it or the run ends without a result; `AutomatonView`
stages the new first frame behind the old board. Because built-in views need
no separate main-thread Wasm presenter bundle or presenter RPC, Manual, Blog,
Slides, and the Cast infoview share the exact same built-in view pipeline.

### Playback timing

The recorded and live views in `web/temporal.js` share a toolbar and timing
rules. Recordings use `Playback` in `web/playback.js`. Each live placement
has its own `LivePlayer` and at most one timer.
Play advances immediately. The next delay starts after the current advance
finishes, including the preview load and paint wait. Changing the delay replaces
a pending timer. It cannot start a second advance while the first is running.

A recording enables its controls and emits `lean-run-result` once the first
preview loads and the browser has had a chance to paint. A hidden tab waits
only for load. A single initial error frame reports `invalid input` with a
null result. Errors in later steps stay in the trace for inspection.

A recording owns its cursor and its frames. It can seek directly and replay
without asking the worker for another result. Selecting a step cancels the
timer and any pending paint wait. Consecutive steps with the same HTML reuse
the frame document. Playback pauses at an error or the final step. Neither
view starts playing on page load or when a hidden tab becomes visible.

The host clears the pending request before delivering its one final
result. Once the hidden surface has painted, `Execution.present` checks
the staged frame and consumes its token. It either skips the frame or
asks the view to swap surfaces synchronously. Both paths release the
playback clock. A skip keeps the previous demand. Stop, restart, failure
and unmount invalidate the stage, including during the swap itself.
A paint scope releases the timer and listeners on completion or retirement.

### Live playback

Manual, Blog, Slides and Cast use one Lean controller. It decides which
edits replace a pending target, when an explicit Step can run and which
frames reach the reader. The page must allow WebAssembly compilation for
live displays and automata. A Manual publisher rejects those examples
when `contentSecurityPolicy.allowWebAssemblyCompilation` is false.
The Blog adapter requests WebAssembly compilation in Verso's site policy
only if the collected pages and visible posts include live forms. A
stricter policy imposed by the host fails when the program opens.

The publisher detects live forms in the collected document. It adds
`VersoLeanRun.Playback` to the program inventory only for those sites.
The playback carrier derives the expected signatures of `create` and
`drive` from their declarations at build time. The program pack and
signatures have a separate entry in `publication.json`. In the Infoview,
the first live placement requests those bytes and signatures from
`VersoLeanRun.Cast.Server.playback`. The widget shares that request within
the RPC session. The controller and each model use independent instances
of the [same prepared Wasm module](cast-infoview-design.md#ownership-and-lifecycle).
Missing or incompatible contracts fail before the model runs.

The first live placement opens the trusted controller alongside its model
worker. Other placements can join that opening. Each holds a separate
opaque state cell in the shared UI program. Cancelling the last waiter
aborts an unfinished opening. A published page keeps the program until
permanent page exit. In the editor, placements share a controller only
within one widget configuration and RPC session. The last placement to
unmount releases it. A new session must supply both `create` and `drive`
signatures before the model runs. Scalar calls and recordings never open it.

`Playback.update` is pure. Each event produces a toolbar snapshot, a
publication decision and at most one timer or worker action. Lean uses
the same rule to accept a Step and to enable its button. During a pending
frame, a display can queue a Step and an automaton waits for presentation.
The browser forwards `advance` and `dispatch` as distinct actions. A skipped
frame updates the snapshot for the next notification. A refresh updates
the controls immediately. A swap commits the staged frame. The host
delivers the initial result before sending `published`, so a result
listener can stop a restart before it resumes playback. Play publishes
its new state before the host sends `start`. An intervening pause, edit
or suspension can therefore prevent an unwanted advance.

Lean reports the control mode and current activity separately. The mode
travels with the painted frame. A step proposal shows playback controls,
an idle or refining display keeps its sliders, and a finished display locks
them. A skipped paint leaves the previous controls in place. Activity can
change between paints. For example, suspending a refinement changes
Updating to Paused without replacing the image or moving keyboard focus.

The queue is polymorphic in the target. VIR keeps a reference to each
complete target while it waits. The scheduler never reads the contents.
The host creates a new target for each edit and the worker validates
the values against the model's controls before dispatch.

Controller calls run synchronously on the page. Keep them short. The
browser still owns timers, painting, worker requests and cancellation.
Stop cancels the timer, drops the cell and terminates the computation
worker without calling into Lean. Reclaiming the cell is left to the
runtime. Model computation always runs in the independent worker.

The session stays live between a worker reply and presentation. Losing the
worker during this interval retires the staged frame, timer and queued edits.
Restart then opens a fresh session. Only a failed preparation with no reader
waiting for it can end silently.

`tests/Playback.lean` checks the transition rules, including the order of
edits around a Step and the bound of one consecutive skip. The browser replay
in `tests/live-replay.js` checks the published controller across edits,
ticks, worker replies, frame presentation and synchronous listeners.

### On-demand automata

`Automaton α` retains the pure initial/transition interface. `Automaton.view`
returns a start action, `RuntimeM AutomatonSession` (also called `AutomatonView`).
Executing it in the worker allocates an independent `RuntimeRef (α × Nat)` and
returns the initial frame plus a zero-argument advance callback, wrapped by
`Preview.renderAutomaton` into `Preview.RenderedAutomatonView`. Publication
independently classifies that exact nested contract through VIR. Ordinary scalar
exports retain their pure interface.

`Frame α` is the shared labelled observation. Model and HTML sequences use the
same record, and mapping changes only its content. Inside the worker, `Preview`
renders each `Lean.Html` frame into its CSP sandbox document before transfer.
`Automaton.observe` permits domain-specific labels and errors. `Automaton.trace`
creates a finite observation without starting a session; `Sequence.cycleView`
explicitly replays stored observations with a bounded `Fin` cursor. Replay is not
reconstruction of a transition function.

The worker retains the callback and current model. Advance messages call it and
transfer one rendered `Frame String`; neither the callback nor a DOM handle
crosses `postMessage`. Reinitialisation creates a fresh worker so old session
handles cannot accumulate. `AutomatonView` stages the next sandbox document in
the hidden iframe. Once the view accepts a frame, it updates the visible
slot, label and controls together. If it skips a frame, the same hidden
slot receives the next paint. Canvas displays follow the same rule.

If the tab becomes hidden after the document has loaded, the pending paint
wait settles. An unloaded document must still load or be cancelled. Abort,
visibility and load listeners belong to that one wait and are removed on
settlement.
The host allows one request in flight and waits between completed
transitions. Pause keeps the session. Stop and navigation terminate it. Input edits remain a draft until Restart. Generation checks also discard late
completions after a reset.
Page load and slide entry are idle. Restart resumes only previously active
playback; hiding, Stop, cached-page exit or genre exit cancels pending resume
intent. Returning to visibility does not resume automatically. Event handlers
from retired controls cannot act on a replacement session. Error observations
disable Play/Step, while Stop can still release their worker.
There is no growing frame history. A cycling trace retains its fixed recorded
states; an ordinary live model keeps only its current state.

### Live displays

A `RuntimeM (DisplayView α)` action starts a model with one or more integer
sliders. `Display.controls` takes a record `F Display.Slider` and an event
constructor accepting `F UInt32`. Lean derives both the projections and
constructor in field declaration order. The layout uses a fixed-size vector
and finite indices internally. Only the worker boundary uses an array, so all
records share the same compiler-checked callback type. The worker checks
length, integer representation and bounds before dispatch. Lean independently
checks length and clamps each field. `Display.slider` uses a one-field record.

The model receives the complete initial target exactly once before observation.
The first observation can already be terminal. For HTML, `Preview.renderDisplay`
wraps each frame in a sandboxed document, producing a `DisplayView String`.
A canvas entry exports its `DisplayView CanvasView` directly. VIR derives the
same `Display.Demand` enumeration for the initial observation and both
callback results from the Lean types.

The worker keeps the session and sends the browser the slider bounds,
rendered frame and scheduling decision. Dispatch changes the target. Advance applies one proposed event. An idle model waits
for input, a step uses the playback clock, and a refinement runs automatically
after presentation. Completion and frame errors freeze the model.

The frame type participates in both the compiled contract and the worker's
experiment identity. HTML uses the sandboxed preview. A live canvas uses the
same dimension and command limits as a static canvas. Each observation sends
a complete frame. In the pinned VIR runtime, `readWasmBytes` copies the pixels
out of Wasm for each observation, even if Lean reuses its bitmap. The site and
Cast workers set `ownsCanvasPixels` so they can transfer that array directly.
The worker copies borrowed arrays and subviews before transfer.

The host draws into the inactive canvas and swaps only after checking the
stage token and any pending target. Both canvases stay allocated across frame
changes. Removing the board releases both drawing buffers.

Live controls send Play, Step, delay and complete targets to `Execution`.
They identify the run by its initial frame token. The token stays the same
across advances, so multiple edits can arrive before React renders. Stop,
Restart and host replacement retire the controls. A suspended run keeps
queued work but ignores new input.

The live player replaces consecutive waiting targets with the newest complete one.
An explicit Step separates edits and runs against the preceding target if
the model still proposes a step. Moving any slider pauses Play.

A queued target can overtake a frame while the worker computes it or the
presenter paints it. The host checks the stage token before asking
the player whether to show the result. It skips the first
overtaken frame and then shows each completed frame until the queue catches
up. This bounds consecutive skips without a second timer. A pending Step
at the head of the queue preserves its preceding frame. Completion and
errors always reach the reader. Reset clears the queue and the skip history.

The slider thumb tracks the reader's latest input. While that differs from
the target attached to the visible frame, the control shows both values.
The frame label stays with the image, even during partial refinement.

Each placement uses one timer. While the worker or presenter is busy, the
host waits. It schedules queued input and refinements for the next turn of
the event loop. Only an automatic step uses the playback delay. Pause stops
automatic steps. Hiding the placement also suspends queued work until it is
visible again. Stop discards the queue and terminates the worker. Restart
allocates a fresh session. The worker rejects requests after a terminal
observation so a late edit cannot relabel a frozen frame.

### Rendering and transport

For richer displays, functions return `Html`, `Sequence α`, `Automaton α`,
`CanvasView`, `Scene3DView`, or explicitly rendered views instead of scalar results. HTML and
SVG generation (plus CSP wrapping via `VersoLeanRun.Preview`) run in compiled
Lean in the worker. Shared React components (`web/ui.js`) and lazy canvas/3D
modules own controls, iframe mounting, canvas drawing, worker messages, and
cancellation; JavaScript never evaluates the model or interprets the sequence's
meaning.

Sequence transport is typed data, with no JSON encoding or parsing in the execution
path. Html markup remains a String at the sandboxed document boundary. All HTML,
sequence, and automaton previews use `Preview.document` in compiled Lean, so
their CSP and document style have one implementation. The browser presenter owns
controls, iframe mounting, paint backpressure, and disposal, not document markup.
DOM references and callbacks remain on the browser side and never cross the
worker boundary.

Each enhanced placement has one ownership handle. Repeated enhancement returns
the same live handle; copied DOM attributes do not confer ownership. Its abort
signal scopes the form and genre-specific listeners. Disposal terminates execution,
clears the presenter and playback, removes the listeners and registry entry, and
allows the same DOM node to be enhanced again. Stop and Pause preserve those
placement bindings. Play/Step listeners have a shorter scope that ends when their
rendered view is cleared.

For custom `ResultPresenter` modules, Stop and the loading deadline settle the
module-import wait. They do not cancel ECMAScript import or its possible later
evaluation. Late rejection stays observed, and generation checks prevent an
abandoned wait from mounting a presenter.

## Custom result presenters

A document extension can display a concrete Lean result type through the standard
Run controls. The ordinary producer imports `VersoLeanRun.Result` (also included
by `VersoLeanRun.Views`) and declares an empty marker instance:

```lean
instance : VersoLeanRun.CustomResult My.Result := ⟨⟩
```

The native publisher registers the result type, its renderer module, and an
optional worker normalizer:

```lean
def presenter : VersoLeanRun.ResultPresenter := {
  resultType := resultType% My.Result
  rendererModule := { path := "lean-run/my/render.js", bytes := rendererBytes }
  workerModule := some { path := "lean-run/my/normalize.js", bytes := normalizerBytes }
}
```

`resultType%` asks VIR to classify the concrete result type and checks that
it is a pure structure or inductive value. Publication combines the resulting
layout with the scalar input of each form. The result type's qualified name
identifies its presenter; authors need no output argument or custom fence. The
existing `leanRun` block admits the marked type, while unmarked types retain
the normal unsupported-form diagnostic. Built-in HTML, sequence, automaton, canvas, and 3D scene presentations keep their
existing admission and shared native presenters.

Manual's `publish`, Blog's `blogMain`, and Slides' `slidesMain` all accept
`(presenters := #[presenter])` alongside their `ResourceSet`. The common planner
validates every registered presenter in one pass before writing and emits assets
and `resultPresenters` entries only for presenters referenced by the document.
Module and auxiliary files must remain beneath `lean-run/`, and cannot collide
with stock resources or reserved paths. Identical `(path, bytes)` entries
deduplicate across custom presenter assets (so a presenter may reuse one module
or share helpers), while case aliases, distinct bytes at one path, and
file/directory prefix collisions are rejected.

When `workerModule` is omitted (`none`), the stock worker clones the decoded VIR
value and automatically transfers any reachable owned `ArrayBuffer`s without
detaching runtime storage. When supplied, the worker module exports
`normalizeResult(value, description, { signal })`, returning `{ result, transfer? }`
or a promise of that object. It receives owned structured clones of both the
decoded VIR value and the experiment description, together with an `AbortSignal`
tied to the normalization deadline. Transfer lists contain unique `ArrayBuffer`s
reachable from the returned result; runtime-owned buffers remain intact.
Normalizers should validate their domain's value and size limits. This copy
boundary is deliberate, rather than a claim of end-to-end zero-copy transport.
The core worker retains compiler-contract checking, errors and real termination
on Stop. A normalizer import or asynchronous normalization has a loading deadline.

The renderer module exports either imperative `mount(slot, { signal })` or a
React component factory `createComponent(React)`.

When exporting `createComponent(React)`, the factory receives the active React
runtime (full `preact/compat` on published sites) and returns a component
`({ value, signal, paused }) => Element`. The component is memoized per module,
wrapped in an `ErrorBoundary`, and given a per-result `AbortSignal` that aborts
on replacement, Stop, or unmount; `paused` tracks tab visibility.

When exporting synchronous `mount(slot, { signal })`, the slot is a
persistent `.lean-run-result` element inside the owning `.lean-run` placement.
Mount returns two required hooks and up to three optional hooks:

- `show(result, { signal })` (required) displays a normalized result and may return
  a promise; the slot is unhidden before `show` runs so layout-dependent views can
  measure it.
- `clear()` (required) removes the displayed result and stops its side effects.
- `pause()` (optional) stops active playback or animation without discarding the
  panel. Presenters that define `pause()` keep the console's **Stop** control
  enabled while displayed; static `{ show, clear }` presenters disable **Stop**
  once shown, matching HTML and Sequence views.
- `resume()` (optional) runs when a tab returns to visibility with a displayed result.
- `dispose()` (optional) releases panel resources; `mount`'s `{ signal }` is
  aborted first and the host always clears `slot` afterward.

The host manages mount and result lifetimes with RAII `Scope` objects. The mount
scope owns the renderer's listeners and is closed on disposal or failed attachment
(aborting `signal` before `dispose()`). Each result receives a separate scope,
closed before `clear()`, replacement, or pausing an in-flight load/`show()`.
Pausing an already-displayed result calls optional `pause()` without aborting its
result signal, so interactive controls remain usable when visibility returns;
optional `resume()` is invoked instead of re-calling `show()`. Extensions must
check their signals after asynchronous work, especially before resuming media or
updating the DOM. The core bounds its waits and ignores stale completion; it
cannot prevent trusted extension code that ignores abort from performing its own
later side effects. Cleanup hooks are synchronous and should be safe after
partial work.

Hiding a tab pauses presentation. Returning with an already-displayed result
calls optional `resume()` without re-calling `show()`; returning after hiding
during an in-flight import or `show()` re-presents the retained result with a
fresh signal. Presentation must not automatically start or resume sound. Input
edits, Stop and replacement invalidate the result; placement disposal also
releases the worker and renderer. Removal is detected across all three genres.
Connected DOM moves preserve ownership; a later reinsertion after disposal
receives a fresh idle owner and retains reader input.

A bubbling `lean-run-result` event carries `{state, result}`. Initial success
is emitted after `show` completes, so listeners see a displayed result. Other
execution states carry `result: null` after invalidation. Ordinary visibility
restoration does not emit a second success for a result already shown. Callers
may also dispatch an inbound `lean-run-dispose` event on a `.lean-run` element to
dispose its owner explicitly before removing it.

The independent consumer fixture in `tests/consumer/` exercises both a pausable
media presenter (with custom `workerModule`) and a static `{ show, clear }` chart
presenter (with `workerModule := none`) alongside stock scalar, finite and live
calls, and publishes through all three genre adapters.
