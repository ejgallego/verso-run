# Validation and retained evidence

The main acceptance suite exercises the real native generator and the real
Chromium worker. It compares edited-input results with a native Lean oracle,
rather than treating successful loading as proof that an example works.

## Client library boundary

`tests/client.py` checks that each module is in the source directory owned by its
Lake library and verifies the import boundaries. It then builds a plain Lean producer and
native resource carrier in the root Lake workspace. The standalone binary
publishes without a Verso document or project marker. Direct VIR workers compare
finite traces, live UInt64 wraparound, and independent sessions with native
results at root and nested URLs. The upstream HTML quoter and host-validation
import limits are described in [internals](internals.md#library-boundaries).

## Generated View API reference

`tests/api-reference.py` builds the selected view modules with Verso's literate
HTML pipeline. It checks navigation, declaration anchors, search, root and nested
URLs, desktop and mobile layouts, and examples that remain readable without
JavaScript. The mutation gate edits and restores module prose to check that the
HTML refreshes even when the public olean hash is unchanged. It also checks
stylesheet loading and distinct code and link styling in light and dark themes,
including edits and restoration of the stylesheet alone. The packaged reference
is checked again before Pages upload. Build and preview commands are in
[Contributing](../CONTRIBUTING.md#generated-library-reference).

## What the suite checks

- The tests check form-metadata round trips and reject unsupported combinations.
  Native form tags match the browser controls and structured result contracts.
- Publication bindings are idempotent and scoped to each document. Conflicting
  signatures, packs, or callables reject in either order, report both source
  locations, and fail before publication writes.
- Every browser description has exactly six reader/invocation fields and resolves
  published bindings in both Manual HTML layouts, Blog Page/Post, and Slides.
  Native genre collectors retain producer ownership and source locations.
- Entry-selected exports work without author annotations. The checks cover
  type-derived result display, unannotated imported producers, and document-owned
  scalar and HTML wrappers.
- Text, Unicode, exact natural numbers, calculator traces and bounds, typed
  HTML escaping and isolation, and Illuminate SVG markup and geometry.
- Independent forms and repeated placements, real Stop, pending-load cancellation,
  stale-result suppression, explicit retry, and preview cleanup.
- Author diagnostics, source locations, unsupported interfaces and dependency
  closures, compiler signatures, and rejection before invocation.
- Native-only embedded generation, copied sites at root and nested URLs, both HTML
  layouts, source without JavaScript, and TeX output.
- Source and helper invalidation with identity restoration; missing or duplicate
  stock registrations and logical-ID conflicts; and relocated carrier source and
  build roots.
- Rejected replacements and wrong producer registrations after a successful build,
  including preservation of the last accepted publication.
- Imported scalar anchors, semantic entry membership, checked source bodies,
  native definition links, and duplicate/unclosed/stale-anchor rebuild rejection.
- Inline Page/Post/Slides definitions, retained namespaces and repeated selection,
  scalar and HTML authoring, native source, and source-located rejection diagnostics.
- Blog Page/Post typed collection, native-only publication, malformed metadata,
  nested asset URLs, automatic typed HTML, no-JavaScript source, and the combined landing.
- Blog draft policy for root collection/planning and nested native generation:
  hidden drafts require no bundle; shown drafts require registration before writes.
- Slides typed collection, one formatter/Run runtime inventory, asset collisions
  before output, native fragments, visibility cancellation, keyboard submission,
  pending-load guards, and readable static source.
- Typed frames and sequences, imported forwarding exports, independently classified
  `Preview.RenderedSequence` contracts, every native frame, exact stacks and
  errors, playback and replay, slider and keyboard selection, reruns that keep the old
  trace until the new one replaces it, independent placements, and stale
  listeners.
- Game of Life rules and parsing, exact native generations, SVG views, edited seeds,
  and invalid-input recovery.
- Built-in 2D `CanvasView` pixel buffers and vector overlays and interactive 3D
  `Scene3DView` WebGL2 scenes across Manual, Blog, Slides, and the Cast infoview.
- Raw Html/sequence/automaton scripts, event handlers, external embedded
  resources, top navigation and form submission under Lean's `Preview.document`
  CSP policy.

The [contributor guide](../CONTRIBUTING.md) gives commands and explains mutation
test isolation. CI also cold-builds the independently pinned
[author starter](../examples/manual-starter/README.md) without Lake artifact-cache
reuse and runs its 11 checks. The starter acquires the public revision in its
[Lake file](../examples/manual-starter/lakefile.lean) and its matching runtime.
The guide test checks the five files readers copy against that same revision
and toolchain before building them in a fresh directory.

Full acceptance includes the Illuminate SVG example as well as scalar, HTML,
finite, and live views. Partial builds and client results do not establish full
demo acceptance. The starter and guide project use Lean 4.37.1.
The candidate integration test checks the revision under review. Exact project
dependencies are listed in the
[dependency table](internals.md#pinned-dependencies).

Publication loading cancellation is qualified before any response, with fresh-fetch
retry and concurrent placements. The browser test also checks actual public promise
settlement; runtime-Wasm cancellation remains a separate test.

The combined-site gate covers typed, inline, sequence and Life examples and compares all eight shared
JavaScript files in every genre. `verso-run-build.json` records the generator's exact
source/dependency/runtime identities; a hosted run requires the deployed revision and
a clean build using `tests/pages-smoke.py --revision COMMIT`.

## Current qualification

The current campaign covers the sequence and typed-rendering libraries, the
stack stepper, and Game of Life, along with binding conflicts and browser metadata
projection. Command logs and results go to the selected output directory. CI
artifacts identify the source revision that passed the full qualification gates.

For all 40 built-in input and presentation combinations, tests compare the
expected VIR contract with an independently classified Lean declaration.
Renaming arguments preserves the contract. Changing the arity, argument type,
result type or effect must fail the comparison.
Sequence frames use typed VIR transport for exact integers and share a 65,536
UTF-16-code-unit output budget. Custom result presenter tests hold a renderer
module import open to check the deadline, Stop, retry of the same pending
import, and handling of a late rejection. Raw-markup checks exercise
`VersoLeanRun.Preview.document` through the HTML, sequence, and automaton views
rather than relying only on interpolated-text escaping.

Life's known-pattern tests check still lifes, oscillation, extinction, glider
translation, and dead boundaries. Browser tests compare exercised generations
with native Lean across all genres at root and nested paths. The dense-board case
checks the output budget; invalid seeds remain Lean errors with explicit recovery.

Run `lake build`, followed by `lake test -- --mutations --output _out/acceptance`.
The suite writes command logs and `results.json` to that ignored directory.
CI uploads `_out/` as an artifact; consult the
[CI runs](https://github.com/ejgallego/verso-run/actions/workflows/ci.yml) for
fresh-checkout validation and deployment results.

Earlier per-PR counts and qualification checkpoints are linked from
[project history](history.md#lean-authored-views-and-pre-merge-consolidation). They
describe their own immutable revisions, not this integration automatically.

Generated JSON reports, logs, and prototype screenshots have been removed from
the source tree. Earlier records remain in Git history at `23f449e`; they describe
their own revisions, not the current checkout. The written
[Illuminate qualification](../evidence/illuminate-gates.md) and
[typed-form review](../evidence/typed-forms-claim.md) retain their scope and limits.
The [README illustration](images/illuminate-desktop-4.png) is documentation artwork.

## Qualification limits

Browser execution is qualified in Chromium. Firefox, Safari, physical mobile
devices, and assistive-technology audits remain outside this evidence.
The cached-page handler is tested with a persisted `PageTransitionEvent`;
actual browser back-cache restoration remains unqualified.

General Illuminate diagram compilation is also unqualified. Only the documented
drawing-command/SVG path is supported by this demo.

The live Life gate compares native and worker frames past generations 12 and 128,
exercises Play/Pause/Step and Stop/restart, and checks that updating a frame keeps
the DOM size constant. Native known-pattern tests remain independent of that
agreement oracle. Scheduler tests hold transitions open to qualify backpressure,
pause, delay changes, finite completion, reset generations, and failure recovery.

Live preview tests hold a staged iframe load while asserting that the previous
visible document and label remain unchanged. Stop must discard that pending swap.
Seed drafts are checked during active playback, including explicit Restart and
resumption with the new model. Short showcase source is visible by default;
Life includes checked anchors for its transition, state, and SVG view.

The review gate checks hiding after a load completes but before its two animation
frames, hiding while a load is pending, Stop during late callbacks, and listener
cleanup. Browser cases retain the model after backgrounding, cancel a pending
Restart resumption, reject events from retired controls, and keep error sessions
stoppable. Native trace/replay checks cover zero transitions, repeated states,
labels, failures, independent cursors, and escaped text. The UInt64 demo exercises
`List.scanl` and cyclic replay in real workers.
Visibility races use controlled visibility events and suspended paint callbacks
around real iframe loads; they do not qualify operating-system tab throttling.
