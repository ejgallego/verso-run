module
public import Controls
public import LeanRunGate.Mandelbrot
public meta import Vir.Attributes
public section

open VersoLeanRun LeanRunGate.Mandelbrot

namespace Viewport

structure Sliders where
  zoom : Display.Slider
  limit : Display.Slider

def controls : Sliders :=
  { zoom := Controls.slider "Zoom" 0 0 8
    limit := Controls.slider "Iterations" 8 16 128 }

/-- Center in 1/256 of a pixel of the original image, and a power-of-two
magnification. The original 256 × 192 image has center (32768, 24576). -/
structure Window where
  x : UInt32 := 32768
  y : UInt32 := 24576
  zoom : UInt32 := controls.zoom.value
  deriving BEq

/-- A complete desired image. The host can replace any waiting target. -/
structure Target where
  window : Window := {}
  limit : UInt32 := controls.limit.value

def Target.bounded (t : Target) : Target :=
  { window := { x := min 65536 t.window.x, y := min 49152 t.window.y,
                zoom := Controls.clamp controls.zoom t.window.zoom }
    limit := Controls.clamp controls.limit t.limit }

private def field (w : Window) : Field :=
  let scale := (2 ^ w.zoom.toNat : Nat).toFloat
  let axis := fun (center : UInt32) (size i : Nat) =>
    (center.toNat.toFloat / 256 + (i.toFloat - size.toFloat / 2) / scale) / size.toFloat
  sample (fun x => -2.2 + 3.2 * axis w.x width x)
    (fun y => -1.2 + 2.4 * axis w.y height y)

inductive Event where
  | target (value : Target)
  | refine

private def beginFrame (t : Target) : Target × Field :=
  (t, (field t.window).extend t.limit.toNat)

def model (start : Target) : Display (Target × Field) Event CanvasView where
  initial := beginFrame start.bounded
  update state event :=
    let t := match event with
      | .target value => value.bounded
      | .refine => state.1
    if t.window != state.1.window then beginFrame t
    else (t, state.2.extend t.limit.toNat)
  next := fun (t, f) => if f.depth < t.limit.toNat then .refine .refine else .idle
  observe := fun (t, f) =>
    let limit := min t.limit.toNat f.depth
    { label := s!"Showing {limit} · cached through {f.depth}", content := f.render limit }

@[vir_export]
def start (target : Target) : Lean.Vir.RuntimeM (Display.Session Target CanvasView) :=
  (model target).start Event.target

end Viewport
