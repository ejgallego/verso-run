module
public import VersoLeanRun.Blog
public import LeanRunGallery.Stills
public import LeanRunGate.Curve
import LeanRunGallery.Rules

open Verso Genre Blog VersoLeanRun.Blog
open Verso.Code.External
open LeanRunGallery.Stills

set_option compiler.postponeCompile false
set_option verso.exampleProject "."

public def LeanRunBlog.Home.poster : Lean.Html := rule 30

public def LeanRunBlog.Home.examples : Lean.Html := cards #[
  { title := "Lorenz attractor", href := "../Lorenz-attractor/", size := "large"
    type := type_of% LeanRunGallery.Lorenz.butterfly, picture := lorenz
    blurb := "Two paths start a hundred-thousandth apart. Orbit the scene to see where they separate." },
  { title := "Eight queens", href := "../Eight-queens/"
    type := type_of% LeanRunGallery.Queens.solve, picture := queens
    blurb := "Press Play and watch a backtracking search fill the board." },
  { title := "Mandelbrot explorer", href := "../Mandelbrot-explorer/"
    type := "Nat → RuntimeM (DisplayView CanvasView)", picture := mandelbrot
    blurb := "Raise the iteration limit. Lean continues the orbits it has already started." },
  { title := "Lissajous curves", href := "../Lissajous-curves/"
    type := "Nat → RuntimeM (DisplayView CanvasView)", picture := curve
    blurb := "Change either frequency while the point is moving." },
  { title := "Game of Life", href := "../Game-of-Life/", light := true
    type := type_of% LeanRunSequence.Life.lifeView, picture := life
    blurb := "Type a seed, then play or step through the generations." },
  { title := "Stack stepper", href := "../Stack-stepper/", light := true
    type := type_of% LeanRunSequence.Examples.stackView, picture := stack
    blurb := "Write a small program and inspect the stack around each instruction." },
  { title := "A sort with its proof", href := "../Proved-sorting/", light := true, size := "full"
    type := type_of% LeanRunGallery.Sorting.watch, picture := sorting
    theorem? := some (type_of% LeanRunGallery.Sorting.sort_correct)
    blurb := "Browse every insertion. Lean checked this theorem about the sort when it built the page." }]

#doc (Page) "Lean that runs on the page" =>

Publish a Lean function in a Verso manual, blog or slide deck. Readers change
its input and run it in their browser, with nothing to install.

::::htmlDiv (class := "stage")

```leanRunAnchor rules (module := LeanRunGallery.Rules) (entry := LeanRunGallery.Rules.explore) (input := "30") (label := "Starting rule")
/-- Three neighbours form a number from 0 to 7.
That bit of the rule is the new cell. -/
def next (rule : Nat) (row : Row) : Row :=
  row.mapIdx fun i centre =>
    let left  := i > 0 && row[i - 1]!
    let right := row[i + 1]?.getD false
    rule.testBit <| 4 * left.toNat
      + 2 * centre.toNat + right.toNat

/-- Let the reader choose the rule. -/
def explore (rule : Nat) :
    RuntimeM (DisplayView CanvasView) :=
  let rule := (min rule 255).toUInt32
  (model next).slider
    { label := "Rule", max := 255, value := rule }
    .choose
```

:::blob LeanRunBlog.Home.poster
:::

Run it, then drag the slider through all 256 rules. Rule 90 draws Sierpiński's
triangle, and rule 110 is Turing complete.
[See the whole example](../Cellular-automata/).

::::

# Examples

The return type decides what readers get: a canvas with sliders, a recording
to step through, or a scene to turn.

:::blob LeanRunBlog.Home.examples
:::

# Plain values work too

 * [Exact natural numbers](../Exact-natural-numbers/) double a value beyond JavaScript's exact integers.
 * [HTML greeting](../HTML-greeting/) returns markup and escapes what the reader types.
 * [Illuminate diagrams](../Illuminate-diagrams/) lay out a chain of nodes as SVG.
 * [Typed inputs](../Typed-inputs/) give a `Bool` a choice and a `UInt64` a decimal field.
 * [Try Stop](../Try-Stop/) interrupts a calculation that would run for hours.

# Four places to run it

 * *Manual.* Chapters with definition links and TeX output.
   [Explore the manual](../Cellular-automata/) or [see its source anchors](../Anchored-source/).
 * *Blog.* Pages and dated posts. [Try a runnable page](page/) or
   [read the runnable post](notes/2026-10-8-running-lean-in-a-post/).
 * *Slides.* Leaving a slide stops its example. [Try the runnable slides](../slides/).
 * *Editor.* The [Lean infoview demo](https://github.com/ejgallego/verso-run/tree/main/demo/infoview#readme)
   runs the same blocks in VS Code as you edit them.

# Write your own examples

The [User guide](../guide/) goes from an empty project to a published page.
The [View API reference](../api/) covers sequences, live displays, canvases and 3D scenes.
