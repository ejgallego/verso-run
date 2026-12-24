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

Each page shows a Lean function beside what it computes. The code in the box is
the code that runs. Drawing and playback live in ordinary Lean modules, linked
from each page.

# Cellular automata

Each row of the picture is computed from the row above it. A cell looks at itself
and its two neighbours, which gives eight cases. The rule is a number whose eight
binary digits answer those cases.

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

The strip above the picture shows the eight cases in gold and teal, and the line
below it shows the digits. `next` reads one digit for each new cell.

Some rules to try:

 * *30* looks random down the middle, although every row is determined.
 * *90* makes a live cell when exactly one neighbour is live, and draws Sierpiński's triangle.
 * *110* is Turing complete with a suitable starting row.
 * *184* moves live cells to the right, like cars in traffic.

[Drawing and model source](https://github.com/ejgallego/verso-run/blob/main/demo/chapters/LeanRunGallery/Rules.lean)

# Game of Life

One line of Lean decides whether a cell lives. The board starts with Gosper's
glider gun, which sends out a new glider every 30 generations.

```leanRunAnchor life (module := LeanRunGallery.Life) (entry := LeanRunGallery.Life.life) (input := "........................#...........\n......................#.#...........\n............##......##............##\n...........#...#....##............##\n##........#.....#...##..............\n##........#...#.##....#.#...........\n..........#.....#.......#...........\n...........#...#....................\n............##......................") (label := "Starting cells: # is alive") +multiline
/-- A dead cell with three live neighbours is born.
A live cell with two or three survives. -/
def rule (alive : Bool) (neighbours : Nat) : Bool :=
  neighbours == 3 || (alive && neighbours == 2)

def life (seed : String) :
    RuntimeM (DisplayView CanvasView) :=
  play rule seed
```

Gold cells were just born, teal cells survived and dim cells just died. The
line below the board counts them. Edit the pattern and restart to see your own,
or raise the slider to compute several generations at each step.

`generation` counts the live cells around each one and applies the rule:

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

[Drawing and model source](https://github.com/ejgallego/verso-run/blob/main/demo/chapters/LeanRunGallery/Life.lean)

# Eight queens

Place one queen in each row so that no two share a column or a diagonal. The
search has three pieces of state:

```anchor search (module := LeanRunGallery.Queens)
/-- One queen per row, newest first. `column` is where to look next. -/
structure Search where
  size : Nat
  queens : List Nat := []
  column : Nat := 0
```

`step` either places a queen or takes one back. Step through the first few
moves and compare the state below the board with the code.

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

In the current row, red dots mark the columns where `safe` is false. Gold dots
mark the ones `step` can still choose. The search stops when the board is
full. A larger board can be quicker: seven queens take 11 steps, and six take 56.

[Drawing and model source](https://github.com/ejgallego/verso-run/blob/main/demo/chapters/LeanRunGallery/Queens.lean)

# Proved sorting

Insertion sort takes one value at a time and puts it in its place among the
values already sorted. Each frame shows one call to `insert` and its result.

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

The sorted list is the last stage. Lean checked the theorem `sort_correct` about
it when this page was built: for every list, the result is in increasing order and
has the same values.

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

The proof follows the stages, using these facts about `insert`:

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

[Drawing and parsing source](https://github.com/ejgallego/verso-run/blob/main/demo/chapters/LeanRunGallery/Sorting.lean)

# Mandelbrot set

Start from a point `c` and apply `next c` again and again. The dark points are the
ones still inside the disc of radius 2 after 64 steps. The others are coloured
by the number of steps they take to leave it.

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

Move the white point with the sliders. The red path is its orbit, computed by the
same two functions as the picture. This one settles into a cycle of three points. Near the edge of the dark region, a small move
can change the orbit completely.

[Drawing and model source](https://github.com/ejgallego/verso-run/blob/main/demo/chapters/LeanRunGallery/Mandelbrot.lean)

# Lorenz attractor

Three equations say how fast a point moves. Two paths follow them from starting
points a hundred-thousandth apart.

```leanRunAnchor lorenz (module := LeanRunGallery.Lorenz) (entry := LeanRunGallery.Lorenz.butterfly) (input := "4000")
/-- How fast each coordinate changes at `p`. -/
def flow (p : Vec3) : Vec3 :=
  { x := 10 * (p.y - p.x)
    y := p.x * (28 - p.z) - p.y
    z := p.x * p.y - 8 / 3 * p.z }

/-- Follow the flow from two nearby points. -/
def butterfly (steps : Nat) : Scene3DView :=
  compare flow steps ⟨1, 1, 20⟩ ⟨1.00001, 1, 20⟩
```

Run it with 100 steps, then with 4000, and compare the two end points below the
scene. They agree at first and end up far apart. Drag to orbit and scroll to zoom.

`path` follows a flow with the fourth-order Runge–Kutta method:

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

[Drawing source](https://github.com/ejgallego/verso-run/blob/main/demo/chapters/LeanRunGallery/Lorenz.lean)

# Lissajous curves

A point swings `a` times from side to side while it swings `b` times up and down.

```leanRunAnchor lissajous (module := LeanRunGallery.Lissajous) (entry := LeanRunGallery.Lissajous.trace) (input := "20") (label := "Starting step")
/-- Where the point is at time `t`. -/
def point (a b : Nat) (t : Float) : Point :=
  { x := Float.cos (a.toFloat * t)
    y := Float.sin (b.toFloat * t) }

def trace (start : Nat) :
    RuntimeM (DisplayView CanvasView) :=
  play point start
```

The two gold dots on the edges show `x` and `y` separately, and the line below
the curve shows the call and its value. Press Play, then change `a` or `b` while
the point is moving.

[Drawing and model source](https://github.com/ejgallego/verso-run/blob/main/demo/chapters/LeanRunGallery/Lissajous.lean)

# Stack machine

A program is a list of instructions, each of which changes a stack of numbers:

```anchor instruction (module := LeanRunGallery.Stack)
inductive Instruction where
  | push (n : Nat) | add | mul | dup | swap
  deriving Repr
```

`step` gives the meaning of each one. It returns `none` when the stack is too small.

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

Every frame shows a call to `step` with the stack before and after it. Teal
values are the ones the instruction used and produced. Try `5 dup *`, or `1 +`
to see a program fail.

[Drawing and parsing source](https://github.com/ejgallego/verso-run/blob/main/demo/chapters/LeanRunGallery/Stack.lean)
