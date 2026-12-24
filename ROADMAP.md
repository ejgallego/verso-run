# Next steps

Readers should be able to pan and zoom the Mandelbrot explorer while Lean
refines the image. First simplify the browser code that manages a session
and measure what it costs to load the controller in the Infoview.

## Starting point

Lean owns the model, typed controls and the decision to step,
refine, wait or finish. Each placement has an [execution controller](web/execution.js).
[Lean playback](src/playback/VersoLeanRun/Playback.lean) orders live edits
and Steps. [The browser](web/live.js) applies those decisions and
[the presenter](web/presenter.js) waits for the frame. Recorded sequences
use a [local clock](web/playback.js) and can seek without a live session.

See [internals](docs/internals.md) for the execution model and
[validation](docs/validation.md) for native and browser checks.

## Working order

### 1. Simplify the browser's ownership of a live session

Route Stop, replacement, unmount and worker failure through the same cleanup.
Cover the interval between a worker reply and presentation. Keep Stop
synchronous even when the controller fails. Preserve the distinction between
draft input, the visible frame and a pending frame. Let the controls consume
one toolbar state from Lean, including whether a Step can be accepted.

Start with the existing controls. Test rapid edits on both sides of a Step,
a skipped frame during a drag, suspension, Stop and a late callback after
Restart. For example, move a slider, click Step and move it again.
The step must use the first value, and the final frame must use the second.
A retired control must never send input to its replacement.

### 2. Measure the cost of the Infoview runtime

Measure the widget bundle, its time to first Run and its memory with two
placements. Check whether the VIR widget shell can load the trusted playback
program without embedding another runtime loader. Preserve independent
program verification, explicit retry and cancellation.

### 3. Define a complete input target and try it in a document

Use the [standalone viewport experiment](docs/display-inputs.md) to decide what
a Lean author needs to declare. Start with a single canvas and the existing
[Lean target](tests/viewport/Viewport.lean) of center, zoom and iteration limit.
Compare a small adapter over the current control record with a change to the
worker contract. Prefer the smaller change that preserves the complete target.

The browser converts pointer and keyboard movements to image coordinates
and accumulates every gesture before replacing a waiting target. Lean bounds
the target and decides whether it can reuse the sampled field. Keep the
Mandelbrot computation in Lean. Use the same session and scheduler as the
published sliders.

Show the first viewport in a Manual `leanRun` block. Drag and use
the arrow keys on a resized canvas, change zoom during refinement, then Stop
and Restart. Compare final pixels with a fresh native render. Lowering the
iteration limit on the same viewport should require no new orbit updates.
Changing the sampled coordinates must invalidate the old field.

### 4. Qualify the interaction before generalizing it

Check keyboard focus, pointer cancellation and page scrolling on narrow
layouts. Exercise Blog, Slides navigation and the Infoview, including two
independent placements. Keep ordinary slider-only displays and the static
source and TeX fallbacks working.

Measure time to the first visible change and time to the final correct frame
separately. Compare the same drag on the same browser and machine. Record
worker calls, transferred bytes and orbit updates. Use those results to decide
whether partial frames or retained backgrounds are worth a protocol change.
Wait for a second concrete use case before designing a general gesture API.

## Work that can proceed independently

- **Authoring guide.** [Issue #67](https://github.com/ejgallego/verso-run/issues/67)
  can use today's slider API. Add a short runnable example showing how edits
  pause Play and how Stop and Restart affect the model.
- **Infoview.** Recheck the shared preview controller from
  [Cast #33](https://github.com/ejgallego/verso-cast/pull/33) against the
  published Cast and VIR revisions before changing pins. Test stale replies
  after a server restart, reopening a file, and worker cancellation with
  Lean VS Code extensions 0.0.244 and 0.0.246.
- **Blueprint integration.** Reassess [Run #48](https://github.com/ejgallego/verso-run/pull/48)
  against the current host before resolving its conflicts. Demonstrate a real
  call from the intended Blueprint document and rejection of stale versions.
  Keep the standalone [Infoview panel](docs/cast-infoview-design.md) available
  while module compatibility is unresolved.

## JavaScript maintenance

Count maintained source under `web/` separately from vendored code, tests and
downloaded assets. At `eb234df` this is 4,611 lines across 24 JavaScript files,
including the optional Cast host. Track changes alongside behavior. In
particular, check whether a Lean author can add another model without
editing browser code. Preserve one form validation per incoming worker
command and the
[form round trips](tests/form-wire.mjs).

## Further work

### Author and runtime diagnostics

Improve dependency-closure diagnostics where a supported callable reaches an
unavailable runtime operation. Preserve VIR's original classifier reason,
declaration/type context, and actionable wrapper guidance. Keep author errors,
reader input errors and resource failures distinct. When worker startup
fails, capture the failed resource and startup phase where available.
Test a failed first load and an explicit retry with a fresh worker.

Future interface or runtime changes require a matched source/runtime pair and
consumer qualification. Retain independent expected signatures, exact integer
boundaries, explicit retry, independent workers, and real Stop.

### Native build performance and Verso integration

Measure cold builds, warm builds and author iteration before considering
native precompilation. Preserve ordinary Git acquisition and the locked
browser runtime. Keep `compiler.postponeCompile false` until a separate
review of compiler scheduling.

Review upstream integration of the Manual highlighting helper and shared
command elaboration hooks. Keep publication and invocation outside document
elaboration. Slides must preserve fragments, source rendering, asset
collision checks and cancellation on navigation.

### Browser and accessibility qualification

Current checks cover Chromium and synthetic page lifecycle events. Test
actual back-forward cache restoration, Firefox, Safari and physical mobile
devices separately. Check the fallback on devices without WebGL2 and how
screen readers describe canvas and 3D results, which expose only a caption.

### Additional views and source editing

Readers can orbit and zoom a static 3D scene locally. Lean-driven 3D frames
remain open. New views should reuse the existing worker and publication
pipeline. Keep the optional Infoview build separate from default site builds.
Custom result presenters remain unsupported in the Infoview.

Only the Illuminate drawing-command/SVG path is qualified. General diagrams
still need the [float provider work](evidence/illuminate-gates.md).

Readers currently edit function inputs. Lean source editing and the broader
`verso-lab` project require separate compiler, interaction and lifecycle design.
