/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
-/
module
public import VersoLeanRun.DisplaySession
public import Init.Data.Queue
public import Vir.Js
public meta import Vir.Attributes
public section

namespace VersoLeanRun.Playback
open Lean.Vir Display

-- Playback orders whole targets. Only the model needs to interpret one.
variable {α : Type}

-- Consecutive edits replace the last target until a Step seals it.
-- Keep steps with their target so losing the current proposal never loses
-- a step behind a future edit. A long run of clicks takes constant space.
structure Requests (α : Type) where
  steps : Nat := 0
  sealed : Std.Queue (α × Nat) := ∅
  last : Option (α × Nat) := none

def Requests.edit (q : Requests α) (t : α) : Requests α :=
  let sealed := match q.last with
    | some (a, n+1) => q.sealed.enqueue (a, n+1)
    | _ => q.sealed
  { q with sealed, last := some (t, 0) }

def Requests.step (q : Requests α) : Requests α :=
  match q.last with
  | none => { q with steps := q.steps + 1 }
  | some (t, n) => { q with last := some (t, n+1) }

def Requests.next (q : Requests α) : Option α × Requests α :=
  if q.steps > 0 then (none, { q with steps := q.steps - 1 })
  else match q.sealed.dequeue?, q.last with
    | some ((t, n), rest), _ => (some t, { q with sealed := rest, steps := n })
    | none, some (t, n) => (some t, { steps := n })
    | none, none => (none, {})

inductive Phase where
  | parked | armed | busy
  deriving BEq

structure State (α : Type) where
  display : Bool := true
  resume : Bool := false
  demand : Option Demand := none
  playing : Bool := false
  behind : Bool := false
  delay : UInt32 := 200
  hidden : Bool := false
  waiting : Requests α := {}
  phase : Phase := .parked
  stamp : Nat := 0

inductive Event (α : Type) where
  | toggle | step | restart | published | start
  | delay (ms : UInt32)
  | suspend (hidden : Bool)
  | edit (target : α)
  | tick (stamp : Nat)
  | present (demand : Demand)
  deriving Repr

-- The mode belongs to the visible frame. Activity can change between paints.
inductive ControlMode where
  | playback | adjust | finished
  deriving BEq, Repr

inductive Activity where
  | ready | updating | complete | playing | advancing | paused | failed
  deriving BEq, Repr

structure Toolbar where
  mode : ControlMode
  activity : Activity
  canStep : Bool
  behind : Bool
  delay : UInt32
  deriving BEq, Repr

-- A held projection accompanies the next host notification. A refresh
-- updates the current toolbar. A swap publishes the newly painted surface.
inductive Publication where
  | hold | refresh | swap
  deriving BEq, Repr

-- One transition can replace a timer or start a worker call. Stop is
-- independent of this protocol and never waits for the controller.
inductive Effect (α : Type) where
  | keep | cancel | start | advance
  | arm (stamp : Nat) (ms : UInt32)
  | dispatch (target : α)
  deriving BEq, Repr

structure Decision (α : Type) where
  toolbar : Toolbar
  publication : Publication
  effect : Effect α
  deriving BEq, Repr

-- Displays can queue Steps while a frame is pending. Automata accept
-- a single Step and wait until its frame has been presented.
private def State.canStep (s : State α) : Bool :=
  !s.hidden && !s.playing && s.demand == some .step && (s.display || s.phase != .busy)

private def State.toolbar (s : State α) : Toolbar :=
  let moving := s.phase == .busy || s.behind
  let (mode, activity) : ControlMode × Activity := match s.demand with
    | some .step =>
      (.playback, if s.playing then .playing else if moving then .advancing else .paused)
    | some .done => (.finished, .complete)
    | some .error => (if s.display then .finished else .playback, .failed)
    | demand =>
      (.adjust, if s.hidden then .paused else if demand == some .refine || moving then .updating else .ready)
  { mode, activity, canStep := s.canStep, behind := s.behind, delay := s.delay }

private def finish (s : State α) (effect : Effect α) (publication := Publication.hold) :
    State α × Decision α :=
  (s, ⟨s.toolbar, publication, effect⟩)

private def terminal (d : Demand) : Bool := d == .done || d == .error

private def schedule (s : State α) : State α × Effect α := Id.run do
  if s.phase == .busy then return (s, .keep)
  let drain := s.waiting.steps != 0 || s.waiting.last.isSome || s.demand == some .refine
  let play := s.playing && s.demand == some .step
  if s.hidden || !(drain || play) then
    return ({ s with phase := .parked }, .cancel)
  let id := s.stamp + 1
  return ({ s with phase := .armed, stamp := id }, .arm id (if drain then 0 else s.delay))

private def send (s : State α) : State α × Effect α :=
  let (target, waiting) := s.waiting.next
  let effect := target.elim Effect.advance Effect.dispatch
  ({ s with phase := .busy, waiting }, effect)

private def accept (s : State α) (d : Demand) : State α × Bool :=
  let behind := s.waiting.steps == 0 && s.waiting.last.isSome && !terminal d
  ({ s with behind }, !behind || s.behind)

private def shown (s : State α) (d : Demand) : State α :=
  let next := { s with demand := some d }
  if d == .step then next
  else
    let waiting := if terminal d then {} else { s.waiting with steps := 0 }
    { next with playing := false, waiting }

private def play (s : State α) : State α × Effect α :=
  if s.hidden || s.playing || s.demand != some .step then (s, .keep)
  else if s.phase == .busy then ({ s with playing := true }, .keep)
  else ({ s with playing := true, phase := .parked }, .start)

/-- Process one event for a placement. Presentation releases the clock.
A skipped frame preserves the last visible demand and drains the next edit. -/
def update (s : State α) (e : Event α) : State α × Decision α :=
  let keep := finish s .keep
  let control := fun (next : State α × Effect α) =>
    finish next.1 next.2 (if next.1.playing != s.playing then .refresh else .hold)
  match e with
  | .present d =>
    let (staged, visible) := accept s d
    let next := if visible then shown staged d else staged
    let (p, effect) := schedule { next with phase := .parked, resume := s.resume && d == .step }
    finish p effect (if visible then .swap else .hold)
  | .restart =>
    finish { display := s.display, resume := s.playing, delay := s.delay, hidden := s.hidden,
             stamp := s.stamp } .cancel
  | .published => if s.resume then control (play { s with resume := false }) else keep
  -- A Play observer can pause, edit, suspend or replace this run. Reserve
  -- the worker only after the host has delivered that notification.
  | .start =>
    if s.playing && !s.hidden && s.phase == .parked then control (send s) else keep
  | .toggle =>
    let next := { s with resume := false }
    control <| if s.playing then schedule { next with playing := false } else play next
  | .suspend hidden =>
    -- The host publishes visibility and the updated toolbar together.
    let (p, effect) := schedule { s with hidden, playing := s.playing && !hidden, resume := s.resume && !hidden }
    finish p effect .hold
  | .delay ms =>
    let next := { s with delay := ms }
    let (p, effect) := if s.phase == .armed && s.playing && s.waiting.steps == 0 && s.waiting.last.isNone
      then schedule next else (next, .keep)
    finish p effect .refresh
  | .edit t =>
    if s.display && !s.hidden && s.demand.any (fun d => !terminal d)
    then control <| schedule { s with playing := false, resume := false, waiting := s.waiting.edit t }
    else keep
  | .step =>
    if !s.canStep then keep
    else if !s.display then control (send { s with resume := false })
    else
      let next := { s with resume := false, waiting := s.waiting.step }
      if s.phase == .armed then finish next .keep else control (schedule next)
  | .tick id => if s.phase == .armed && s.stamp == id then control (send s) else keep

-- VIR holds the host target by reference, including structured inputs.
abbrev Cell := JSL (RuntimeRef (State Js.Any))

@[vir_export] def create (display : Bool) (delay : UInt32) (hidden : Bool) : RuntimeM Cell := do
  LeanRef.toJSL (← RuntimeRef.new ({ display, delay, hidden } : State Js.Any))

@[vir_export] def drive (cell : Cell) (e : Event Js.Any) : RuntimeM (Decision Js.Any) := do
  let ref ← LeanRef.fromJSL cell
  ref.modifyGet fun s =>
    let (next, decision) := update s e
    (decision, next)

end VersoLeanRun.Playback
