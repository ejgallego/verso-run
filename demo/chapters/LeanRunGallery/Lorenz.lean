module
public import VersoLeanRun.Views
public import LeanRunGallery.Palette
public section

namespace LeanRunGallery.Lorenz
open VersoLeanRun

-- ANCHOR: path
/-- One fourth-order Runge–Kutta step of length `dt`. -/
def advance (flow : Vec3 → Vec3) (dt : Float) (p : Vec3) : Vec3 :=
  let move := fun (t : Float) (v : Vec3) => p.add (v.scale t)
  let a := flow p
  let b := flow (move (dt / 2) a)
  let c := flow (move (dt / 2) b)
  let d := flow (move dt c)
  move (dt / 6) ((a.add d).add ((b.add c).scale 2))

def path (flow : Vec3 → Vec3) (steps : Nat) (start : Vec3) : Array Vec3 := Id.run do
  let mut p := start
  let mut points := #[p]
  for _ in [:steps] do
    p := advance flow 0.008 p
    points := points.push p
  return points
-- ANCHOR_END: path

/-- Turn the attractor upright and centre it on the origin. -/
def place (p : Vec3) : Vec3 := ⟨p.x / 13, (p.z - 25) / 13, p.y / 13⟩

private def coordinates (p : Vec3) : String :=
  s!"({decimal p.x 1}, {decimal p.y 1}, {decimal p.z 1})"

/-- Draw two paths and mark where each one ends. -/
def compare (flow : Vec3 → Vec3) (steps : Nat) (first second : Vec3) : Scene3DView :=
  let steps := min 12000 (max 100 steps)
  let first := path flow steps first
  let second := path flow steps second
  let (p, q) := (first.back!, second.back!)
  { width := 720, height := 440
    background := ink
    camera := { position := ⟨0.9, 0.5, 5.1⟩ }
    lines := #[.ofPoints (first.map place) teal, .ofPoints (second.map place) gold]
    points := #[.ofPoints #[place p] teal (pointSize := 14),
                .ofPoints #[place q] gold (pointSize := 14)]
    caption := s!"After {steps} steps, teal is at {coordinates p} and gold at {coordinates q}: {decimal (p.sub q).length 5} apart" }

-- ANCHOR: lorenz
/-- How fast each coordinate changes at `p`. -/
def flow (p : Vec3) : Vec3 :=
  { x := 10 * (p.y - p.x)
    y := p.x * (28 - p.z) - p.y
    z := p.x * p.y - 8 / 3 * p.z }

/-- Follow the flow from two nearby points. -/
def butterfly (steps : Nat) : Scene3DView :=
  compare flow steps ⟨1, 1, 20⟩ ⟨1.00001, 1, 20⟩
-- ANCHOR_END: lorenz

end LeanRunGallery.Lorenz
