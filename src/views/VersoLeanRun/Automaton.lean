/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/
module
public import VersoLeanRun.Display
public import Vir.Runtime

/-!
# Live automata

An automaton describes an initial state and a function that computes the next
state. Its live view provides Step, Play, Pause, and Stop controls for advancing
the computation one step at a time or playing it continuously.
-/
public section

namespace VersoLeanRun
open Lean.Vir

/-- An initial state and a function that computes its successor. -/
structure Automaton (α : Type) where
  /-- The state at the beginning of each run. -/
  initial : α
  /-- Compute the next state from the current one. -/
  step : α → α

/-- Observe an automaton as a display with a single step event.
The observation receives the step number, starting at zero, and the model state. -/
def Automaton.toDisplay (machine : Automaton α) (observe : Nat → α → Frame β) :
    Display (Nat × α) Unit β where
  initial := (0, machine.initial)
  update state _ := (state.1 + 1, machine.step state.2)
  observe state := observe state.1 state.2
  next _ := .step ()

/-- Record the initial state and `count` steps as a finite sequence.
With `count = 0`, the result contains only the initial state; `step` is not called. -/
def Automaton.trace (machine : Automaton α) (count : Nat)
    (label : Nat → String := toString) : Sequence α :=
  (machine.toDisplay fun i state => { label := label i, content := state }).record count

/-- A running computation, with its initial frame and an action that produces the next frame. -/
structure AutomatonSession (α : Type := Lean.Html) where
  initial : Frame α
  advance : RuntimeM (Frame α)

/-- Transform every observed frame of a running session, preserving labels and errors. -/
def AutomatonSession.map (f : α → β) (session : AutomatonSession α) : AutomatonSession β :=
  { initial := session.initial.map f
    advance := do pure ((← session.advance).map f) }

instance : Functor (fun α => AutomatonSession α) where
  map := AutomatonSession.map

/-- An action that starts a live run. -/
abbrev AutomatonView := RuntimeM AutomatonSession

/-- Choose a frame from the step number and current state.
Step zero shows the initial state; each subsequent frame follows one call to `step`. -/
def Automaton.observe (machine : Automaton α) (observe : Nat → α → Frame) : AutomatonView :=
  do
    let state ← RuntimeRef.new (machine.initial, 0)
    return {
      initial := observe 0 machine.initial
      advance := do
        let (current, index) ← state.get
        let next := machine.step current
        let index := index + 1
        state.set (next, index)
        return observe index next }

/-- Draw each state as HTML or SVG. The label function receives the step number, starting at zero. -/
def Automaton.view (machine : Automaton α)
    (render : α → Lean.Html := by
      first | exact id | exact fun value => Lean.Html.text (toString value))
    (label : Nat → String := toString) : AutomatonView :=
  machine.observe fun index state => { label := label index, content := render state }

/-- Replay a recorded sequence continuously, returning to its first step after the last.
Labels and error messages are preserved; an error disables further playback.
Each run starts at the first step; no states are recomputed. -/
def Sequence.cycleView (sequence : Sequence α)
    (render : α → Lean.Html := by
      first | exact id | exact fun value => Lean.Html.text (toString value)) : AutomatonView :=
  let observations := sequence.frames
  have nonempty : 0 < observations.size := by
    simp only [observations, Sequence.frames, Array.size_append, Array.size_singleton]
    exact Nat.add_pos_left (Nat.zero_lt_succ 0) sequence.steps.size
  let cursor : Automaton (Fin observations.size) := {
    initial := ⟨0, nonempty⟩
    step := fun index => ⟨(index.val + 1) % observations.size,
      Nat.mod_lt _ nonempty⟩ }
  cursor.observe fun _ index =>
    observations[index].map render

/-- Display an error message when the input cannot start a simulation. -/
def AutomatonView.error (message : String) : AutomatonView :=
  let frame : Frame := { label := "Input", content := .empty, error := some message }
  pure { initial := frame, advance := pure frame }

end VersoLeanRun

/-!
## States and transitions

For a counter, the state is a number and each transition adds one. For Game of
Life, the state is a board and each transition computes the next generation.

The same automaton can provide a recorded sequence or a live view:

```lean
open Lean VersoLeanRun

public def counter (seed : Nat) : Automaton Nat :=
  { initial := seed, step := Nat.succ }

public def recorded (seed : Nat) : Sequence Nat :=
  (counter seed).trace 4

public def live (seed : Nat) : AutomatonView :=
  (counter seed).view
    (fun value => html%{<p>Count: {toString value}</p>})
    (fun n => s!"Step {n}")
```

{name (full := VersoLeanRun.Automaton.trace)}`Automaton.trace` records a fixed number
of steps that readers can browse in either direction. A {lit}`leanRun` entry can
use {lit}`counter` or {lit}`recorded` directly; their numeric states use the
default text display. The {lit}`live` example customizes the HTML display and
step labels.
{name (full := VersoLeanRun.Automaton.view)}`Automaton.view` displays the current
state and computes the next one when the reader advances. Its default renderer
preserves HTML and converts other values to escaped text using {name}`ToString`.
A custom renderer can produce HTML or SVG.

## Labels and errors

{name (full := VersoLeanRun.Automaton.observe)}`Automaton.observe` builds a frame from both the step
number and the current state. This example labels each step and reports an error
once the value exceeds 100:

```lean
open Lean VersoLeanRun

public def watched (seed : Nat) : AutomatonView :=
  (counter seed).observe fun index state =>
    { label := s!"Step {index}"
      content := html%{<p>{toString state}</p>}
      error := if state > 100 then some "Value exceeds 100" else none }
```

Step zero displays the initial state. Each advance computes the next state,
then builds its frame. An error frame displays the failure and disables Play
and Step; the reader can start a fresh run. For invalid input,
{name (full := VersoLeanRun.AutomatonView.error)}`AutomatonView.error` provides an
error view with playback disabled.

## Replaying a sequence

{name (full := VersoLeanRun.Sequence.cycleView)}`Sequence.cycleView` turns a recorded
sequence into a looping view. It accepts the same optional drawing function
as {lit}`view` and keeps the labels and errors. Playback returns to the first
step after the last, unless an error prevents further advancement. It reuses
the recorded frames, so it does not need a transition function. The run retains
the complete recording for as long as it needs to replay it.

## Live runs

{name (full := VersoLeanRun.Automaton.observe)}`Automaton.observe` and
{name (full := VersoLeanRun.Automaton.view)}`Automaton.view` do not automatically
record previous states. A model or callback can still retain history or other
data; cyclic replay retains its recording. Each run starts from the model's
initial state and advances independently of other copies, with no fixed step
limit.

The [authoring guide's playback table](../guide/authoring/#guide-authoring-automata)
describes Run, Play, Pause, Stop, input edits, and Restart, including what happens
when a tab is hidden or the example is left.
-/
