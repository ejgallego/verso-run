module
public import VersoLeanRun.Views
public import LeanRunGallery.Palette
public section

namespace LeanRunGallery.Rules
open VersoLeanRun Lean.Vir

/-- With 180 columns and 84 rows, a pattern grown from the centre never
reaches the edge. -/
def columns : Nat := 180
def height : Nat := 84

def seed : Array Bool := (Array.range columns).map (· == columns / 2)

abbrev Row := Array Bool

/-- How to compute a row from the row above it. -/
abbrev Next := Nat → Row → Row

structure State where
  rule : Nat
  rows : Array (Array Bool) := #[seed]

inductive Event where
  | choose (rule : Nat)
  | grow

/-- Add up to 21 rows, so the pattern appears in a few frames. -/
def State.grow (next : Next) (s : State) : State :=
  let missing := height - s.rows.size
  let push := fun rows : Array (Array Bool) => rows.push (next s.rule rows.back!)
  { s with rows := Nat.repeat push (min 21 missing) s.rows }

/-- The eight neighbourhoods, from 111 down to 000, above the cell each one produces. -/
private def table (rule : Nat) : Array CanvasCmd := Id.run do
  let mut commands := #[]
  for k in [:8] do
    let code := 7 - k
    let x := 34 + k * 86
    for j in [:3] do
      commands := commands.push (rect (x + j * 17) 12 15 15 (if code.testBit (2 - j) then teal else slate))
    commands := commands.push (rect (x + 17) 31 15 15 (if rule.testBit code then gold else slate))
  return commands

/-- Join neighbouring live cells, so each run needs one rectangle. -/
private def cells (rows : Array (Array Bool)) : Array CanvasCmd := Id.run do
  let mut commands := #[]
  for row in rows, y in [:height] do
    let mut start := 0
    for x in [:columns + 1] do
      unless row[x]?.getD false do
        if start < x then
          commands := commands.push <| .fillRect (start * 4).toFloat (64 + y * 4).toFloat
            ((x - start) * 4).toFloat 4 teal
        start := x + 1
  return commands

private def binary (rule : Nat) : String :=
  String.ofList ((List.range 8).map fun k => if rule.testBit (7 - k) then '1' else '0')

def draw (s : State) : CanvasView :=
  .ofCommands 720 400 (#[.clear ink] ++ table s.rule ++ cells s.rows)
    s!"{s.rule} = {binary s.rule} in binary, one digit for each case above"

def model (next : Next) : Display State Event CanvasView where
  initial := { rule := 30 }
  update s
    | .choose rule => State.grow next { rule }
    | .grow => s.grow next
  next s := if s.rows.size < height then .refine .grow else .idle
  observe s := { label := s!"Rule {s.rule}, {s.rows.size} rows", content := draw s }

def play (next : Next) (rule : Nat) : RuntimeM (DisplayView CanvasView) :=
  (model next).slider
    { label := "Rule", max := 255, value := (min rule 255).toUInt32 } .choose

-- ANCHOR: rules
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
-- ANCHOR_END: rules

end LeanRunGallery.Rules
