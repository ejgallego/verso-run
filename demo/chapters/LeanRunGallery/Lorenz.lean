module
public import VersoLeanRun.Views
public section

namespace LeanRunGallery.Lorenz
open VersoLeanRun

-- ANCHOR: lorenz
/-- Lorenz's equations with the usual constants 10, 28 and 8/3. -/
def flow (p : Vec3) : Vec3 :=
  ⟨10 * (p.y - p.x), p.x * (28 - p.z) - p.y, p.x * p.y - 8 / 3 * p.z⟩

/-- One fourth-order Runge–Kutta step. -/
def advance (dt : Float) (p : Vec3) : Vec3 :=
  let move := fun (t : Float) (v : Vec3) => p.add (v.scale t)
  let a := flow p
  let b := flow (move (dt / 2) a)
  let c := flow (move (dt / 2) b)
  let d := flow (move dt c)
  move (dt / 6) ((a.add d).add ((b.add c).scale 2))

def path (steps : Nat) (start : Vec3) : Array Vec3 := Id.run do
  let mut p := start
  let mut points := #[p]
  for _ in [:steps] do
    p := advance 0.008 p
    points := points.push p
  return points

/-- Two starting points a hundred-thousandth apart. -/
def paths (steps : Nat) : Array Vec3 × Array Vec3 :=
  (path steps ⟨1, 1, 20⟩, path steps ⟨1.00001, 1, 20⟩)
-- ANCHOR_END: lorenz

/-- Turn the attractor upright and centre it on the origin. -/
def place (p : Vec3) : Vec3 := ⟨p.x / 13, (p.z - 25) / 13, p.y / 13⟩

private def teal := CanvasColor.rgb 118 227 202
private def gold := CanvasColor.rgb 255 191 105

-- ANCHOR: butterfly
def butterfly (steps : Nat) : Scene3DView :=
  let steps := min 12000 (max 100 steps)
  let (first, second) := paths steps
  let gap := (first.back!.sub second.back!).length
  { width := 720, height := 440
    background := .rgb 12 16 28
    camera := { position := ⟨0.9, 0.5, 5.1⟩ }
    lines := #[.ofPoints (first.map place) teal,
               .ofPoints (second.map place) gold]
    points := #[.ofPoints #[place first.back!] teal (pointSize := 12),
                .ofPoints #[place second.back!] gold (pointSize := 12)]
    caption := s!"After {steps} steps the two paths are {gap} apart" }
-- ANCHOR_END: butterfly

end LeanRunGallery.Lorenz
