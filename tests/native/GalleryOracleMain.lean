import LeanRunGallery.Rules
import LeanRunGallery.Life
import LeanRunGallery.Queens
import LeanRunGallery.Sorting
import LeanRunGallery.Mandelbrot
import LeanRunGallery.Lorenz
import LeanRunGallery.Lissajous
import LeanRunGallery.Stack
import VersoLeanRun.Views
import Lean.Data.Json

/-! Native results for the published examples, and independent checks of their models. -/

open VersoLeanRun LeanRunGallery Lean

private def frame (f : Frame CanvasView) : Except String Json := do
  let view ← f.content.validate
  return .mkObj [("label", .str f.label), ("caption", .str view.caption)]

/-- The frames after `skip` automatic updates and each of the next `count` steps. -/
private def frames (d : Display σ ε CanvasView) (start : σ) (skip count : Nat) : Except String Json := do
  let mut state := (d.runFrom start skip).state
  let mut result := #[← frame (d.observe state)]
  for _ in [:count] do
    state := (d.runFrom state 1).state
    result := result.push (← frame (d.observe state))
  return .arr result

private def recorded (view : SequenceView) : Json :=
  .arr <| view.frames.map fun f => .mkObj
    [("label", .str f.label), ("html", .str f.content.render), ("error", .str (f.error.getD ""))]

/-- Count neighbours cell by cell, without the lists used by the example. -/
private def slowGeneration (board : Array Bool) : Array Bool := Id.run do
  let mut out := #[]
  for r in [:Life.rows] do
    for c in [:Life.columns] do
      let mut n := 0
      for y in [r - 1 : min Life.rows (r + 2)] do
        for x in [c - 1 : min Life.columns (c + 2)] do
          if (y, x) != (r, c) && board[y * Life.columns + x]! then n := n + 1
      out := out.push (if board[r * Life.columns + c]! then n == 2 || n == 3 else n == 3)
  return out

private def check (name : String) (ok : Bool) : Except String Unit :=
  unless ok do throw s!"{name} failed"

private def checks : Except String Unit := do
  let mut board ← Life.parse Life.gun
  let mut slow := board
  let cells := (board.filter id).size
  -- After 30 generations the gun is back at its start with one new glider.
  for i in [1:151] do
    board := Life.generation Life.rule board
    slow := slowGeneration slow
    check s!"Life generation {i}" (board == slow)
    if i == 30 || i == 60 then check "Glider gun period" ((board.filter id).size == cells + i / 6)
  for size in [4:13] do
    let mut s : Queens.Search := { size }
    for _ in [:600] do
      if s.queens.length < size then s := Queens.step s
    let queens := s.queens.toArray
    check s!"{size} queens" (queens.size == size && (List.range size).all fun i =>
      (List.range i).all fun j => queens[i]! != queens[j]! &&
        max queens[i]! queens[j]! - min queens[i]! queens[j]! != i - j)

def main : IO Unit := do
  let run : Except String Json := do
    checks
    let life := Life.model Life.rule Life.gun
    let queens := Queens.model Queens.safe Queens.step 8
    let set := Mandelbrot.model Mandelbrot.next Mandelbrot.escaped
    let curve := Lissajous.model Lissajous.point 20
    let tuned := curve.update curve.initial (.tune ⟨3, 2⟩)
    let .error badLife := Life.parse "#x" | throw "A bad pattern was accepted"
    return .mkObj [
      ("rules", ← frames (Rules.model Rules.next) { rule := 30 } 9 0),
      ("rules90", ← frames (Rules.model Rules.next) { rule := 90 } 9 0),
      ("life", ← frames life life.initial 0 8),
      ("lifeError", .str badLife),
      ("queens", ← frames queens queens.initial 0 14),
      ("mandelbrot", ← frames set (set.update set.initial (.move ⟨156, 146⟩)) 9 0),
      ("mandelbrotMoved", ← frames set (set.update set.initial (.move ⟨200, 146⟩)) 9 0),
      ("lissajous", ← frames curve tuned 0 5),
      ("lissajousTuned", ← frames curve (curve.update (curve.runFrom tuned 5).state (.tune ⟨5, 2⟩)) 0 0),
      ("lorenz", .str (Lorenz.butterfly 4000).caption),
      ("lorenzShort", .str (Lorenz.butterfly 100).caption),
      ("sorting", recorded (Sorting.watch "31 74 12 90 55 8 67 43 82 25 60 38")),
      ("stack", recorded (Stack.run "6 7 * 2 +")),
      ("stackShort", recorded (Stack.run "1 +"))]
  IO.println (← IO.ofExcept run).compress
