module
public import VersoLeanRun.Views
public import LeanRunGallery.Palette
public section

namespace LeanRunGallery.Queens
open VersoLeanRun Lean.Vir

-- ANCHOR: search
/-- One queen per row, newest first. `column` is where to look next. -/
structure Search where
  size : Nat
  queens : List Nat := []
  column : Nat := 0
-- ANCHOR_END: search

inductive Event where
  | resize (size : Nat)
  | step

private def row (s : Search) : Nat := s.queens.length

/-- What the next step will do, found by running it. -/
private def plan (step : Search → Search) (s : Search) : String :=
  if row s == s.size then "Puzzle solved." else
  let next := step s
  match next.queens, decide (row next > row s) with
  | c :: _, true => s!"Place a queen in column {c}."
  | _, _ => "No safe square remains. Go back one row."

def draw (safe : Nat → List Nat → Bool) (step : Search → Search) (s : Search) : CanvasView := Id.run do
  let side := 480 / s.size
  let square := fun (r c : Nat) (radius : Float) => CanvasCmd.fillCircle
    (c * side + side / 2).toFloat (r * side + side / 2).toFloat (side.toFloat * radius)
  let mut commands := #[CanvasCmd.clear ink]
  for r in [:s.size] do
    for c in [:s.size] do
      commands := commands.push <|
        rect (c * side) (r * side) side side (if (r + c) % 2 == 0 then slate else shade)
      if r == row s then
        if !safe c s.queens then commands := commands.push (square r c 0.1 rose)
        else if s.column ≤ c then commands := commands.push (square r c 0.1 gold)
  for c in s.queens.reverse, r in [:s.size] do
    commands := commands.push (square r c 0.32 (if row s == s.size then gold else teal))
  let size := (side * s.size).toUInt32
  return .ofCommands size size commands s!"queens = {s.queens}, column = {s.column}. {plan step s}"

def model (safe : Nat → List Nat → Bool) (step : Search → Search) (size : Nat) :
    Display (Search × Nat) Event CanvasView where
  initial := ({ size }, 0)
  update s
    | .resize size => ({ size }, 0)
    | .step => (step s.1, s.2 + 1)
  next s := if row s.1 == s.1.size then .idle else .step .step
  observe s := { label := s!"Step {s.2}", content := draw safe step s.1 }

def play (safe : Nat → List Nat → Bool) (step : Search → Search) (size : Nat) :
    RuntimeM (DisplayView CanvasView) :=
  let size := min 12 (max 4 size)
  (model safe step size).slider
    { label := "Board size", min := 4, max := 12, value := size.toUInt32 } .resize

-- ANCHOR: queens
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
-- ANCHOR_END: queens

end LeanRunGallery.Queens
