/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
-/
module
public import VersoLeanRun.Display
public import Vir.Runtime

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

/-- Integer range offered to the reader. The label must not be empty and
`min` must be below `max`. `Display.slider` clamps the starting value to the range. -/
structure Display.Slider where
  label : String
  min : UInt32 := 0
  max : UInt32
  value : UInt32

/-- A slider and its retained model. -/
structure Display.SliderSession (View : Type) where
  control : Display.Slider
  session : Display.Session Nat View

/-- A runnable display with one integer slider. The document can present
`DisplayView Lean.Html` and `DisplayView CanvasView`. -/
abbrev DisplayView (View : Type) := RuntimeM (Display.SliderSession View)

/-- Turn slider values into events. Clamp the starting value to the range and
apply it once before the first visible frame. Use a fresh run to reset a
completed computation. -/
def Display.slider (display : Display σ ε α) (control : Display.Slider)
    (event : Nat → ε) : RuntimeM (Display.SliderSession α) := do
  let clamp := fun n => min control.max.toNat (max control.min.toNat n)
  let control := { control with value := (clamp control.value.toNat).toUInt32 }
  let session ← display.start (event ∘ clamp)
  let initial ← session.dispatch control.value.toNat
  return { control, session := { session with initial } }

end VersoLeanRun

/-!
## Controlling a computation

Use {lit}`Display.slider` when the reader can change one integer target.
The model below counts towards that target. It keeps its current count when
the reader moves the slider and changes direction if needed.

```lean
open VersoLeanRun

public inductive CountEvent where
  | choose : Nat → CountEvent
  | tick

public def count (seed : Nat) : DisplayView Lean.Html :=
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
Use {lit}`.step` for updates the reader controls with Step or Play. Moving
the slider pauses Play, because the new target replaces the proposed step.
Return {lit}`.idle` to wait for another target. A {lit}`.done` result or a
frame error ends the session.

The worker processes one request at a time. While it works, the browser keeps
only the most recent slider value. Stop terminates the worker. Restart creates
a fresh model from the input field.

## Choosing the frame type

Use {lit}`DisplayView Lean.Html` for markup or SVG. For a bitmap or drawing
commands, return {lit}`DisplayView CanvasView` and have the model observe
a [2D canvas](VersoLeanRun/Canvas/). Both use the same {lit}`Display.slider`
and playback controls. The canvas dimensions come from each frame.

A model can keep a bitmap in its state and change just the vector commands,
for example to mark the pixel selected by the reader. Each update sends a
complete frame to the browser. The worker keeps the original pixels available
for the next observation.
-/
