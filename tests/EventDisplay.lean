module
import VersoLeanRun.Views
meta import VersoLeanRun.Views
import LeanRunGate.Stack
meta import LeanRunGate.Stack
open VersoLeanRun
set_option compiler.postponeCompile false

-- Squares computed up to a target. Each refinement step computes the next
-- square. A new target replaces the old one and keeps the computed squares.
structure Squares where
  target : Nat
  computed : Array Nat := #[]

inductive SquaresEvent where
  | extend
  | retarget : Nat → SquaresEvent

def squares (target : Nat) : Display Squares SquaresEvent (Array Nat) where
  initial := { target }
  update s e := match e with
    | .extend => { s with computed := s.computed.push (s.computed.size ^ 2) }
    | .retarget target => { s with target }
  observe s := { label := s!"Target {s.target}", content := s.computed }
  next s := if s.computed.size ≤ s.target then .refine .extend else .idle

-- Refinement stops when the model reports idle, before the limit is reached.
def settled := (squares 3).record 10
#guard settled.initial.content == #[]
#guard settled.steps.map (·.content) == #[#[0], #[0, 1], #[0, 1, 4], #[0, 1, 4, 9]]
#guard settled.frames.all (·.label == "Target 3")

-- Retarget a partial result using the saved state. Already computed squares
-- remain available even if the new target requires no additional work.
def partway := (squares 10).runFrom (squares 10).initial 2
#guard partway.reason == .limit
#guard partway.sequence.frames.map (·.content) == #[#[], #[0], #[0, 1]]
#guard partway.state.computed == #[0, 1]

def resumed (target : Nat) : Display.Recording Squares (Array Nat) :=
  let d := squares 10
  d.runFrom (d.update partway.state (.retarget target)) 3

#guard (resumed 4).sequence.initial.content == #[0, 1]
#guard (resumed 4).sequence.steps.map (·.content) == #[#[0, 1, 4], #[0, 1, 4, 9], #[0, 1, 4, 9, 16]]
#guard (resumed 4).sequence.frames.all (·.label == "Target 4")
#guard (resumed 4).reason == .idle
#guard (resumed 1).sequence.frames.map (·.content) == #[#[0, 1]]
#guard (resumed 1).reason == .idle

-- A model that always asks for more refinement stops at the record limit.
def endless : Display Nat Unit Nat where
  initial := 0
  update n _ := n + 1
  observe n := { label := s!"Pass {n}", content := n }
  next _ := .refine ()
#guard (endless.record 5).frames.map (·.content) == #[0, 1, 2, 3, 4, 5]
#guard (endless.record 0).frames.size == 1

-- Even a model that keeps proposing steps must stop at the first error.
def failing (atStep : Nat) : Display (Nat × Nat) Unit Nat :=
  (Automaton.mk 0 Nat.succ).toDisplay fun i n =>
    { label := s!"Step {i}", content := n, error := if i == atStep then some "halt" else none }

#guard ((failing 0).record 3).steps.isEmpty
#guard ((failing 0).record 3).initial.error == some "halt"
#guard ((failing 2).record 8).frames.map (·.content) == #[0, 1, 2]
#guard ((failing 2).record 8).frames.map (·.label) == #["Step 0", "Step 1", "Step 2"]
#guard ((failing 2).record 8).steps[1]!.error == some "halt"
#guard ((failing 2).runFrom (0, 0) 2).reason == .error
#guard ((failing 0).runFrom (0, 0) 0).reason == .error

-- Exercise a finite instruction stream with the demo's actual operations.
open LeanRunGate.Stack in
def program (words : List String) : Display (List String × Frame (List Nat)) String (List Nat) where
  initial := (words, { label := "Start", content := [] })
  next s := match s.1 with
    | [] => .done
    | word :: _ => .step word
  update s word :=
    let values := s.2.content
    let frame := match parse word >>= fun op => step op values with
      | .ok result => { label := word, content := result : Frame (List Nat) }
      | .error msg => { label := word, content := values, error := some msg }
    (s.1.tail, frame)
  observe := Prod.snd

def stackRun (source : String) (limit : Nat) :=
  let d := program (source.splitOn " ")
  d.runFrom d.initial limit

def complete := stackRun "6 7 * 2 +" 5
#guard complete.reason == .done
#guard complete.state.2.content == [44]
#guard complete.sequence.steps.map (·.content) ==
  (LeanRunGate.Stack.evaluate "6 7 * 2 +").steps.map (·.after)
#guard (stackRun "6 7 * 2 +" 4).reason == .limit
#guard (stackRun "6 7 * 2 +" 50).sequence.frames.size == 6
#guard (stackRun "2 + 3" 5).reason == .error
#guard (stackRun "2 + 3" 5).sequence.frames.map (·.content) == #[[], [2], [2]]

-- Both kinds of event count towards the same bound. Finishing exactly at
-- the bound is different from running out of transitions.
def mixed : Display Nat Nat Nat where
  initial := 0
  update n amount := n + amount
  observe n := { label := toString n, content := n }
  next n := match n with
    | 0 => .step 2
    | 2 => .refine 3
    | _ => .done

#guard (mixed.runFrom 0 1).reason == .limit
#guard (mixed.runFrom 0 2).reason == .done
#guard (mixed.runFrom 5 0).reason == .done
#guard (mixed.record 8).frames.map (·.content) == #[0, 2, 5]
