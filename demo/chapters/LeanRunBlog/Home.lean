module
public import VersoLeanRun.Blog
public import LeanRunGallery.Stills
import LeanRunGallery.Rules

open Verso Genre Blog VersoLeanRun.Blog
open Verso.Code.External
open LeanRunGallery.Stills

set_option compiler.postponeCompile false
set_option verso.exampleProject "."

namespace LeanRunBlog.Home

public def poster : Lean.Html := rule 30

private def cardLink (picture : Lean.Html) (href title blurb : String) (light := false) : Lean.Html :=
  html%{<a href={href}>
    <div class={if light then "plate light" else "plate"} aria-hidden="true">{picture}</div>
    <strong>{title}</strong>
    <span class="blurb">{blurb}</span></a>}

public def lorenzLink := cardLink lorenz "../Lorenz-attractor/" "Lorenz attractor"
  "Follow two paths that start close together and see how far apart they end up."

public def lifeLink := cardLink life "../Game-of-Life/" "Game of Life"
  "Edit the starting pattern and watch the cells change from one generation to the next."

public def mandelbrotLink := cardLink mandelbrot "../Mandelbrot-set/" "Mandelbrot set"
  "Move the white dot to see how much the orbit changes near the edge of the set."

public def queensLink := cardLink queens "../Eight-queens/" "Eight queens"
  "Follow the search as it places queens on the board and backtracks when it runs out of moves."

public def curveLink := cardLink curve "../Lissajous-curves/" "Lissajous curves"
  "Adjust the horizontal and vertical frequencies as the point traces a curve."

public def stackLink := cardLink stack "../Stack-machine/" "Stack machine"
  "Write a short program and compare the stack before and after each instruction." (light := true)

public def sortingLink := cardLink sorting "../Proved-sorting/" "Insertion sort with a proof"
  "Step through the sort, then see why the result is ordered and contains exactly the original values." (light := true)

end LeanRunBlog.Home

#doc (Page) "Run Lean in your browser" =>

An [elementary cellular automaton](https://en.wikipedia.org/wiki/Elementary_cellular_automaton)
is a row of cells that are either alive or dead. At each step, a rule determines
the next state of each cell from its current state and its two neighbours. The Lean
function `next` below computes one step. The picture starts with a single live cell
at the top and adds a new row for each step.

::::htmlDiv (class := "stage")

```leanRunAnchor rules (module := LeanRunGallery.Rules) (entry := LeanRunGallery.Rules.explore) (input := "30") (label := "Starting rule")
/-- Read the three cells above as a number.
Use it to pick a bit from the rule. -/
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

Select *Run*, then move the slider to 90. Look for smaller triangles
inside the large one.
[How the rules work](../Cellular-automata/)

::::

# More examples

:::::html ul (class := "gallery")

::::html li (class := "large")

:::blob LeanRunBlog.Home.lorenzLink
:::

```anchorTerm lorenz (module := LeanRunGallery.Lorenz)
def flow (p : Vec3) : Vec3 :=
  { x := 10 * (p.y - p.x)
    y := p.x * (28 - p.z) - p.y
    z := p.x * p.y - 8 / 3 * p.z }
```

::::

::::html li

:::blob LeanRunBlog.Home.lifeLink
:::

```anchorTerm life (module := LeanRunGallery.Life)
def rule (alive : Bool)
    (neighbours : Nat) : Bool :=
  neighbours == 3 ||
    (alive && neighbours == 2)
```

::::

::::html li

:::blob LeanRunBlog.Home.mandelbrotLink
:::

```anchorTerm mandelbrot (module := LeanRunGallery.Mandelbrot)
def next (c z : Complex) : Complex :=
  { re := z.re * z.re - z.im * z.im + c.re
    im := 2 * z.re * z.im + c.im }
```

::::

::::html li

:::blob LeanRunBlog.Home.queensLink
:::

```anchorTerm queens (module := LeanRunGallery.Queens)
def safe (column : Nat)
    (queens : List Nat) : Bool :=
  queens.zipIdx.all fun (q, i) =>
    let rows := i + 1
    q != column && q + rows != column
      && column + rows != q
```

::::

::::html li

:::blob LeanRunBlog.Home.curveLink
:::

```anchorTerm lissajous (module := LeanRunGallery.Lissajous)
def point (a b : Nat) (t : Float) :
    Point :=
  { x := Float.cos (a.toFloat * t)
    y := Float.sin (b.toFloat * t) }
```

::::

::::html li

:::blob LeanRunBlog.Home.stackLink
:::

```anchorTerm stack (module := LeanRunGallery.Stack)
def step : Instruction → List Nat →
    Option (List Nat)
  | .push n, stack =>
      some (n :: stack)
  | .add, a :: b :: stack =>
      some ((a + b) :: stack)
  | .mul, a :: b :: stack =>
      some ((a * b) :: stack)
  | .dup, a :: stack =>
      some (a :: a :: stack)
  | .swap, a :: b :: stack =>
      some (b :: a :: stack)
  | _, _ => none
```

::::

::::html li (class := "full")

:::blob LeanRunBlog.Home.sortingLink
:::

```anchorTerm sort (module := LeanRunGallery.Sorting)
def insert (x : Nat) :
    List Nat → List Nat
  | [] => [x]
  | y :: ys =>
    if x ≤ y then x :: y :: ys
    else y :: insert x ys
```

```anchorTerm correct (module := LeanRunGallery.Sorting)
theorem sort_correct
    (values : List Nat) :
    Increasing (sort values) ∧
    (sort values).Perm values
```

::::

:::::

# Write your own example

With `verso-run`, you can put a Lean function in a Verso document and let
readers try it. The function's return type determines what they see, from a
line of text to an animation they can pause and explore.

 * The [user guide](../guide/) walks you through publishing your first example.
 * The [leanRun reference](../guide/reference/) explains the arguments and supported types.
 * The [view API](../api/) shows how to build interactive displays and animations.

# Where can I use it?

These [examples](../Cellular-automata/) are chapters in a Verso manual.
You can also put interactive code on a [blog page](page/), in a
[post](notes/2026-10-8-running-lean-in-a-post/) or in a [slide deck](../slides/).

In VS Code, the [Lean infoview demo](https://github.com/ejgallego/verso-run/tree/main/demo/infoview#readme)
lets you run examples as you edit the document.
