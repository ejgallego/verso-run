module
public import VersoLeanRun.Views
public section

namespace LeanRunGate.Mandelbrot
open VersoLeanRun

def width : Nat := 256
def height : Nat := 192

/-- An orbit still inside the escape radius at the current depth. -/
structure Orbit where
  index : Nat
  cx : Float
  cy : Float
  x : Float := 0
  y : Float := 0

/-- Every unfinished orbit has reached the same depth. Zero in the escape
table means the orbit has not escaped, including known interior points. -/
structure Field where
  depth : Nat := 0
  active : Array Orbit
  escaped : ByteArray
  iterations : Nat := 0

-- Points inside the main cardioid or the period-two bulb need no orbit.
-- Leave points near either boundary to the ordinary escape test.
private def interior (x y : Float) : Bool :=
  let q := (x - 0.25) * (x - 0.25) + y * y
  q * (q + x - 0.25) < 0.25 * y * y - 1e-12 ||
    (x + 1) * (x + 1) + y * y < 0.0625 - 1e-12

def sample (real imag : Nat → Float) : Field := Id.run do
  let mut active := #[]
  for row in [:height] do
    let cy := imag row
    for col in [:width] do
      let cx := real col
      unless interior cx cy do
        active := active.push { index := row * width + col, cx, cy : Orbit }
  return { active, escaped := ⟨Array.replicate (width * height) 0⟩ }

def initial : Field :=
  sample (fun col => -2.2 + 3.2 * (col.toFloat / width.toFloat))
    (fun row => -1.2 + 2.4 * (row.toFloat / height.toFloat))

/-- Continue each remaining orbit for at most 16 iterations. Record the
first escape even if it happens on the last iteration of this batch. -/
def Field.extend (field : Field) (target : Nat) : Field := Id.run do
  let limit := min 128 (min target (field.depth + 16))
  if limit <= field.depth then return field
  let mut active := Array.emptyWithCapacity field.active.size
  let mut escaped := field.escaped
  let mut iterations := field.iterations
  for orbit in field.active do
    let mut x := orbit.x
    let mut y := orbit.y
    let mut i := field.depth
    let mut outside := false
    while i < limit do
      let nx := x * x - y * y + orbit.cx
      y := 2.0 * x * y + orbit.cy
      x := nx
      i := i + 1
      if x * x + y * y > 4.0 then
        outside := true
        break
    iterations := iterations + (i - field.depth)
    if outside then
      escaped := escaped.set! orbit.index i.toUInt8
    else
      active := active.push { orbit with x, y }
  return { depth := limit, active, escaped, iterations }

-- The same palette as the static Infoview example, evaluated once per
-- escape count. A lower limit changes the colors of already escaped pixels.
def palette (limit i : Nat) : CanvasColor :=
  if i == 0 || i >= limit then CanvasColor.rgb 12 16 28
  else
    let t := i.toFloat / limit.toFloat
    let channel := fun offset =>
      (127.5 + 127.5 * Float.cos (6.28318 * (t * 2.5 + offset))).toUInt32.toUInt8
    CanvasColor.rgb (channel 0) (channel 0.18) (channel 0.42)

def Field.render (field : Field) (limit : Nat) : CanvasView := Id.run do
  let colors := (Array.range (limit + 1)).map (palette limit)
  let mut pixels := ByteArray.emptyWithCapacity (field.escaped.size * 4)
  for count in field.escaped do
    let c := colors[min count.toNat limit]!
    pixels := pixels.push c.r |>.push c.g |>.push c.b |>.push 255
  return CanvasView.ofPixels width.toUInt32 height.toUInt32 pixels
    (caption := s!"Mandelbrot set · {field.iterations} orbit updates")

inductive Event where
  | choose (target : Nat)
  | refine

def model : Display (Nat × Field) Event CanvasView where
  initial := (8, initial)
  update state event :=
    let target := match event with
      | .choose n => min 128 (max 8 n)
      | .refine => state.1
    (target, state.2.extend target)
  next state := if state.2.depth < state.1 then .refine .refine else .idle
  observe state :=
    let field := state.2
    let limit := min state.1 field.depth
    { label := s!"Showing {limit} · cached through {field.depth}"
      content := field.render limit }

end LeanRunGate.Mandelbrot
