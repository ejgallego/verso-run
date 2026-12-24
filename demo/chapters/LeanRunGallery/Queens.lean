module
public import VersoLeanRun.Views
public section

namespace LeanRunGallery.Queens
open VersoLeanRun

-- ANCHOR: search
/-- Queens are listed from the newest row to the first. `column` is the next
square to try in the row after them. -/
structure Search where
  size : Nat
  queens : List Nat := []
  column : Nat := 0
  tried : Nat := 0

/-- A new queen must avoid every earlier column and diagonal. -/
def safe (column : Nat) (queens : List Nat) : Bool :=
  queens.zipIdx.all fun (q, i) =>
    q != column && q + (i + 1) != column && column + (i + 1) != q

def Search.solved (s : Search) : Bool := s.queens.length == s.size

/-- Place a queen on the first safe square in this row. If there is none,
take back the previous queen and continue from the square after it. -/
def Search.step (s : Search) : Search :=
  let free := fun c => s.column ≤ c && safe c s.queens
  match (List.range s.size).find? free, s.queens with
  | some c, queens =>
    { s with queens := c :: queens, column := 0, tried := s.tried + 1 }
  | none, last :: queens => { s with queens, column := last + 1 }
  | none, [] => s
-- ANCHOR_END: search

inductive Event where
  | resize (size : Nat)
  | step

private def ink := CanvasColor.rgb 12 16 28
private def pale := CanvasColor.rgb 37 52 73
private def dark := CanvasColor.rgb 25 35 52
private def teal := CanvasColor.rgb 118 227 202
private def gold := CanvasColor.rgb 255 191 105
private def shade := CanvasColor.rgba 255 191 105 46

def draw (s : Search) : CanvasView := Id.run do
  let side := 384 / s.size
  let left := (720 - side * s.size) / 2
  let top := (400 - side * s.size) / 2
  let queens := s.queens.reverse.toArray
  let row := queens.size
  let mut commands := #[CanvasCmd.clear ink]
  for r in [:s.size] do
    for c in [:s.size] do
      let square := fun color => CanvasCmd.fillRect (left + c * side).toFloat
        (top + r * side).toFloat side.toFloat side.toFloat color
      commands := commands.push (square (if (r + c) % 2 == 0 then pale else dark))
      if r == row && c ≥ s.column && safe c s.queens then
        commands := commands.push (square shade)
  for c in queens, r in [:s.size] do
    let x := (left + c * side).toFloat + side.toFloat / 2
    let y := (top + r * side).toFloat + side.toFloat / 2
    commands := commands.push (.fillCircle x y (side.toFloat * 0.32) (if s.solved then gold else teal))
  let status := if s.solved then "Solved" else s!"{row} of {s.size} queens"
  return .ofCommands 720 400 commands s!"{status} after {s.tried} placements"

def model (size : Nat) : Display Search Event CanvasView where
  initial := { size }
  update s
    | .resize size => { size }
    | .step => s.step
  next s := if s.solved then .idle else .step .step
  observe s := { label := s!"{s.tried} placements", content := draw s }

-- ANCHOR: queens
def solve (size : Nat) : Lean.Vir.RuntimeM (DisplayView CanvasView) :=
  let size := min 12 (max 4 size)
  (model size).slider
    { label := "Board size", min := 4, max := 12, value := size.toUInt32 }
    .resize
-- ANCHOR_END: queens

end LeanRunGallery.Queens
