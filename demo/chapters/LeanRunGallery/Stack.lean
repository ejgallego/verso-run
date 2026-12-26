module
public import VersoLeanRun.Views
public section

namespace LeanRunGallery.Stack
open VersoLeanRun Lean

-- ANCHOR: instruction
inductive Instruction where
  | push (n : Nat) | add | mul | dup | swap
  deriving Repr
-- ANCHOR_END: instruction

private def parse (word : String) : Except String Instruction :=
  match word with
  | "+" => .ok .add
  | "*" => .ok .mul
  | "dup" => .ok .dup
  | "swap" => .ok .swap
  | _ => match word.toNat? with
    | some n => .ok (.push n)
    | none => .error s!"'{word}' is not a number, +, *, dup or swap."

private def source : Instruction → String
  | .push n => s!"(.push {n})"
  | .add => ".add" | .mul => ".mul" | .dup => ".dup" | .swap => ".swap"

/-- A stack drawn with its top, the head of the list, uppermost. -/
private def pile (title : String) (values : List Nat) (changed : Nat) : Html :=
  let cells := values.zipIdx.map fun (n, i) =>
    let color := if i < changed then "#d9f3ec;border-color:#0d9488" else "#f1f5f9;border-color:#cbd5e1"
    html%{<div style={s!"padding:4px 14px;margin-top:4px;border:1px solid;border-radius:4px;min-width:3rem;overflow-wrap:anywhere;background:{color}"}>{toString n}</div>}
  html%{<div style="display:flex;flex-direction:column;min-height:150px;text-align:center">
    <div style="margin-top:auto">{Html.ofArray cells.toArray}</div>
    <div style="margin-top:6px;padding-top:4px;border-top:2px solid #40546a;color:#536273;font:13px system-ui">{title}</div></div>}

/-- The call to `step`, its result, and both stacks. -/
private def frame (call : String) (before after : List Nat) (consumed produced : Nat) : Html :=
  html%{<div style="padding:12px 16px;font:15px ui-monospace,Menlo,Consolas,monospace;color:#1e2936">
    <p style="margin:0 0 12px">{call}</p>
    <div style="display:flex;gap:28px;align-items:flex-end">
      {pile "before" before consumed}<span style="padding-bottom:34px;color:#536273">{"→"}</span>{pile "after" after produced}</div></div>}

def trace (step : Instruction → List Nat → Option (List Nat)) (program : String) : SequenceView := Id.run do
  let words := (program.splitOn " ").filter (!·.isEmpty)
  if words.isEmpty then return .error "Enter a program, for example 6 7 * 2 +"
  if words.length > 32 then return .error "Use at most 32 instructions."
  let mut stack : List Nat := []
  let mut frames : Array Frame := #[]
  for word in words do
    match parse word with
    | .error message => return .error message
    | .ok instruction =>
      let call := s!"step {source instruction} {stack}"
      match step instruction stack with
      | none =>
        frames := frames.push { label := word, content := frame s!"{call} = none" stack stack 0 0
                                error := some s!"'{word}' needs more values on the stack." }
        break
      | some next =>
        if next.length > 12 || next.any (· > 10 ^ 40) then
          return .error "This demo stops at 12 values or 40 digits."
        let (consumed, produced) := match instruction with
          | .push _ => (0, 1) | .add | .mul => (2, 1) | .dup => (1, 2) | .swap => (2, 2)
        frames := frames.push { label := word, content := frame s!"{call} = some {next}" stack next consumed produced }
        stack := next
  let some first := frames[0]? | return .error "Enter a program, for example 6 7 * 2 +"
  return { initial := first, steps := frames.extract 1 frames.size }

-- ANCHOR: stack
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
-- ANCHOR_END: stack

end LeanRunGallery.Stack
