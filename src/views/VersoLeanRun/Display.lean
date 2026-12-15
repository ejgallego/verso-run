/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
-/
module
public import VersoLeanRun.Sequence
meta import VersoLeanRun.Sequence

/-!
# Event-driven displays

A display describes how a computation responds to events and what each state
looks like. For example, a counter can accept a new target and count towards it.
The counter keeps both numbers in its state. Each frame shows just the count.

A bounded recording turns the display into a {name (full := VersoLeanRun.Sequence)}`Sequence`.
A {lit}`leanRun` entry can return that recording for playback. Only the recorded frames
reach the browser controls. Playing or seeking sends no events to the model.
-/
public section

namespace VersoLeanRun

/-- What the model proposes from the current state. -/
inductive Display.Next (Event : Type) where
  /-- Wait for an external event. Recording stops at this point. -/
  | idle
  /-- Propose one step of the computation. -/
  | step (event : Event)
  /-- Propose one batch of work towards the current target. -/
  | refine (event : Event)
  /-- The computation has finished successfully. -/
  | done

/-- A pure model with typed events and labelled observations. -/
structure Display (State Event View : Type) where
  /-- State at the start of a run. -/
  initial : State
  /-- Apply one event to the current state. -/
  update : State → Event → State
  /-- Project the state to a frame, including any error at this point. -/
  observe : State → Frame View
  /-- Choose the next action from the current state. -/
  next : State → Display.Next Event

/-- Why the recording ended. A frame error takes precedence over the next action. -/
inductive Display.StopReason where
  /-- The model is waiting for input. -/
  | idle
  /-- The computation finished. -/
  | done
  /-- The model proposed more work than the transition budget allowed. -/
  | limit
  /-- The last recorded frame contains an error. -/
  | error
  deriving BEq, Repr

/-- A bounded run retains the model state separately from its observations. -/
structure Display.Recording (State View : Type) where
  /-- State that produced the last frame. -/
  state : State
  /-- Frames in order, including the observation of the starting state. -/
  sequence : Sequence View
  /-- The reason this run stopped. -/
  reason : Display.StopReason

/-- Record the supplied state and at most `limit` transitions. Recording treats
steps and refinements alike: each applies its event and adds one frame. An error
ends the run immediately. At the limit, inspect the next action without applying
it so a model that just finished reports completion. -/
def Display.runFrom (display : Display σ ε α) (start : σ) (limit : Nat) :
    Display.Recording σ α := Id.run do
  let initial := display.observe start
  let mut state := start
  let mut frame := initial
  let mut steps := #[]
  let mut reason := Display.StopReason.limit
  for i in [:limit + 1] do
    if frame.error.isSome then
      reason := .error
      break
    match display.next state with
    | .idle =>
      reason := .idle
      break
    | .done =>
      reason := .done
      break
    | .step event | .refine event =>
      if i == limit then break
      state := display.update state event
      frame := display.observe state
      steps := steps.push frame
  return { state, sequence := { initial, steps }, reason }

/-- Keep just the observations from a run starting at the initial state.
Use `runFrom` to retain the final state and the reason the run stopped. -/
def Display.record (display : Display σ ε α) (limit : Nat) : Sequence α :=
  (display.runFrom display.initial limit).sequence

end VersoLeanRun

/-!
## Choosing a target

Lean code can set a target before recording or apply another event to the
state returned by a previous run. If the new target is below the
current count, the model resets the count to that target. Otherwise it
continues from the current count.

```lean
open VersoLeanRun

public inductive CounterEvent where
  | target : Nat → CounterEvent
  | increment

public def counter : Display (Nat × Nat) CounterEvent Nat where
  initial := (0, 0)
  update s
    | .target n => (min s.1 n, n)
    | .increment => (s.1 + 1, s.2)
  observe s := { label := s!"Counting to {s.2}", content := s.1 }
  next s := if s.1 < s.2 then .step .increment else .idle

public def countTo (target : Nat) : SequenceView :=
  let start := counter.update counter.initial (.target target)
  let run := counter.runFrom start (SequenceView.maxFrames - 1)
  if run.reason == .limit then
    SequenceView.error "Choose a target below 128."
  else
    run.sequence.view

#guard (countTo 3).frames.map (fun f => f.content.render) == #["0", "1", "2", "3"]
#guard (countTo 128).initial.error.isSome
```

With a target of 3 the model reaches 3 and returns {lit}`.idle`. The first
observation counts towards the 128-frame playback limit, leaving room for
127 transitions. The example reports a larger target as an input error.

Recording applies both {lit}`.step` and {lit}`.refine` events in order.
Each transition adds one frame. The worker computes the entire recording
before playback begins, so each update must bound its own work.

For a model that always takes another step, [live automata](VersoLeanRun/Automaton/)
provide a simpler interface. The {lit}`Automaton.toDisplay` adapter pairs
the state with a step number and accepts a custom observation.
-/
