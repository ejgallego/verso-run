module
public import VersoLeanRun
import LeanRunGate.Helper
import LeanRunTyped.Examples
import LeanRunGate.Stack
import LeanRunGate.Mandelbrot
import LeanRunGate.Curve
import LeanRunSequence.Examples
import LeanRunRendered.Examples
import LeanRunSequence.Life
public import Illuminate.Render.Svg
public import Illuminate.Geometry.PathData
public import Illuminate.Geometry.Matrix
public import Illuminate.Style.Color

open Verso Genre Manual InlineLean VersoLeanRun
open Verso.Code.External

set_option compiler.postponeCompile false
set_option verso.exampleProject "."

#doc (Manual) "Run compiled Lean" =>

Try the Lean functions shown below. Change an input, then choose Run to see the result.
Use Stop to interrupt a calculation.

# Greeting

```leanRun (entry := LeanRunGate.greet)
public def LeanRunGate.greet (name : String) : String :=
  "Hello, " ++ name
```

# Stack calculator

Write a little program with numbers and operations separated by spaces.
Run the supplied `6 7 * 2 +` program to compute `(6 × 7) + 2` and see each step.
Open the implementation to explore its Lean instruction type, parser, and execution rules.

```leanRunAnchor stack (module := LeanRunGate.Stack) (entry := LeanRunGate.Stack.run) (input := "6 7 * 2 +") +collapsed
namespace LeanRunGate.Stack

public inductive Instruction where
  | push (n : Nat) | add | mul | dup | swap

public def parse (word : String) : Except String Instruction :=
  match word with
  | "+" => .ok .add
  | "*" => .ok .mul
  | "dup" => .ok .dup
  | "swap" => .ok .swap
  | _ => match word.toNat? with
    | some n => .ok (.push n)
    | none => .error "unknown instruction or natural number"

public def step : Instruction → List Nat → Except String (List Nat)
  | .push n, stack => .ok (n :: stack)
  | .add, a :: b :: stack => .ok ((b + a) :: stack)
  | .mul, a :: b :: stack => .ok ((b * a) :: stack)
  | .dup, a :: stack => .ok (a :: a :: stack)
  | .swap, a :: b :: stack => .ok (b :: a :: stack)
  | _, _ => .error "not enough values on the stack"

public def showStack (stack : List Nat) : String :=
  "[" ++ ", ".intercalate (stack.reverse.map toString) ++ "]"

/-- One instruction attempt, including the unchanged stack when it fails. -/
public structure TraceStep where
  label : String
  before : List Nat
  after : List Nat
  error : Option String := none

/-- The shared evaluator's result, independent of text or HTML presentation. -/
public structure Trace where
  steps : Array TraceStep := #[]
  initialError : Option String := none

public def evaluate (program : String) : Trace := Id.run do
  let words := (program.splitOn " ").filter (!·.isEmpty)
  if words.isEmpty then return { initialError := some "Enter a program, for example: 6 7 * 2 +" }
  if words.length > 32 then return { initialError := some "Use at most 32 instructions." }
  let mut stack : List Nat := []
  let mut trace : Trace := {}
  for word in words do
    let next := parse word >>= fun instruction => step instruction stack
    match next with
    | .error message =>
        return { trace with steps := trace.steps.push {
          label := word, before := stack, after := stack,
          error := some s!"Error at '{word}': {message}" } }
    | .ok values =>
        if values.length > 16 || values.any (fun n => (toString n).length > 80) then
          return { trace with steps := trace.steps.push {
            label := word, before := stack, after := stack,
            error := some "Stack or number limit reached." } }
        trace := { trace with steps := trace.steps.push {
          label := word, before := stack, after := values } }
        stack := values
  return trace

/-- A calculator adds its single-result rule to the shared operational trace. -/
public def run (program : String) : String := Id.run do
  let trace := evaluate program
  if let some error := trace.initialError then return error
  let lines := #["Start: []"] ++ trace.steps.map fun step =>
    step.error.getD s!"{step.label}  →  {showStack step.after}"
  let text := "\n".intercalate lines.toList
  let final := trace.steps.back?
  if (final.bind (·.error)).isSome then return text
  let stack := (final.map (·.after)).getD []
  let result := match stack with
    | [n] => s!"Result: {n}"
    | _ => "Finish with exactly one value on the stack."
  return text ++ "\n\n" ++ result

end LeanRunGate.Stack
```

Try another program:

* `5 dup *` squares five, giving 25.
* `2 3 swap dup * +` swaps the top two values before duplicating and squaring, giving 7.
* `9007199254740993 2 *` gives an exact answer beyond JavaScript's safe integer range.
* `2 +` or an unknown word shows how the interpreter reports mistakes.

The stack's top is on the right. `+` and `*` combine two values, `dup` copies one,
and `swap` exchanges two. A complete program leaves exactly one result.
The demo accepts at most 32 instructions, 16 stack values, and 80 decimal digits per value.

# Stack stepper

The stepper presents the calculator's execution trace as a sequence of views.
Run a program, then choose a step to inspect the instruction, stacks before and
after execution, and any error. Lean computes the trace and renders each view;
verso-run supplies the navigation controls.

Unlike the calculator, the stepper accepts programs that leave several values on
the stack. The calculator's implementation above contains their shared evaluator.

```leanRunAnchor stackView (module := LeanRunSequence.Examples) (entry := LeanRunSequence.Examples.stackView) (input := "6 7 * 2 +") (height := 140)
public def stackView (program : String) : VersoLeanRun.SequenceView :=
  (evaluate program).view renderSnapshot
```

# HTML greeting

Lean can also return HTML. Change the name and run this example to build a small greeting card.
The function returns Lean's `Html` type, which the preview renders.
HTML interpolation escapes the name, so reader input appears as text.

```leanRun (entry := LeanRunGate.htmlGreeting) (input := "Ada") (height := 150)

public def LeanRunGate.htmlGreeting (name : String) : Verso.Output.Html :=
  let name := if name.isEmpty then "friend" else name
  html%{<section style="padding:1.25rem;background:#edf5ff;border-radius:8px">
    <p style="margin:0 0 .5rem;color:#536273;font-size:.8rem">A greeting from Lean</p>
    <h2 style="margin:0;color:#285575">Hello, {name}!</h2>
    <p style="margin:.75rem 0 0">Welcome to the demo.</p>
  </section>}
```

The same function can use a multiline input field. Reader input is still treated
as text, even if it contains HTML tags.

```leanRun (entry := LeanRunGate.htmlGreeting) (input := "Ada\nGrace") +multiline
#check LeanRunGate.htmlGreeting
```

# Illuminate diagrams

Choose a number from 1 to 8, then Run to build a chain of numbered nodes.
Try `1`, `4`, and `8`: the labels, links, and layout are computed by Lean in your browser.

```leanRun (entry := LeanRunGate.diagram) (input := "4")
open Illuminate

public def LeanRunGate.diagram (count : Nat) : Verso.Output.Html :=
  let message := "Choose a whole number of nodes from 1 to 8."
  if count < 1 || count > 8 then
    html%{<p role="alert">{message}</p>}
  else
    let ink := Color.rgb 40 85 117
    let stroke : Stroke := {color := ink, width := 2}
    let circle := PathData.circle 20
    let commands : Array (DrawCmd Empty) :=
      (List.range count).foldl (init := #[]) fun commands n =>
        let x := n.toFloat * 60
        let commands := commands
          |>.push (.pushTransform (Matrix.translate x 0))
          |>.push (.fillPath circle
            (.solid {color := Color.rgb 237 245 255}) none)
          |>.push (.strokePath circle stroke)
          |>.push (.drawTextRun (toString (n + 1))
            {fontSize := 16, color := ink} ⟨0, 0⟩)
          |>.push .popTransform
        if n + 1 < count then
          commands.push (.strokePath
            (PathData.line ⟨x + 21, 0⟩ ⟨x + 39, 0⟩) stroke)
        else commands
    let svg := Svg.render commands {
      minX := -29, minY := -29
      width := (count - 1).toFloat * 60 + 58
      height := 58
    } "chain_"
    let width := s!"width:{count * 64 + 16}px;margin:0 auto"
    html%{<section style="padding:1rem;background:#f5f8fc">
      <p style="margin:0;color:#536273">
        {s!"{count} nodes, {count - 1} links"}
      </p>
      <div style="overflow-x:auto;margin-top:1rem">
        <div style={width}>{Lean.Html.raw svg}</div>
      </div>
    </section>}
```

Lean positions the circles, labels, and links using Illuminate drawing commands.
Illuminate renders them to SVG.
Open the implementation to see the library calls. Values outside 1–8 produce a helpful message.

# Exact natural numbers

Lean's `Nat` arithmetic stays exact, including values beyond JavaScript's safe
integer range. Try `9007199254740993` to see its double.

```leanRun (entry := LeanRunGate.double)
public def LeanRunGate.double (n : Nat) : Nat :=
  LeanRunGate.Helper.twice n
```

## Another independent greeting

The same function can appear more than once. Each example has its own input
and result.

```leanRun (entry := LeanRunGate.greet)
#check LeanRunGate.greet
```

# Anchored source

Functions defined in another Lean module can appear with their source and Run
controls. Here, `twice` names a source region in the helper module, while `entry`
identifies the function to run. Both refer to the same definition in this example;
the source can be reused across documents.

```leanRunAnchor twice (module := LeanRunGate.Helper) (entry := LeanRunGate.Helper.twice) (input := "21")
public def LeanRunGate.Helper.twice (n : Nat) : Nat := n + n
```

An ordinary anchored block can display that same source without a Run form:

```anchor twice (module := LeanRunGate.Helper) -defSite
public def LeanRunGate.Helper.twice (n : Nat) : Nat := n + n
```

The {name}`LeanRunGate.Helper.twice` link leads to the displayed definition.

# Typed inputs

The input control follows the function's argument type: a choice for `Bool`,
a decimal field for `UInt64`. Unsigned 64-bit arithmetic wraps after its maximum
value, `18446744073709551615`; incrementing that value gives zero.

```leanRunAnchor flip (module := LeanRunTyped.Examples) (entry := LeanRunTyped.Examples.flip)
public def LeanRunTyped.Examples.flip (value : Bool) : Bool := !value
```

```leanRunAnchor increment (module := LeanRunTyped.Examples) (entry := LeanRunTyped.Examples.increment) (input := "9007199254740993")
public def LeanRunTyped.Examples.increment (value : UInt64) : UInt64 := value + 1
```

# Multiline text

Enter adds a line break. Ctrl+Enter or ⌘+Enter runs the example.

```leanRunAnchor lines (module := LeanRunTyped.Examples) (entry := LeanRunTyped.Examples.lines) (input := "Hello\nLean") (label := "Lines to number") +multiline
public def LeanRunTyped.Examples.lines (text : String) : String :=
  String.intercalate "\n" <|
    (text.splitOn "\n").zipIdx.map fun (line, index) =>
      s!"{index + 1}. {line}"
```

# Ordinary Lean

Ordinary Lean blocks keep their usual highlighting, without Run controls.

```lean
#check Nat.add
```

# Try Stop

This function counts up to the number you enter. Try a small number first.
Then enter `1000000000000`, choose Run, and press Stop to interrupt it.

```leanRun (entry := LeanRunGate.spin)
public def LeanRunGate.spinLoop (n acc : Nat) : Nat :=
  match n with
  | 0 => acc
  | n + 1 => LeanRunGate.spinLoop n (acc + 1)

public def LeanRunGate.spin (n : Nat) : Nat :=
  LeanRunGate.spinLoop n 0
```

# Typed rendering

A Boolean input gets a true/false choice. Returning `Html` displays the result
in a preview.

```leanRunAnchor badge (module := LeanRunRendered.Examples) (entry := LeanRunRendered.Examples.badge) (input := "true")
public def badge (enabled : Bool) : Html :=
  html%{<p><strong>{if enabled then "Enabled" else "Disabled"}</strong></p>}
```

```leanRunAnchor wordSteps (module := LeanRunRendered.Examples) (entry := LeanRunRendered.Examples.wordSteps) (input := "18446744073709551615")
public def wordSteps (seed : UInt64) : SequenceView :=
  let machine : Automaton UInt64 := { initial := seed, step := (· + 1) }
  (machine.trace 1 (fun i => if i == 0 then "Start" else "Increment")).view
    fun word => html%{<p>Exact word: {toString word}</p>}
```

The same finite trace can be replayed as a live view. Run, then Play or Step;
after Increment it returns to Start. This repeats two recorded states rather
than continuing to increment the word.

```leanRunAnchor wordCycle (module := LeanRunRendered.Examples) (entry := LeanRunRendered.Examples.wordCycle) (input := "18446744073709551615")
public def wordCycle (seed : UInt64) : AutomatonView :=
  let machine : Automaton UInt64 := { initial := seed, step := (· + 1) }
  (machine.trace 1 (fun i => if i == 0 then "Start" else "Increment")).cycleView
    fun word => html%{<p>Exact word: {toString word}</p>}
```

Returning `CanvasView` renders a 2D pixel buffer and vector overlay directly to
an HTML5 canvas.

```leanRunAnchor gradientCanvas (module := LeanRunRendered.Examples) (entry := LeanRunRendered.Examples.gradientCanvas) (input := "128")
public def gradientCanvas (size : Nat) : CanvasView :=
  let side := UInt32.ofNat (min (max size 32) 256)
  let half := side.toFloat / 2.0
  CanvasView.fromPixelFn side side (fun x y =>
    CanvasColor.rgb
      (UInt8.ofNat (x.toNat * 255 / side.toNat))
      (UInt8.ofNat (y.toNat * 255 / side.toNat))
      180)
    (commands := #[
      .strokeRect 2 2 (side.toFloat - 4) (side.toFloat - 4) 2 CanvasColor.white,
      .fillCircle half half (side.toFloat / 8.0) (CanvasColor.rgb 245 180 40)])
    (caption := s!"{side}x{side} RGB gradient with vector overlay")
```

Returning `Scene3DView` renders an interactive 3D WebGL2 scene with orbit,
zoom, and reset directly in the browser.

```leanRunAnchor torusScene (module := LeanRunRendered.Examples) (entry := LeanRunRendered.Examples.torusScene) (input := "24")
public def torusScene (segments : Nat) : Scene3DView :=
  let n := min (max segments 8) 48
  let tau := 6.283185307179586
  let mesh := Mesh3D.ofSurface n n (uClosed := true) (vClosed := true)
    (fun u v =>
      let a := u * tau; let b := v * tau
      let r := 1.15 + 0.42 * Float.cos b
      ⟨r * Float.cos a, 0.42 * Float.sin b, r * Float.sin a⟩)
    (colorFn := some fun u v =>
      let r := UInt8.ofNat (Float.toUInt32 (127.5 + 110.0 * Float.cos (u * tau))).toNat
      let g := UInt8.ofNat (Float.toUInt32 (127.5 + 110.0 * Float.sin (v * tau))).toNat
      let b := UInt8.ofNat (Float.toUInt32 (155.0 + 85.0 * Float.sin ((u + v) * tau))).toNat
      CanvasColor.rgb r g b)
  { width := 360, height := 240
    camera := { position := ⟨0.0, 2.2, 3.8⟩, target := ⟨0.0, 0.0, 0.0⟩ }
    meshes := #[mesh]
    showAxes := true
    caption := s!"{n}x{n} parametric torus" }
```


# Game of Life

Edit a rectangular seed: `#` is a live cell and `.` is a dead cell. The seed is
centred on an 8×8 board; cells outside the edge stay dead. Lean computes each
generation on demand. Choose Play to keep running, Pause to inspect the board,
or Step to advance once. Edit a new seed while it runs, then choose Restart
to apply it. Stop ends the run.

Try `###` on one line for a blinker, or `##` on each of two lines for a still life.

```leanRunAnchor lifeView (module := LeanRunSequence.Life) (entry := LeanRunSequence.Life.lifeView) (input := "...\n###\n...") +multiline
public def lifeView (seed : String) : VersoLeanRun.AutomatonView :=
  match parse seed with
  | .error message => AutomatonView.error message
  | .ok board =>
    let machine : Automaton State := {
      initial := { board }, step := State.step }
    machine.view renderState (fun n => s!"Generation {n}")
```

**The transition**

A dead cell becomes alive with exactly three live neighbours; a live cell survives with
two or three. Each update reads the old board, so all cells change simultaneously.

```anchor lifeRules (module := LeanRunSequence.Life)
def Board.neighbours (board : Board) (row col : Nat) : Nat := Id.run do
  let mut count := 0
  for dr in [:3] do
    for dc in [:3] do
      if dr == 1 && dc == 1 then continue
      if (dr == 0 && row == 0) || (dc == 0 && col == 0) then continue
      if board.alive (row + dr - 1) (col + dc - 1) then count := count + 1
  return count

/-- B3/S23: birth with three neighbours, survival with two or three.
Every new cell reads the old board, so updates are simultaneous. -/
def Board.step (board : Board) : Board :=
  { cells := (Array.range (side * side)).map fun i =>
      let row := i / side
      let col := i % side
      let n := board.neighbours row col
      n == 3 || (board.alive row col && n == 2) }
```

**The model**

The state pairs the board with a generation counter. Each step advances the
board using the rule above and increments the counter.

```anchor lifeState (module := LeanRunSequence.Life)
structure State where
  generation : Nat := 0
  board : Board := {}

def State.step (state : State) : State :=
  { generation := state.generation + 1, board := state.board.step }
```

**The view**

The display function returns SVG inside Verso's `Html` type, with a label showing
the generation and number of live cells.

```anchor lifeSvg (module := LeanRunSequence.Life)
def renderState (state : State) : Html :=
  html%{<div style="padding:.5rem">
    <p style="margin:0 0 .5rem;font-weight:600">{s!"{state.board.population} living cells"}</p>
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" role="img"
         aria-label={s!"Game of Life generation {state.generation}, {state.board.population} living cells"}
         style="display:block;width:176px;height:176px;max-width:100%;background:#f3f6fa">
      <path class="life-cells" d={livePath state.board} fill="#285674"></path>
      <path d={gridPath} fill="none" stroke="#ccd9e5" stroke-width=".5"></path>
    </svg>
  </div>}
```

# Pascal's triangle

Each bar shows one term of `(1 + x)ⁿ`. With `x = 1`, the bars show row
`n` of Pascal's triangle. Increase `x` to see how the larger powers of
`x` shift the peak to the right.

Lean computes up to four new rows per frame and remembers every row.
Change `x` or return to an earlier row to reuse those coefficients.
Restart clears the cache.

```leanRun (entry := LeanRunGate.pascal) (input := "6") (label := "Starting row") (height := 155) +collapsed
public structure PascalTarget (α : Type) where
  row : α
  x : α

public inductive PascalEvent where
  | choose : PascalTarget UInt32 → PascalEvent
  | extend

public def LeanRunGate.pascal (seed : Nat) : Lean.Vir.RuntimeM (DisplayView Lean.Html) :=
  let settings : PascalTarget Display.Slider :=
    { row := { label := "Row", max := 24, value := (min seed 24).toUInt32 }
      x := .range "Value of x" 1 1 4 }
  let model : Display (PascalTarget UInt32 × Array (Array Nat)) PascalEvent Lean.Html := {
    initial := (⟨0, 1⟩, #[#[1]])
    update := fun (target, rows) event =>
      let goal := match event with
        | .choose next => next
        | .extend => target
      let extend := fun (rows : Array (Array Nat)) =>
        let last := rows.back!
        let row := (Array.range (last.size + 1)).map fun i =>
          (if i == 0 then 0 else last[i - 1]!) + last[i]?.getD 0
        rows.push row
      let missing := goal.row.toNat + 1 - rows.size
      (goal, Nat.repeat extend (min 4 missing) rows)
    next := fun (target, rows) =>
      if rows.size <= target.row.toNat then .refine .extend else .idle
    observe := fun (target, rows) =>
      let n := min target.row.toNat (rows.size - 1)
      let terms := rows[n]!.mapIdx fun k coeff => coeff * target.x.toNat ^ k
      let peak := terms.foldl max 1
      let bars := terms.map fun value =>
        let height := 4 + 88 * value / peak
        html%{<div title={toString value}
          style={s!"flex:1;background:#0d9488;border-radius:4px 4px 0 0;height:{height}px"}></div>}
      { label := s!"Row {n} · cached through {rows.size - 1}"
        content := html%{<div>
          <div role="img" aria-label={s!"Terms for x = {target.x}: {terms.toList}"}
               style="display:flex;align-items:end;gap:3px;height:96px">{Lean.Html.ofArray bars}</div>
          <p style="font:13px system-ui;color:#334155;text-align:center;margin:8px 0">
            {s!"Sum {terms.foldl (· + ·) 0} · peak {peak}"}</p>
        </div>} } }
  model.controls settings .choose
```

# Color sampler

Move the slider to sample a color along the center of the image. Lean builds
the gradient once per run. Each slider event reuses those pixels and moves
the ring to the selected color.

```leanRun (entry := LeanRunGate.sampleColor) (input := "96") (label := "Starting column") +collapsed
public def LeanRunGate.sampleColor (seed : Nat) : Lean.Vir.RuntimeM (DisplayView CanvasView) :=
  let color := fun (x y : Nat) =>
    CanvasColor.rgb x.toUInt8 (64 + y).toUInt8 (255 - x).toUInt8
  let gradient := CanvasView.fromPixelFn 512 128 fun x y =>
    color (x.toNat / 2) y.toNat
  let model : Display Nat Nat CanvasView := {
    initial := 0
    update := fun _ column => column
    next := fun _ => .idle
    observe := fun column =>
      let c := color column 64
      let x := (2 * column + 1).toUInt32.toFloat
      let commands := #[CanvasCmd.strokeCircle x 64 10 5 .black,
                        CanvasCmd.strokeCircle x 64 10 3 .white]
      { label := s!"RGB ({c.r}, {c.g}, {c.b})"
        content := { gradient with
          commands
          caption := s!"Blue to red gradient with column {column} selected" } } }
  model.slider { label := "Column", max := 255, value := (min seed 255).toUInt32 } id
```

# Mandelbrot explorer

Move the slider from 16 to 64 iterations, back to 32, then up to 128.
Watch the fine detail along the boundary of the dark region.

Each pixel represents an orbit. Lean skips two regions known to lie inside
the set. Elsewhere, it records the iteration when an orbit escapes or saves
its last position if it stays inside the escape radius.

Lower the limit to recolor the image from the cache. The orbit update count
stays the same. Raise the limit above the cached depth to continue unfinished
orbits in batches of up to 16 iterations.

```leanRun (entry := LeanRunGate.explore) (input := "16") (label := "Starting limit") +collapsed
public def LeanRunGate.explore (seed : Nat) : Lean.Vir.RuntimeM (DisplayView CanvasView) :=
  LeanRunGate.Mandelbrot.model.slider
    { label := "Iterations", min := 8, max := 128, value := (min seed 128).toUInt32 }
    .choose
```

# Lissajous curves

Choose Run, then Play. The gold point moves along the curve as two
oscillations carry it horizontally and vertically. Try three horizontal
cycles and two vertical cycles, then change either frequency. The motion
pauses at the current step. Choose Step to follow the new path one tick at a time.

```leanRun (entry := LeanRunGate.lissajous) (input := "0") (label := "Starting step") +collapsed
public def LeanRunGate.lissajous (step : Nat) : Lean.Vir.RuntimeM (DisplayView CanvasView) :=
  (LeanRunGate.Curve.model step).controls LeanRunGate.Curve.controls .tune
```
