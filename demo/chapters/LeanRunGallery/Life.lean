module
public import VersoLeanRun.Views
public import LeanRunGallery.Palette
public section

namespace LeanRunGallery.Life
open VersoLeanRun Lean.Vir

def columns : Nat := 90
def rows : Nat := 48

/-- Whether a cell lives in the next generation. -/
abbrev Rule := (alive : Bool) → (neighbours : Nat) → Bool

-- ANCHOR: generation
/-- Every new cell reads the old board, so all cells change together. -/
def generation (rule : Rule) (board : Array Bool) : Array Bool :=
  -- Rows and columns count from 1, so 0 is outside the board.
  let alive := fun (row, col) =>
    0 < row && row ≤ rows && 0 < col && col ≤ columns &&
      board[(row - 1) * columns + (col - 1)]!
  board.mapIdx fun i cell =>
    let r := i / columns + 1
    let c := i % columns + 1
    let around :=
      [(r - 1, c - 1), (r - 1, c), (r - 1, c + 1),
       (r,     c - 1),             (r,     c + 1),
       (r + 1, c - 1), (r + 1, c), (r + 1, c + 1)]
    rule cell (around.countP alive)
-- ANCHOR_END: generation

/-- Place a text pattern near the top left. `#` is alive; `.` and a space are dead. -/
def parse (text : String) : Except String (Array Bool) := do
  let lines := (text.replace "\r" "").splitOn "\n"
  if lines.length > rows - 4 || lines.any (·.length > columns - 4) then
    throw s!"Use at most {rows - 4} rows of {columns - 4} cells."
  let mut board := Array.replicate (columns * rows) false
  for (line, row) in lines.zipIdx do
    for (cell, col) in line.toList.zipIdx do
      unless cell == '#' || cell == '.' || cell == ' ' do throw s!"Use # for a live cell and . for a dead one, not '{cell}'."
      if cell == '#' then board := board.set! ((row + 2) * columns + col + 2) true
  unless board.any id do throw "Add at least one live cell, written as #."
  return board

structure State where
  before : Array Bool
  board : Array Bool
  number : Nat := 0
  stride : Nat := 1
  error : Option String := none

inductive Event where
  | stride (generations : Nat)
  | step

def State.step (rule : Rule) (s : State) : State :=
  Nat.repeat (fun s => { s with before := s.board, board := generation rule s.board, number := s.number + 1 })
    s.stride s

/-- Born cells are gold, survivors teal and cells that just died dim. -/
def draw (s : State) : CanvasView := Id.run do
  let mut commands := #[CanvasCmd.clear ink]
  let mut born := 0
  let mut survived := 0
  let mut died := 0
  for now in s.board, old in s.before, i in [:columns * rows] do
    if now || old then
      let color := if !now then slate else if old then teal else gold
      if !now then died := died + 1 else if old then survived := survived + 1 else born := born + 1
      commands := commands.push (rect (i % columns * 8) (i / columns * 8) 7 7 color)
  let caption := if s.number == 0 then s!"{survived} live cells"
    else s!"{born} born, {survived} survived, {died} died"
  return .ofCommands (columns * 8).toUInt32 (rows * 8).toUInt32 commands caption

def model (rule : Rule) (seed : String) : Display State Event CanvasView where
  initial := match parse seed with
    | .ok board => { before := board, board }
    | .error message => { before := #[], board := #[], error := some message }
  update s
    | .stride stride => { s with stride := max 1 stride }
    | .step => s.step rule
  next _ := .step .step
  observe s := { label := s!"Generation {s.number}", content := draw s, error := s.error }

def play (rule : Rule) (seed : String) : RuntimeM (DisplayView CanvasView) :=
  (model rule seed).slider { label := "Generations per step", min := 1, max := 10, value := 1 } .stride

-- ANCHOR: life
/-- A dead cell with three live neighbours is born.
A live cell with two or three survives. -/
def rule (alive : Bool) (neighbours : Nat) : Bool :=
  neighbours == 3 || (alive && neighbours == 2)

def life (seed : String) :
    RuntimeM (DisplayView CanvasView) :=
  play rule seed
-- ANCHOR_END: life

/-- Gosper's glider gun, which sends out a glider every 30 generations. -/
def gun : String := "........................#...........
......................#.#...........
............##......##............##
...........#...#....##............##
##........#.....#...##..............
##........#...#.##....#.#...........
..........#.....#.......#...........
...........#...#....................
............##......................"

end LeanRunGallery.Life
