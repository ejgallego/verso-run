module
public import VersoLeanRun.Views
public import LeanRunGallery.Palette
public section

namespace LeanRunGallery.Lissajous
open VersoLeanRun Lean.Vir

structure Point where
  x : Float
  y : Float

/-- The controls and the event share the same fields. -/
structure Cycles (α : Type) where
  a : α
  b : α

/-- The curve is kept until a slider changes it. -/
structure State where
  a : Nat := 3
  b : Nat := 2
  curve : Array CanvasPoint := #[]
  tick : Nat

inductive Event where
  | tune (cycles : Cycles UInt32)
  | tick

/-- One turn takes 180 steps. -/
def time (tick : Nat) : Float := 6.283185307179586 * (tick % 180).toFloat / 180

def place (p : Point) : CanvasPoint := { x := 360 + 270 * p.x, y := 225 - 175 * p.y }

def draw (point : Nat → Nat → Float → Point) (s : State) : CanvasView := Id.run do
  let t := time s.tick
  let now := point s.a s.b t
  let p := place now
  let mut commands := #[CanvasCmd.clear ink,
    .line 90 225 630 225 1 slate, .line 360 50 360 400 1 slate,
    .strokeRect 90 50 540 350 1 slate]
  commands := commands ++ #[.polyline s.curve 3 teal true,
    .line p.x 24 p.x p.y 1.5 gold, .line 60 p.y p.x p.y 1.5 gold,
    .fillCircle p.x 24 6 gold, .fillCircle 60 p.y 6 gold,
    .fillCircle p.x p.y 12 ink, .fillCircle p.x p.y 8 gold]
  return .ofCommands 720 450 commands
    s!"point {s.a} {s.b} {decimal t} = (x := {decimal now.x}, y := {decimal now.y})"

def model (point : Nat → Nat → Float → Point) (start : Nat) : Display State Event CanvasView where
  initial := { tick := start }
  update s
    | .tick => { s with tick := s.tick + 1 }
    | .tune cycles =>
      let (a, b) := (cycles.a.toNat, cycles.b.toNat)
      let curve := (Array.range 720).map fun i =>
        place (point a b (6.283185307179586 * i.toFloat / 720))
      { s with a, b, curve }
  next _ := .step .tick
  observe s := { label := s!"Step {s.tick}", content := draw point s }

def play (point : Nat → Nat → Float → Point) (start : Nat) : RuntimeM (DisplayView CanvasView) :=
  let cycles : Cycles Display.Slider := { a := .range "a" 1 3 8, b := .range "b" 1 2 8 }
  (model point start).controls cycles .tune

-- ANCHOR: lissajous
/-- Where the point is at time `t`. -/
def point (a b : Nat) (t : Float) : Point :=
  { x := Float.cos (a.toFloat * t)
    y := Float.sin (b.toFloat * t) }

def trace (start : Nat) :
    RuntimeM (DisplayView CanvasView) :=
  play point start
-- ANCHOR_END: lissajous

end LeanRunGallery.Lissajous
