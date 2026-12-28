module
public import VersoLeanRun
import LeanRunGallery.Rules
import LeanRunGallery.Life
import LeanRunGallery.Queens
import LeanRunGallery.Sorting
import LeanRunGallery.Mandelbrot
import LeanRunGallery.Lorenz
import LeanRunGallery.Lissajous
import LeanRunGallery.Stack

open Verso Genre Manual VersoLeanRun
open Verso.Code.External

set_option compiler.postponeCompile false
set_option verso.exampleProject "."

#doc (Manual) "verso-run examples" =>

Run each example in your browser and compare the result with the Lean code.
The link at the end of each page leads to the full source.

# Cellular automata

An [elementary cellular automaton](https://en.wikipedia.org/wiki/Elementary_cellular_automaton)
is a row of cells that are either alive or dead. At each step, a rule determines
the next state of every cell from its current state and its two neighbours.
Those three cells can form eight patterns, so eight bits describe a rule.
Written as a number, they give each rule its name, from 0 to 255.

This example starts with a single live cell and draws each new row below the
previous one.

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

The strip above the picture shows all eight patterns. Teal marks live cells
in the current row. A gold square means the cell below will be alive in the
next row. The function `next` looks up the corresponding bit with `testBit`.

Enter a number in *Starting rule* and select *Run*. You can also move the
slider to switch rules while the example runs.

 * *Rule 30* produces an irregular pattern down the middle.
 * *Rule 90* draws Sierpiński's triangle. A cell lives if exactly one of its
   left and right neighbours is alive.
 * [*Rule 110*](https://en.wikipedia.org/wiki/Rule_110) can perform universal computation with a suitable starting pattern.
 * *Rule 184* moves a single cell one space to the right at each step.

[View the full Lean source](https://github.com/ejgallego/verso-run/blob/main/demo/chapters/LeanRunGallery/Rules.lean)

# Game of Life

The [Game of Life](https://en.wikipedia.org/wiki/Conway%27s_Game_of_Life) is a cellular
automaton devised by the mathematician John Conway. Its cells form a grid, and the
next state of each one depends on how many of its eight neighbours are alive.

The board starts with a glider gun, a pattern found by Bill Gosper. It produces a
new glider every 30 generations. Select *Run*, then *Play* to watch the gliders
travel across the board.

```leanRunAnchor life (module := LeanRunGallery.Life) (entry := LeanRunGallery.Life.life) (input := "........................#...........\n......................#.#...........\n............##......##............##\n...........#...#....##............##\n##........#.....#...##..............\n##........#...#.##....#.#...........\n..........#.....#.......#...........\n...........#...#....................\n............##......................") (label := "Starting cells: # is alive") +multiline
/-- A dead cell with three live neighbours is born.
A live cell with two or three survives. -/
def rule (alive : Bool) (neighbours : Nat) : Bool :=
  neighbours == 3 || (alive && neighbours == 2)

def life (seed : String) :
    RuntimeM (DisplayView CanvasView) :=
  play rule seed
```

New cells appear in gold. Cells that survive turn teal, and those that
just died fade to grey for one frame. Move the *Generations per step* slider
to speed up the simulation.

Use `#` for a live cell and `.` for an empty space. Replace the glider gun
with a single row of three live cells (`###`) and select *Restart*.
What happens after two generations?

The function `generation` counts each cell's live neighbours and applies
`rule` to all the cells at once.

```anchor generation (module := LeanRunGallery.Life)
/-- Every new cell reads the old board, so all cells change together. -/
def generation (rule : Rule) (board : Array Bool) : Array Bool :=
  -- Rows and columns count from 1, so 0 is outside the board.
  let alive := fun (row, col) =>
    0 < row && row ≤ rows && 0 < col && col ≤ columns &&
      board[(row - 1) * columns + (col - 1)]!
  board.mapIdx fun i cell =>
    let r := i / columns + 1
    let c := i % columns + 1
    let around :=
      [(r - 1, c - 1), (r - 1, c), (r - 1, c + 1),
       (r,     c - 1),             (r,     c + 1),
       (r + 1, c - 1), (r + 1, c), (r + 1, c + 1)]
    rule cell (around.countP alive)
```

[View the full Lean source](https://github.com/ejgallego/verso-run/blob/main/demo/chapters/LeanRunGallery/Life.lean)

# Eight queens

The [eight queens puzzle](https://en.wikipedia.org/wiki/Eight_queens_puzzle) asks for eight
queens on a chessboard, placed so that none can attack another. This example solves
it by backtracking. It places one queen in each row, and when a row has no safe
square, it goes back to the previous row and tries the next column.

With one queen per row, only the columns and diagonals need checking.
The search keeps track of the board size, the queens already placed and the
next column to try.

```anchor search (module := LeanRunGallery.Queens)
/-- One queen per row, newest first. `column` is where to look next. -/
structure Search where
  size : Nat
  queens : List Nat := []
  column : Nat := 0
```

Select *Run*, then *Step* to follow the search one move at a time.

```leanRunAnchor queens (module := LeanRunGallery.Queens) (entry := LeanRunGallery.Queens.solve) (input := "8") (label := "Starting size")
/-- Check the column and both diagonals. -/
def safe (column : Nat) (queens : List Nat) : Bool :=
  queens.zipIdx.all fun (q, i) =>
    let rows := i + 1
    q != column && q + rows != column
      && column + rows != q

/-- Place a queen on the next safe column.
If there is none, move the previous queen. -/
def step (s : Search) : Search :=
  let free := (List.range s.size).find? fun c =>
    s.column ≤ c && safe c s.queens
  match free, s.queens with
  | some c, queens =>
    { s with queens := c :: queens, column := 0 }
  | none, last :: queens =>
    { s with queens, column := last + 1 }
  | none, [] => s

def solve (size : Nat) :
    RuntimeM (DisplayView CanvasView) :=
  play safe step size
```

In the row under consideration, red dots mark squares under attack and
gold dots mark squares the search can still try. The list below the board
gives the column of each queen, starting with the most recent one.
Columns are numbered from zero.

Try changing the board size. This search finds a solution for seven queens
in 11 steps, but needs 56 steps for six queens.

[View the full Lean source](https://github.com/ejgallego/verso-run/blob/main/demo/chapters/LeanRunGallery/Queens.lean)

# Insertion sort with a proof
%%%
file := "Proved-sorting"
%%%

[Insertion sort](https://en.wikipedia.org/wiki/Insertion_sort) builds a sorted list one number at
a time, by putting each number in its place among those already sorted. This
example shows every insertion and proves that the result is correct.

Select *Run*, then *Next* to see where each number goes. Teal bars are already in order.
The gold bar is the next number to insert, and the grey bars are still
waiting. Below the bars you can see the call to `insert` and its result.

```leanRunAnchor sort (module := LeanRunGallery.Sorting) (entry := LeanRunGallery.Sorting.watch) (input := "31 74 12 90 55 8 67 43 82 25 60 38") (label := "Numbers to sort") (height := 320)
/-- Put `x` before the first value `≥ x`. -/
def insert (x : Nat) : List Nat → List Nat
  | [] => [x]
  | y :: ys =>
    if x ≤ y then x :: y :: ys
    else y :: insert x ys

/-- The sorted part and the rest, at each stage. -/
def stages (sorted : List Nat) :
    List Nat → List Stage
  | [] => [(sorted, [])]
  | x :: rest =>
    (sorted, x :: rest) ::
      stages (insert x sorted) rest

def watch (input : String) : SequenceView :=
  record insert stages input
```

The theorem `sort_correct` tells us two things about the final list.
Each number is at most the next one (`Increasing`), so equal neighbours
are allowed. Each number also occurs just as often as it did in the
input (`Perm`).

```anchor result (module := LeanRunGallery.Sorting)
/-- The result is the sorted part of the last stage. -/
def sort (values : List Nat) : List Nat :=
  ((stages [] values).getLast?.map (·.1)).getD []
```

```anchor correct (module := LeanRunGallery.Sorting)
abbrev Increasing (values : List Nat) : Prop := values.Pairwise (· ≤ ·)

/-- The result is increasing and has the same values. -/
theorem sort_correct (values : List Nat) :
    Increasing (sort values) ∧ (sort values).Perm values := by
  obtain ⟨result, last, ordered, perm⟩ := last_stage [] values .nil
  simpa [sort, last] using And.intro ordered perm
```

The proof uses two facts about `insert`. It preserves the order of a sorted
list, and it adds exactly one copy of the new number.

```anchor proof (module := LeanRunGallery.Sorting)
theorem insert_perm (x : Nat) (ys : List Nat) : (insert x ys).Perm (x :: ys) := by
  induction ys with
  | nil => exact .refl _
  | cons y ys ih =>
    simp only [insert]
    split
    · exact .refl _
    · exact (ih.cons y).trans (.swap x y ys)

theorem insert_sorted (x : Nat) (ys : List Nat) (h : ys.Pairwise (· ≤ ·)) :
    (insert x ys).Pairwise (· ≤ ·) := by
  induction ys with
  | nil => simp [insert]
  | cons y ys ih =>
    have ⟨first, rest⟩ := List.pairwise_cons.mp h
    simp only [insert]
    split
    · refine List.pairwise_cons.mpr ⟨fun z hz => ?_, h⟩
      cases List.mem_cons.mp hz with
      | inl e => omega
      | inr m => have := first z m; omega
    · refine List.pairwise_cons.mpr ⟨fun z hz => ?_, ih rest⟩
      cases List.mem_cons.mp ((insert_perm x ys).mem_iff.mp hz) with
      | inl e => omega
      | inr m => exact first z m

theorem last_stage (sorted values : List Nat) (h : sorted.Pairwise (· ≤ ·)) :
    ∃ result, (stages sorted values).getLast? = some (result, []) ∧
      result.Pairwise (· ≤ ·) ∧ result.Perm (sorted ++ values) := by
  induction values generalizing sorted with
  | nil => exact ⟨sorted, by simp [stages], h, by simp⟩
  | cons x rest ih =>
    obtain ⟨result, last, ordered, perm⟩ := ih (insert x sorted) (insert_sorted x sorted h)
    refine ⟨result, ?_, ordered, perm.trans ?_⟩
    · simp [stages, List.getLast?_cons, last]
    · exact ((insert_perm x sorted).append_right rest).trans List.perm_middle.symm
```

[View the full Lean source](https://github.com/ejgallego/verso-run/blob/main/demo/chapters/LeanRunGallery/Sorting.lean)

# Mandelbrot set

The [Mandelbrot set](https://en.wikipedia.org/wiki/Mandelbrot_set) is a set of complex numbers
defined by repeating one calculation. For a number `c`, start with `z = 0`, then
replace `z` with `z² + c` over and over. The sequence of points is the orbit of
zero, and `c` belongs to the set if its orbit stays bounded.

The picture shows how quickly each orbit leaves the disc of radius 2.
The nearly black region approximates the set. It marks points whose
orbits stayed in the disc for the first 64 steps.

```leanRunAnchor mandelbrot (module := LeanRunGallery.Mandelbrot) (entry := LeanRunGallery.Mandelbrot.explore) (input := "156") (label := "Starting column, from 0 to 239")
/-- The next point of the orbit is `z² + c`. -/
def next (c z : Complex) : Complex :=
  { re := z.re * z.re - z.im * z.im + c.re
    im := 2 * z.re * z.im + c.im }

/-- Outside radius 2, an orbit never returns. -/
def escaped (z : Complex) : Bool :=
  z.re * z.re + z.im * z.im > 4

def explore (column : Nat) :
    RuntimeM (DisplayView CanvasView) :=
  play next escaped column
```

Select *Run* and use the sliders to move the white dot, which marks `c`.
The red line traces the orbit starting at `c`, the first point after zero.
With the default settings, the orbit approaches a cycle of three points.
Move the dot near the edge of the nearly black region. How much does the
orbit change with a single step of the slider?

[View the full Lean source](https://github.com/ejgallego/verso-run/blob/main/demo/chapters/LeanRunGallery/Mandelbrot.lean)

# Lorenz attractor

The [Lorenz system](https://en.wikipedia.org/wiki/Lorenz_system) is a set of three differential
equations that Edward Lorenz studied as a simplified model of convection in the
atmosphere. With the values used here, its paths approach a butterfly-shaped set
called the Lorenz attractor. The system is chaotic, so a tiny change in the starting
point eventually leads to a very different path.

This example follows two paths that start just 0.00001 units apart. How long
do they stay close together?

```leanRunAnchor lorenz (module := LeanRunGallery.Lorenz) (entry := LeanRunGallery.Lorenz.butterfly) (input := "4000") (label := "Steps")
/-- How fast each coordinate changes at `p`. -/
def flow (p : Vec3) : Vec3 :=
  { x := 10 * (p.y - p.x)
    y := p.x * (28 - p.z) - p.y
    z := p.x * p.y - 8 / 3 * p.z }

/-- Follow the flow from two nearby points. -/
def butterfly (steps : Nat) : Scene3DView :=
  compare flow steps ⟨1, 1, 20⟩ ⟨1.00001, 1, 20⟩
```

Select *Run* to see the paths after 4000 steps. Then change *Steps* to 100
and run it again. Compare the distances shown below the plot.
Drag to rotate the view or scroll to zoom in.

The function `path` computes each position using the fourth-order
[Runge–Kutta method](https://en.wikipedia.org/wiki/Runge%E2%80%93Kutta_methods).

```anchor path (module := LeanRunGallery.Lorenz)
/-- One fourth-order Runge–Kutta step of length `dt`. -/
def advance (flow : Vec3 → Vec3) (dt : Float) (p : Vec3) : Vec3 :=
  let move := fun (t : Float) (v : Vec3) => p.add (v.scale t)
  let a := flow p
  let b := flow (move (dt / 2) a)
  let c := flow (move (dt / 2) b)
  let d := flow (move dt c)
  move (dt / 6) ((a.add d).add ((b.add c).scale 2))

def path (flow : Vec3 → Vec3) (steps : Nat) (start : Vec3) : Array Vec3 := Id.run do
  let mut p := start
  let mut points := #[p]
  for _ in [:steps] do
    p := advance flow 0.008 p
    points := points.push p
  return points
```

[View the full Lean source](https://github.com/ejgallego/verso-run/blob/main/demo/chapters/LeanRunGallery/Lorenz.lean)

# Lissajous curves

A [Lissajous curve](https://en.wikipedia.org/wiki/Lissajous_curve) is the path of a point that
oscillates horizontally and vertically at the same time. While the point makes `a`
trips back and forth horizontally, it makes `b` trips up and down.

```leanRunAnchor lissajous (module := LeanRunGallery.Lissajous) (entry := LeanRunGallery.Lissajous.trace) (input := "20") (label := "Starting step")
/-- Where the point is at time `t`. -/
def point (a b : Nat) (t : Float) : Point :=
  { x := Float.cos (a.toFloat * t)
    y := Float.sin (b.toFloat * t) }

def trace (start : Nat) :
    RuntimeM (DisplayView CanvasView) :=
  play point start
```

Select *Run*, then *Play*. Follow the gold dots along the edges. One tracks
the horizontal position and the other tracks the vertical position.
Change either slider to see how the ratio of the two frequencies shapes the curve.

[View the full Lean source](https://github.com/ejgallego/verso-run/blob/main/demo/chapters/LeanRunGallery/Lissajous.lean)

# Stack machine

A [stack machine](https://en.wikipedia.org/wiki/Stack_machine) keeps its working values on a
stack. Each instruction takes its inputs from the top of the stack and puts its
result back there. Programs use
[reverse Polish notation](https://en.wikipedia.org/wiki/Reverse_Polish_notation), where an operator
follows its operands. For example, `6 7 *` multiplies 6 by 7.

```anchor instruction (module := LeanRunGallery.Stack)
inductive Instruction where
  | push (n : Nat) | add | mul | dup | swap
  deriving Repr
```

The first item in the list is the top of the stack. The function `step`
returns `none` if an instruction needs more numbers than the stack holds.

```leanRunAnchor stack (module := LeanRunGallery.Stack) (entry := LeanRunGallery.Stack.run) (input := "6 7 * 2 +") (label := "Program") (height := 235)
/-- Run one instruction. The top comes first. -/
def step : Instruction → List Nat → Option (List Nat)
  | .push n, stack => some (n :: stack)
  | .add, a :: b :: stack => some ((a + b) :: stack)
  | .mul, a :: b :: stack => some ((a * b) :: stack)
  | .dup, a :: stack => some (a :: a :: stack)
  | .swap, a :: b :: stack => some (b :: a :: stack)
  | _, _ => none

def run (program : String) : SequenceView :=
  trace step program
```

Select *Run*, then *Next* to follow the program `6 7 * 2 +`.
The teal boxes show which values each instruction reads and writes.

Now enter `5 dup *` and select *Run*. The first instruction pushes 5,
the second makes a copy, and the third multiplies the two numbers.
Try `1 +` to see what happens when the stack has only one number.

[View the full Lean source](https://github.com/ejgallego/verso-run/blob/main/demo/chapters/LeanRunGallery/Stack.lean)
