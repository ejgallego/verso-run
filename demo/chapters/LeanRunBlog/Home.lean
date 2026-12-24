module
public import VersoLeanRun.Blog
public import LeanRunGallery.Stills
import LeanRunGallery.Rules

open Verso Genre Blog VersoLeanRun.Blog
open Verso.Code.External
open LeanRunGallery.Stills

set_option compiler.postponeCompile false
set_option verso.exampleProject "."

public def LeanRunBlog.Home.poster : Lean.Html := rule 30

public def LeanRunBlog.Home.examples : Lean.Html := cards #[
  { title := "Lorenz attractor", href := "../Lorenz-attractor/", size := "large"
    code := excerpt (include_str "../LeanRunGallery/Lorenz.lean") "def flow", picture := lorenz
    blurb := "Two paths follow these equations from almost the same point. Orbit the scene to see where they separate." },
  { title := "Game of Life", href := "../Game-of-Life/"
    code := excerpt (include_str "../LeanRunGallery/Life.lean") "def rule", picture := life
    blurb := "Edit the glider gun, then play or step through its generations." },
  { title := "Mandelbrot set", href := "../Mandelbrot-set/"
    code := excerpt (include_str "../LeanRunGallery/Mandelbrot.lean") "def next", picture := mandelbrot
    blurb := "Move a point and follow its orbit across the set." },
  { title := "Eight queens", href := "../Eight-queens/"
    code := excerpt (include_str "../LeanRunGallery/Queens.lean") "def safe", picture := queens
    blurb := "Watch a search place queens and take them back." },
  { title := "Lissajous curves", href := "../Lissajous-curves/"
    code := excerpt (include_str "../LeanRunGallery/Lissajous.lean") "def point", picture := curve
    blurb := "Change either number while the point is moving." },
  { title := "Stack machine", href := "../Stack-machine/", light := true
    code := excerpt (include_str "../LeanRunGallery/Stack.lean") "def step", picture := stack
    blurb := "Write a small program and inspect the stack around each instruction." },
  { title := "A sort with its proof", href := "../Proved-sorting/", light := true, size := "full"
    code := excerpt (include_str "../LeanRunGallery/Sorting.lean") "def insert", picture := sorting
    theorem? := some (type_of% LeanRunGallery.Sorting.sort_correct)
    blurb := "Step through every insertion. Lean checked this theorem about the sort when it built the page." }]

#doc (Page) "Lean that runs on the page" =>

Publish a Lean function in a Verso manual, blog or slide deck. Readers change
its input and run it in their browser, with nothing to install.
The [manual](../guide/reference/) describes the `leanRun` block and the types it supports.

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

def explore (rule : Nat) :
    RuntimeM (DisplayView CanvasView) :=
  play next rule
```

:::blob LeanRunBlog.Home.poster
:::

Run it, then drag the slider through all 256 rules. `next` computes each row of
the picture from the row above it. [See the whole example](../Cellular-automata/).

::::

# Examples

Each picture is a result of the code under it.

:::blob LeanRunBlog.Home.examples
:::

# Write your own

The function's type decides what readers get. Text, HTML, a canvas, a 3D scene,
a recording to step through and a live display with sliders are all ordinary
Lean values.

 * [The leanRun block](../guide/reference/) lists the supported types, arguments and limits.
 * [User guide](../guide/) goes from an empty project to a published page.
 * [View API reference](../api/) covers sequences, live displays, canvases and 3D scenes.

# Where it runs

 * *Manual.* The [examples](../Cellular-automata/) are chapters of a Verso manual.
 * *Blog.* Pages and dated posts. [Try a runnable page](page/) or
   [read the runnable post](notes/2026-10-8-running-lean-in-a-post/).
 * *Slides.* Leaving a slide stops its example. [Try the runnable slides](../slides/).
 * *Editor.* The [Lean infoview demo](https://github.com/ejgallego/verso-run/tree/main/demo/infoview#readme)
   runs the same blocks in VS Code as you edit them.
