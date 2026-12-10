# Next steps

The current extension runs entry-selected pure functions from scalar inputs
(`String`, `Nat`, `Bool`, `UInt64`) in Manual, Blog Page/Post, and Slides, with
inline definitions or checked source anchors. Results display as text, typed HTML
(including Illuminate SVG), finite sequences, live automata, 2D canvases
(`CanvasView`) and WebGL2 3D scenes (`Scene3DView`). The optional Cast preview
runs the same blocks in the Lean infoview in VS Code. The
[internals](docs/internals.md) describe the implementation and exact pins;
[history](docs/history.md) records how these features arrived.

## Author and runtime diagnostics

Improve dependency-closure diagnostics where a supported callable reaches an
unavailable runtime operation. Preserve VIR's original classifier reason,
declaration/type context, and actionable wrapper guidance. Keep author errors,
reader input errors, and resource/worker failures distinct.

Future interface or runtime changes require a matched source/runtime pair and
consumer qualification. Retain independent expected signatures, exact integer
boundaries, explicit retry, independent workers, and real Stop.

## Native build performance

Measure cold/warm builds and author iteration before selecting native
precompilation. VIR's compiler-library separation is already used, but consumer
precompilation remains deferred. Preserve ordinary Git acquisition and the
locked browser runtime. Compiler scheduling is a separate change: retain
`compiler.postponeCompile false` until it is deliberately reviewed and qualified.

## Verso integration

Review upstream integration of the public Manual highlighting helper and the
shared command-elaboration hooks used by the genre adapters. Slides updates must
retain native fragments, source rendering, asset collision checks, and worker
cancellation on navigation. Keep publication and invocation outside document
elaboration.

## Browser and accessibility qualification

Qualify Firefox, Safari, physical mobile devices, accessibility, and actual
browser back-cache restoration separately. Current checks cover Chromium and
synthetic persisted-page lifecycle events; see [validation](docs/validation.md).
3D scenes need WebGL2; qualify devices without it, and screen-reader use of
canvas and 3D results, which today expose only their caption as an image label.

General Illuminate diagrams require the missing float-provider work recorded in
[evidence/illuminate-gates.md](evidence/illuminate-gates.md). The current demo
qualifies the drawing-command/SVG path.

## Source editing

Readers currently edit function inputs. Lean source editing and the broader
`verso-lab` project remain separate work; they require their own compiler,
interaction, and lifecycle design.

## Views

All built-in views (text, HTML, sequence, automaton, canvas and 3D scene) share
one pipeline across the published genres and the infoview. The worker serializes
HTML with `Preview.document` and transfers canvas and 3D buffers without copying;
thin native browser modules (`web/presenter.js`, `web/canvas.js`,
`web/scene3d.js`) draw them, with no main-thread Wasm presenter. A new view kind
should join this pipeline rather than add a separate presenter bundle.

A canvas or 3D result is computed once per Run; readers can orbit and zoom a 3D
scene, but Lean does not compute new frames. Animated and interactive 2D and 3D
views, where Lean computes each new frame, are in progress; the automaton
lifecycle (Play, Step, Stop and a warm worker) is the existing model for that.
Further animation
integration should reuse Illuminate's APIs where they fit, after qualifying its
diagram/hash provider path.

Finite traces and live automata expose typed states and ordinary Html
observations. The stack stepper shares the Lean parser and operational step
function and has native-oracle coverage. Automata retain a warm worker between
transitions; sequence selection retains its presenter without rerunning the
evaluator. Finite on-demand computation with explicit successful completion would
give the next API experiment a different lifecycle from endless automata and
precomputed traces.

## Lean infoview

The Cast preview runs every built-in view in the infoview, with per-entry
soundness checks matching `#eval`; custom result presenters are rejected there.
Its build targets stay optional, outside the default site build. See the
[infoview design](docs/cast-infoview-design.md) for its scope and follow-ups.
