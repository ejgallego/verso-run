module
public import VersoLeanRun
open Verso Genre Manual InlineLean VersoLeanRun
set_option compiler.postponeCompile false

#doc (Manual) "Authoring runnable examples" =>

%%%
tag := "guide-authoring"
file := "authoring"
%%%

A Run block displays Lean code alongside controls for calling a function.
The `entry` argument names the function, and its Lean type determines the input
control and result display. The document build prepares it for browser execution.

# A runnable function
%%%
tag := "guide-authoring-basic-block"
%%%

A `leanRun` block pairs a function with an input field and a result display.
This function returns a greeting:

```leanRun (entry := Demo.greet) (input := "Ada")
public def Demo.greet (name : String) : String :=
  "Hello, " ++ name
```

The `entry` argument names `Demo.greet`, and `input` sets the field to `Ada`.
Run calls the function with the text in that field and displays `Hello, Ada`.
Changing the name and pressing Run again produces a new greeting.

In a Manual chapter, the definition belongs in a fence labelled `leanRun`:

````
module
public import VersoLeanRun
open Verso Genre Manual VersoLeanRun
set_option compiler.postponeCompile false

#doc (Manual) "My runnable chapter" =>

```leanRun (entry := Demo.greet) (input := "Ada")
public def Demo.greet (name : String) : String :=
  "Hello, " ++ name
```
````

{ref "guide-authoring-setup"}[Project setup and publication]
provides the remaining files and build commands for this chapter.
{ref "guide-blog"}[Blog] and {ref "guide-slides"}[Slides] use the same block syntax
with their own adapter imports.

# Inline and imported functions
%%%
tag := "guide-authoring-code-placement"
%%%

A function can be defined inside `leanRun`, as above, or
{ref "guide-authoring-imported-functions"}[imported from a Lean module].
Definitions, namespaces, and open declarations in Run blocks remain available
in later Run blocks. Several blocks can call the same function with different
initial inputs; each embedded example runs independently.

The code displayed with the controls is the content of the block. For an
imported function, {ref "guide-authoring-source-quotations"}[`leanRunAnchor`]
can display a checked quotation of its implementation. This uses source from
the document's own project and checks that the quotation still matches it.
Both block types provide the same input controls and result displays.
Ordinary `lean` blocks display code without Run controls.

# Inputs and displays
%%%
tag := "guide-authoring-result-types"
%%%

The function's type chooses the input control and the display.
{ref "guide-reference"}[The leanRun block] lists every supported type, the
block's arguments and their limits.

A `String` result appears as plain text, even when it contains markup. Return
`Lean.Html` to display HTML or SVG:

```leanRun (entry := Demo.card) (input := "Ada")
public def Demo.card (name : String) : Lean.Html :=
  html%{<h2>Hello, {name}!</h2>}
```

Lean's typed HTML syntax escapes interpolated text and attributes. Entering a
name containing `<b>&` displays those characters as text in the heading.
Raw HTML nodes remain an explicit author choice.

The result appears in a frame that the browser cannot size to its content.
Larger results scroll within the frame, and readers can drag its lower edge to
resize it. The `height` argument sets a different initial height, so a small
card does not leave empty space and a tall diagram does not need scrolling.
A canvas uses the dimensions in its `CanvasView` and scales down to fit the page.

An input edit marks a result as out of date. A new call keeps the old result,
dimmed, until the new one replaces it. Stop and a failed call clear it.
Errors appear as plain text.

Live displays add sliders. `Display.slider` binds one integer and
`Display.controls` binds a record of integers. Moving any slider pauses playback
and sends the current values together. During a drag, the number after the arrow
is the new target. The number before it is the target for the visible frame.
Once they match, only one number remains. The frame label describes how far Lean
has progressed. The model keeps its state until the reader stops or restarts it.
Try changing both frequencies in [Lissajous curves](../Lissajous-curves/), or see
the [live display reference](../api/VersoLeanRun/DisplaySession/) for the model.

# Imported functions
%%%
tag := "guide-authoring-imported-functions"
%%%

Shared functions can live in ordinary Lean modules. For example,
`Examples/Arithmetic.lean` can contain:

```
module
public def Examples.twice (n : Nat) : Nat := n + n
```

The document imports the module and selects its function with `leanRun`:

````
module
public import VersoLeanRun
import Examples.Arithmetic
open Verso Genre Manual VersoLeanRun
set_option compiler.postponeCompile false

#doc (Manual) "Shared arithmetic" =>

```leanRun (entry := Examples.twice) (input := "21")
#check Examples.twice
```
````

`#check Examples.twice` asks Lean for the imported function's type. In the
published document, the source panel shows this reference, with the type
available on hover. The Run button calls `Examples.twice` with the input value.
Blog and Slides support imported functions in the same way.
Several documents can reuse one implementation without adding source markers or
quoting its body.

Publish the *document module's* resource bundle for both imported and inline functions.
It includes the selected function and its compiled dependencies; the source
module needs no VIR export marker or separate bundle registration. Imported
functions use the same controls and result displays as inline definitions.
See {ref "guide-authoring-setup"}[Project setup and publication] for the project setup
and the publishers for each genre.

# Project setup and publication
%%%
tag := "guide-authoring-setup"
%%%

The {ref "guide-authoring-basic-block"}[greeting chapter] can become a small
standalone project. Install
[elan](https://github.com/leanprover/elan) and create a directory for these five
files. The toolchain and dependency are pinned together in this recipe;
copy these values into the project as shown.

`lean-toolchain`:

```
leanprover/lean4:v4.37.0-rc2
```

`lakefile.lean`:

```
import Lake
open Lake DSL

require verso_run from git
  "https://github.com/ejgallego/verso-run" @
  "f2ca187f0d34e4ec14ff6b592d44c8ffe76a504a"

package my_manual

lean_lib MyChapter where
  roots := #[`MyChapter]

lean_lib MyResources where
  roots := #[`MyResources]
  needs := #[`+MyChapter:virResourcePack]

@[default_target]
lean_exe «my-manual» where
  root := `Main
```

Save the complete chapter from {ref "guide-authoring-basic-block"}[A runnable function]
as `MyChapter.lean`, beside the Lake file. It contains the imports, `#doc`
declaration, and greeting function. Keep `compiler.postponeCompile false` in
runnable document modules.

The document build compiles its selected functions and their dependencies into
a resource bundle. The `needs` entry prepares that bundle before compiling a
separate module that embeds it:

`MyResources.lean`:

```
module
public import Vir.Resources.Assets

public def MyResources.resources : Vir.Resources.ResourceSet :=
  include_vir_assets (modules := #[MyChapter])
```

The native generator imports both the chapter and its resources. The chapter
must not import `MyResources`, since that would create a build dependency cycle.
Pass the complete `include_vir_assets` result to the publisher:

`Main.lean`:

```
import MyChapter
import MyResources
import VersoLeanRun.Publish

open Verso Genre Manual

def main := manualMain (%doc MyChapter)
  (extraSteps := [VersoLeanRun.publish MyResources.resources])
```

Run these commands from the directory containing the five files. Code blocks
scroll horizontally when a line does not fit:

```
lake update
lake build
lake exe my-manual --output _out
python3 -m http.server 8795 --bind 127.0.0.1 \
  --directory _out/html-multi
```

Open [http://127.0.0.1:8795/](http://127.0.0.1:8795/) and press Run to display
`Hello, Ada`. Lake acquires the matching runtime; no separate Wasm build is
needed. Keep the generated `lake-manifest.json` with the project to record its
resolved dependencies.

You can also copy the [Manual starter](https://github.com/ejgallego/verso-run/blob/main/examples/manual-starter/README.md).
It uses the same toolchain and extension revision and adds a typed HTML example.

Additional chapters follow the same pattern: register their document libraries,
add their resource prerequisites and include their modules in the resource set.
For other genres, use the {ref "guide-blog-publish-a-site"}[Blog site] or
{ref "guide-slides-publish-a-deck"}[Slides deck] publisher. The
[resource integration notes](https://github.com/ejgallego/verso-run/blob/main/docs/internals.md#resource-ownership-and-site-integration)
explain how the build and publication steps fit together.

Live displays and automata use a Lean playback controller on the page.
When adding one to a Manual built with this checkout, enable WebAssembly
compilation in the generator. The publisher checks the document and
includes the controller automatically.

```
def main := manualMain (%doc MyChapter)
  (config := { contentSecurityPolicy := { allowWebAssemblyCompilation := true } })
  (extraSteps := [VersoLeanRun.publish MyResources.resources])
```

Without that setting, publishing a Manual with a live example fails.
The greeting above and recorded sequences work with the default page policy.
The model still runs in a dedicated worker, so Stop can interrupt a long step.

# Checked source quotations
%%%
tag := "guide-authoring-source-quotations"
%%%

`leanRunAnchor` displays a checked quotation of an imported implementation. It
checks that the selected function is defined in the quoted region and that the
quotation matches the source. The same `Examples/Arithmetic.lean` module can
provide such a region with standard Verso source markers:

```
module
-- ANCHOR: twice
public def Examples.twice (n : Nat) : Nat := n + n
-- ANCHOR_END: twice
```

Import the source module into the document. Verso's project and module defaults
can shorten repeated blocks:

````
import Examples.Arithmetic
set_option verso.exampleProject "."
set_option verso.exampleModule "Examples.Arithmetic"

```leanRunAnchor twice (entry := Examples.twice) (input := "21")
public def Examples.twice (n : Nat) : Nat := n + n
```
````

Explicit `(project := ".")` and `(module := Examples.Arithmetic)` arguments remain
available. The entry must be defined in the selected anchor, public and executable.
The body must match the source region. Verso suggests a replacement when the
body is stale and can fill in an empty body. Anchor comments are not displayed.

The quotation stays in the document's source file. When the implementation
changes, stale quoted code fails the build until it is updated; Verso's replacement
suggestion supplies the current source. A region can contain several declarations,
and `entry` selects the one to run.

Anchored calls use the same document-owned resource bundles described above.
Checked runnable anchors require the source module to belong to the document's
own project.

Input, `+multiline` and `+collapsed` work across Manual, Blog and Slides. Standard
source options such as `-showProofStates` and `-defSite` remain available. Open
`Verso.Code.External` for the ordinary `anchor` block. Use `-defSite` on repeated
Manual displays when another block already owns the desired definition target.
An ordinary `anchor` can show the same source without a Run form.

`leanRun` defines or reuses a function directly in any of the three genres.
Namespaces, open declarations, and definitions remain available in later Run blocks.
`leanRunAnchor` is optional when the document needs a checked source quotation.
Each genre retains native source styling and links. See
{ref "guide-blog"}[Blog authoring] and {ref "guide-slides"}[Slides authoring].

# Recorded sequences
%%%
tag := "guide-authoring-sequences"
%%%

A sequence records labelled states that readers can browse in either direction.
An automaton computes each new state on demand. Both are optional helpers for
functions that need more than a single result.

The models can live in an ordinary Lean module, with no document directives or
publication setup:

```
module
public import VersoLeanRun.Views
open VersoLeanRun
```

For example, this function records two text frames:

```lean -keep
public def Demo.greetingSteps
    (name : String) : Sequence String :=
  { initial := { label := "Start", content := name }
    steps := #[{ label := "Greeting",
                 content := "Hello, " ++ name }] }
```

The document imports that module and uses the same `leanRun` fence as for other
functions:

````
```leanRun (entry := Demo.greetingSteps) (input := "Ada")
#check Demo.greetingSteps
```
````

Run computes the whole trace. Play advances through the recorded steps and
pauses at the end or on an error. Replay starts again at the first step.
The Delay control sets the wait between steps, initially one second.

Readers can drag the slider, select a labelled tab, or use Previous and Next.
These actions pause playback and show the selected frame immediately. With a
tab focused, the arrow keys move one step and Home and End select the first
and last steps. None of these actions runs Lean again.

Hiding the page pauses playback. Editing the input marks the trace as out of
date. The next Run keeps it on screen, dimmed, while computing a new trace.
Stop clears the trace. Try these controls in the
[stack-machine demo](../Stack-machine/).

A displayed sequence contains 1–128 frames. Labels, content, and error messages
share the 65,536 UTF-16 code unit result limit. Oversized results are rejected
rather than shortened. Frame content uses the same isolated preview as HTML
results; labels and errors appear as text.

The [Finite sequences reference](../api/VersoLeanRun/Sequence/) explains
construction, mapping, and rendering. It includes `Sequence.iterate`, which
records repeated applications of a transition, and
[error views](../api/VersoLeanRun/Sequence/#Errors) for inputs that cannot
produce a recording.

# Live automata
%%%
tag := "guide-authoring-automata"
%%%

An `Automaton α` holds an initial state and a pure transition `α → α`. This
counter adds one whenever the reader advances:

```lean -keep
public def Demo.counter
    (seed : Nat) : Automaton Nat :=
  { initial := seed, step := (· + 1) }
```

In a document that imports the counter's module, this block provides playback
controls:

````
```leanRun (entry := Demo.counter) (input := "10")
#check Demo.counter
```
````

The numeric state uses the default text display. No call to `.view` is needed.
For custom HTML or SVG, return `(Demo.counter seed).view render` from a separate entry.
The [Live automata reference](../api/VersoLeanRun/Automaton/)
shows rendering, step labels, and error reporting.

Each live step runs Lean in the worker. Delay sets the wait after each
frame appears, initially 0.2 seconds. A slow step takes as long as it needs.
A live view keeps its current model and offers forward steps only.

Opening the page leaves the example idle.

:::table +header
*
  * Action
  * Model and playback
*
  * Page load or first slide entry
  * Ready; no model or playback starts.
*
  * Run
  * Create the initial model, paused.
*
  * Play / Step
  * Advance continuously / advance once while paused.
*
  * Pause or hide the tab
  * Keep the model; an already requested transition may finish.
*
  * Return to the tab
  * Stay paused.
*
  * Edit input
  * Keep running the current model; edits are a draft.
*
  * Restart
  * Apply the draft to a fresh model; resume only if previously playing. The old
    board stays, dimmed, until the new model's first state replaces it.
*
  * Stop or leave the example, including navigating away
  * End the run and clear the view.
:::

Hiding the tab, Stop, and leaving the example cancel any pending restart
resumption. Showing the tab again does not resume playback. A seed whose first
frame is an error reports Invalid input and shows its message under the seed. A later
error frame reports Failed, keeps the last state and disables Play and Step;
Stop still ends the run.

Each example has independent state. An ordinary automaton computes its next state
without automatically recording the earlier ones. Cyclic replay keeps its saved
recording, and a model or custom view can retain additional data. Play waits for
each transition to finish before starting the next, with no fixed step limit.
Each frame has the same string limit and HTML preview restrictions as a sequence
result. Stop can interrupt a transition that has not finished.

In the [Game of Life demo](../Game-of-Life/), a slider controls how many
generations Lean computes at each step. The simulation keeps running even
when the board stops changing. Use a sequence if readers need to revisit
earlier states.

# Live displays with a slider
%%%
tag := "guide-authoring-live-displays"
%%%

A live display can respond to the reader between steps. This counter moves
one step at a time towards a target. Moving the slider changes the target
without resetting the count.

```leanRun (entry := Demo.approach) (input := "5") (label := "Starting target") (height := 100)
public structure Demo.Counter where
  count : Nat
  target : Nat

public inductive Demo.CounterEvent where
  | choose (target : Nat)
  | tick

public def Demo.approach (seed : Nat) :
    Lean.Vir.RuntimeM (DisplayView Lean.Html) :=
  let model : Display Demo.Counter Demo.CounterEvent Lean.Html := {
    initial := { count := 0, target := 0 }
    update := fun s event => match event with
      | .choose target => { s with target }
      | .tick =>
        if s.count < s.target then { s with count := s.count + 1 }
        else { s with count := s.count - 1 }
    observe := fun s =>
      let label := if s.count == s.target then "At target"
        else if s.count < s.target then "Counting up" else "Counting down"
      { label, content := .text (toString s.count) }
    next := fun s => if s.count == s.target then .idle else .step .tick }
  let start := (min seed 20).toUInt32
  model.slider { label := "Target", max := 20, value := start } .choose
```

Select *Run* to start at 0 with a target of 5. Try *Step* twice, then
move the slider to 0. Select *Play* to count back down.
Moving the slider during playback pauses the counter.

The `Display` model has four parts:

 * `initial` is the state before the first event.
 * `update` computes the new state from the current state and an event.
 * `observe` returns the label and content to show for a state.
 * `next` says what *Step* and *Play* do. Here `.step .tick` sends a `.tick`
   event. At the target, `.idle` hides the playback buttons until you choose
   a different target.

`Display.slider` adds the slider to the model. It sends a `.choose` event with
its starting value, and again each time the reader moves it.

*Restart* resets the count to 0 and reads the starting target from the
input field, up to a maximum of 20. *Stop* ends the run and clears the display.

The [live display reference](../api/VersoLeanRun/DisplaySession/) explains
how to bind several sliders to one event and refine a frame automatically.

# Rendering and model operations
%%%
tag := "guide-authoring-view-operations"
%%%

The [View API reference](../api/) covers operations for adapting these models:

- [Frames](../api/VersoLeanRun/Frame/) pair content with a label and an optional
  error message.
- [Finite sequences](../api/VersoLeanRun/Sequence/) support mapping and custom
  rendering without rerunning the computation.
- [Live automata](../api/VersoLeanRun/Automaton/) can record a bounded trace,
  repeat a saved sequence, or build a display from the step number and state.

HTML renderers can also use Illuminate's drawing-command/SVG output. Its full
animation compiler is not qualified on the current runtime; see the
[Illuminate support limits](https://github.com/ejgallego/verso-run/blob/main/evidence/illuminate-gates.md).

# Migration notes
%%%
tag := "guide-authoring-migration"
%%%

For documents written against older versions:

- Remove redundant `@[vir_export]` markers and `output` options.
- Return `Html` directly from functions that previously serialized HTML to a
  `String`.
- For anchors, register the document module's resources instead of a separate
  bundle for the imported source module. Pass the complete `include_vir_assets`
  result to the publisher, as described in
  [resource integration](https://github.com/ejgallego/verso-run/blob/main/docs/internals.md#resource-ownership-and-site-integration).
