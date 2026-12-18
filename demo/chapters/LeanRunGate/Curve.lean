module
public import VersoLeanRun.Views
public section

open VersoLeanRun

namespace LeanRunGate.Curve

/-- The controls and the callback argument share exactly the same fields. -/
structure Frequencies (α : Type) where
  horizontal : α
  vertical : α
  deriving BEq

def controls : Frequencies Display.Slider :=
  { horizontal := .range "Horizontal cycles" 1 3 8
    vertical := .range "Vertical cycles" 1 2 8 }

private def bounded (f : Frequencies UInt32) : Frequencies UInt32 :=
  { horizontal := Display.Slider.clamp controls.horizontal f.horizontal
    vertical := Display.Slider.clamp controls.vertical f.vertical }

private def point (f : Frequencies UInt32) (angle : Float) : CanvasPoint :=
  { x := 360 + 295 * Float.cos (f.horizontal.toNat.toFloat * angle)
    y := 270 - 215 * Float.sin (f.vertical.toNat.toFloat * angle) }

private def angle (i steps : Nat) : Float := 6.283185307179586 * i.toFloat / steps.toFloat

/-- The path changes only when the frequencies change. -/
structure State where
  frequencies : Frequencies UInt32
  path : Array CanvasPoint
  tick : Nat

private def configure (target : Frequencies UInt32) (tick : Nat) : State :=
  let frequencies := bounded target
  -- Each frame sends the entire path. Draw one period, even when the
  -- marker traverses it several times. With 96 segments per fastest cycle
  -- the chord error stays below 0.2 canvas pixels. When the 480-point cap
  -- reduces that density, the error stays below 0.5 for these slider ranges.
  let h := frequencies.horizontal.toNat
  let v := frequencies.vertical.toNat
  let periods := Nat.gcd h v
  let samples := min 480 (96 * (max h v / periods))
  let path := (Array.range samples).map fun i => point frequencies (angle i (samples * periods))
  { frequencies, path, tick }

private def observe (s : State) : Frame CanvasView := Id.run do
  let p := point s.frequencies (angle (s.tick % 180) 180)
  let cyan := CanvasColor.rgb 118 227 202
  let gold := CanvasColor.rgb 255 191 105
  let grid := CanvasColor.rgb 37 52 73
  let mut commands := #[CanvasCmd.clear (CanvasColor.rgb 12 16 28)]
  for i in [:9] do
    let x := 65 + i.toFloat * 73.75
    let y := 55 + i.toFloat * 53.75
    commands := commands.push (.line x 55 x 485 1 grid)
    commands := commands.push (.line 65 y 655 y 1 grid)
  commands := commands ++ #[
    .polyline s.path 3 cyan true,
    .line p.x 26 p.x p.y 1.5 gold, .line 32 p.y p.x p.y 1.5 gold,
    .fillCircle p.x 26 6 gold, .fillCircle 32 p.y 6 gold,
    .fillCircle p.x p.y 12 (.rgb 12 16 28), .fillCircle p.x p.y 8 gold]
  let ratio := s!"{s.frequencies.horizontal} ∶ {s.frequencies.vertical}"
  return { label := s!"Step {s.tick}"
           content := CanvasView.ofCommands 720 540 commands s!"Frequency ratio {ratio}" }

inductive Event where
  | tune (frequencies : Frequencies UInt32)
  | tick

def model (step : Nat) (start : Frequencies UInt32 :=
    ⟨controls.horizontal.value, controls.vertical.value⟩) : Display State Event CanvasView where
  initial := configure start step
  update s
    | .tune next => if next == s.frequencies then s else configure next s.tick
    | .tick => { s with tick := s.tick + 1 }
  next _ := .step .tick
  observe := observe

end LeanRunGate.Curve
