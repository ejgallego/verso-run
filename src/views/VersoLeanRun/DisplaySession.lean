/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
-/
module
public import VersoLeanRun.Display
public import Vir.Runtime
meta import Lean.Elab.Tactic.Basic

/-!
# Live displays

A live display retains the model in a worker. A reader can adjust a target
without starting the computation again. Each observation carries a frame
and describes what the model can do next. The model's state and internal
events stay in Lean.
-/
public section

namespace VersoLeanRun
open Lean.Vir

/-- The action available after an observation. -/
inductive Display.Demand where
  | idle | step | refine | done | error
  deriving BEq, Repr

/-- One observed frame and the model's scheduling decision. -/
structure Display.Output (View : Type) where
  frame : Frame View
  demand : Display.Demand

/-- A single run. Only external inputs cross the callback boundary.
Callers serialize requests and discard the session when the run stops. -/
structure Display.Session (Input View : Type) where
  initial : Display.Output View
  dispatch : Input → RuntimeM (Display.Output View)
  advance : RuntimeM (Display.Output View)

/-- Start an independent session. An external input replaces any pending
proposal. Advancing applies one proposed event. Idle accepts inputs but
does no work on advance. A finished or failed session keeps its last frame. -/
def Display.start (display : Display σ ε α) (input : ι → ε) :
    RuntimeM (Display.Session ι α) := do
  let inspect := fun state =>
    let frame := display.observe state
    let (demand, proposed) : Display.Demand × Option ε :=
      if frame.error.isSome then (.error, none)
      else match display.next state with
        | .idle => (.idle, none)
        | .step e => (.step, some e)
        | .refine e => (.refine, some e)
        | .done => (.done, none)
    (state, proposed, { frame, demand : Display.Output α })
  let initial@(_, _, first) := inspect display.initial
  let current ← RuntimeRef.new initial
  let send := fun (value? : Option ι) => do
    let (state, proposed, output) ← current.get
    if output.demand == .done || output.demand == .error then return output
    let some event := value?.map input <|> proposed | return output
    let next@(_, _, updated) := inspect (display.update state event)
    current.set next
    return updated
  return { initial := first, dispatch := fun value => send (some value), advance := send none }

/-- Integer range offered to the reader. The label must contain non-whitespace text and
`min` must be below `max`. Starting values are clamped to the range. -/
structure Display.Slider where
  label : String
  min : UInt32 := 0
  max : UInt32
  value : UInt32

/-- A control needs a label that readers can distinguish from whitespace.
Check the same whitespace characters that the browser trims. -/
@[expose] def Display.Slider.hasLabel (label : String) : Bool :=
  label.toList.any fun c =>
    let n := c.toNat
    !(9 ≤ n && n ≤ 13 || n == 32 || n == 0xa0 || n == 0x1680 ||
      0x2000 ≤ n && n ≤ 0x200a || n == 0x2028 || n == 0x2029 ||
      n == 0x202f || n == 0x205f || n == 0x3000 || n == 0xfeff)

/-- Declare a slider with literal bounds checked during elaboration. -/
def Display.Slider.range (label : String) (lo value hi : UInt32)
    (_valid : hasLabel label ∧ lo < hi ∧ lo ≤ value ∧ value ≤ hi := by decide) : Display.Slider :=
  { label, min := lo, max := hi, value }

/-- Restrict a proposed value to this slider's range. -/
def Display.Slider.clamp (s : Display.Slider) (n : UInt32) : UInt32 :=
  Min.min s.max (Max.max s.min n)

/-- A set of sliders and its retained model. A runnable entry returns this view
in `RuntimeM` with either `Lean.Html` or `CanvasView` frames. -/
structure DisplayView (View : Type) where
  controls : Array Display.Slider
  session : Display.Session (Array UInt32) View

/-- The projections and constructor for a control record, in declaration order.
`Display.controls` derives these together at the call site. -/
structure Display.Layout (F : Type → Type) where
  size : Nat
  nonempty : 0 < size
  sliders : F Display.Slider → Vector Display.Slider size
  target : (Fin size → UInt32) → F UInt32

open Lean Elab Tactic in
elab "derive_display_layout" : tactic => withMainContext do
  let goal ← instantiateMVars (← getMainTarget)
  let_expr Display.Layout shape := goal | throwError "expected a Display.Layout goal"
  let env ← getEnv
  let some record := (← Meta.whnfR shape).eta.constName?.bind (getStructureInfo? env)
    | throwError "expected a control record parameterized by the field type"
  let name := record.structName
  let fields := record.fieldNames
  if fields.isEmpty then throwError "expected a nonempty control record"
  let info ← getConstInfoInduct name
  unless info.numParams == 1 do
    throwError "expected a control record with one type parameter"
  let [ctorName] := info.ctors | throwError "expected a control record"
  Meta.forallTelescope (← getConstInfoCtor ctorName).type fun args _ => do
    for field in fields, arg in args[1...*] do
      unless ← Meta.isDefEq (← Meta.inferType arg) args[0]! do
        throwError "control field '{field}' must have the record's type parameter as its type"
  let projections ← fields.mapM fun field => `(s.$(mkIdent field):ident)
  let args ← fields.mapIdxM fun i _ => `(read ⟨$(quote i), by decide⟩)
  let ctor := mkCIdent ctorName
  evalTactic (← `(tactic| exact {
    size := $(quote fields.size)
    nonempty := by decide
    sliders := fun s => #v[$projections,*]
    target := fun read => $ctor $args* }))

/-- Bind a record of sliders to a single target event. Each field of the
record must have the record's type parameter as its type. The initial target
is applied once before the first observation. -/
def Display.controls {F : Type → Type} (display : Display σ ε α)
    (settings : F Display.Slider) (event : F UInt32 → ε)
    (layout : Display.Layout F := by derive_display_layout) : RuntimeM (DisplayView α) := do
  let sliders := (layout.sliders settings).map fun s => { s with value := s.clamp s.value }
  for s in sliders.toArray, i in [:layout.size] do
    if !Display.Slider.hasLabel s.label || s.min >= s.max then
      throw <| IO.userError s!"Slider {i + 1} needs a nonblank label and increasing bounds"
  let first := layout.target fun i => (sliders.get i).value
  let initial := display.update display.initial (event first)
  let session ← { display with initial }.start event
  let dispatch := fun (values : Array UInt32) => do
    if h : values.size = layout.size then
      let inputs : Vector UInt32 layout.size := ⟨values, h⟩
      let target := layout.target fun i => (sliders.get i).clamp (inputs.get i)
      session.dispatch target
    else
      throw <| IO.userError "Expected one value per slider"
  return { controls := sliders.toArray, session := { session with dispatch } }

private structure Single (α : Type) where
  value : α

/-- Bind a single integer slider to an event. The same clamping and initial
event rules apply as for `Display.controls`. -/
def Display.slider (display : Display σ ε α) (control : Display.Slider)
    (event : Nat → ε) : RuntimeM (DisplayView α) :=
  display.controls (Single.mk control) fun t => event t.value.toNat

end VersoLeanRun

/-!
## Controlling a computation

Use {lit}`Display.slider` when the reader can change one integer target.
The model below counts towards that target. It keeps its current count when
the reader moves the slider and changes direction if needed.

```lean
open VersoLeanRun Lean.Vir

public inductive CountEvent where
  | choose : Nat → CountEvent
  | tick

public def count (seed : Nat) : RuntimeM (DisplayView Lean.Html) :=
  let model : Display (Nat × Nat) CountEvent Lean.Html := {
    initial := (0, 0)
    update := fun (n, goal) event => match event with
      | .choose target => (n, target)
      | .tick => (if n < goal then n + 1 else n - 1, goal)
    observe := fun (n, goal) =>
      { label := s!"Going to {goal}", content := .text (toString n) }
    next := fun (n, goal) => if n == goal then .idle else .refine .tick }
  model.slider { label := "Target", max := 20, value := (min seed 20).toUInt32 } .choose
```

A {lit}`leanRun` block can call {lit}`count` with a starting target. Each
{lit}`.refine` requests one bounded update after the previous frame is ready.
For a long calculation, choose how much work each event does. For example,
a table can compute several rows per event and keep them all. Each batch
produces one frame. If the reader changes the target during an update,
the browser may skip that frame and show a more recent result.

Use {lit}`.step` for updates the reader controls with Step or Play. Moving
the slider pauses Play, because the new target replaces the proposed step.
Return {lit}`.idle` to wait for another target. A {lit}`.done` result or a
frame error ends the session.

## Controlling several values together

Use {lit}`Display.controls` to change several values in one event. Declare a
nonempty record with one type parameter. Use that parameter for every field.
For example, the reader can adjust two factors and see their product.

```lean
public structure Factors (α : Type) where
  left : α
  right : α

public def productView (seed : Nat) : Lean.Vir.RuntimeM (VersoLeanRun.DisplayView Lean.Html) :=
  let settings : Factors VersoLeanRun.Display.Slider :=
    { left := { label := "Left", max := 12, value := (min seed 12).toUInt32 }
      right := .range "Right" 1 4 12 }
  let model : VersoLeanRun.Display Nat (Factors UInt32) Lean.Html := {
    initial := 0
    update := fun _ f => f.left.toNat * f.right.toNat
    observe := fun n => { label := "Product", content := .text (toString n) }
    next := fun _ => .idle }
  model.controls settings id
```

The two arguments to {lit}`model.controls` are the record of slider settings
and a function from {lit}`Factors UInt32` to an event. Here the record itself
is the event. The sliders appear in field declaration order. Use {lit}`.range`
to check a literal minimum, initial value and maximum at elaboration time.
Use a record literal for a value computed from the starting input.

Each slider edit sets the whole target. While the worker is busy, the browser
keeps only the latest of consecutive edits. Use the event to set the desired
values. Counting edits or adding a delta on every edit would lose updates.

Use Step for actions that must happen in order. A click between edits uses
the target at the time of the click, provided the model still proposes a
step. Pause stops automatic ticks. Steps and edits already requested still
run in order. Stop terminates the worker and discards queued work. Restart
creates a fresh model from the input field.

## Choosing the frame type

Use {lit}`RuntimeM (DisplayView Lean.Html)` for markup or SVG. For a bitmap or
drawing commands, return {lit}`RuntimeM (DisplayView CanvasView)` and observe
a [2D canvas](VersoLeanRun/Canvas/). Both support the same sliders
and playback controls. The canvas dimensions come from each frame.

A model can keep a bitmap in its state and change just the vector commands,
for example to mark the pixel selected by the reader. Each update sends a
complete frame to the browser. The worker keeps the original pixels available
for the next observation.
-/
