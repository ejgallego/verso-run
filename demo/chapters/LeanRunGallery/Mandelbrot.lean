module
public import VersoLeanRun.Views
public import LeanRunGallery.Palette
public section

namespace LeanRunGallery.Mandelbrot
open VersoLeanRun Lean.Vir

structure Complex where
  re : Float
  im : Float

def width : Nat := 240
def height : Nat := 180
def limit : Nat := 64

/-- Each computed point covers a square of this many pixels. -/
def side : Nat := 2

/-- The view spans 3.2 by 2.4, with row 0 at the top. -/
def pixel (column row : Nat) : Complex :=
  { re := column.toFloat / 75 - 2.2, im := 1.2 - row.toFloat / 75 }

/-- Follow a point until it escapes or reaches the limit. -/
def orbit (next : Complex → Complex → Complex) (escaped : Complex → Bool) (c : Complex) :
    Array Complex := Id.run do
  let mut z := c
  let mut points := #[z]
  for _ in [1:limit] do
    if escaped z then break
    z := next c z
    points := points.push z
  return points

/-- How many steps a point takes to escape, or none within the limit. -/
def escapeTime (next : Complex → Complex → Complex) (escaped : Complex → Bool) (c : Complex) :
    Option Nat := Id.run do
  let mut z := c
  for i in [1:limit + 1] do
    if escaped z then return some i
    z := next c z
  return none

def shade (time : Option Nat) : CanvasColor :=
  match time with
  | none => ink
  | some i =>
    let t := Float.sqrt (i.toFloat / limit.toFloat)
    let mix := fun (a b : Float) => (a + (b - a) * t).toUInt8
    .rgb (mix 24 255) (mix 40 206) (mix 72 130)

structure State where
  column : Nat
  row : Nat
  pixels : ByteArray := .empty
  drawn : Nat := 0

structure Position (α : Type) where
  column : α
  height : α

inductive Event where
  | move (position : Position UInt32)
  | refine

def model (next : Complex → Complex → Complex) (escaped : Complex → Bool) :
    Display State Event CanvasView where
  initial := { column := 0, row := 0 }
  update s
    | .move p => { s with column := p.column.toNat, row := height - p.height.toNat }
    | .refine => Id.run do
      let mut pixels := s.pixels
      for row in [s.drawn : min height (s.drawn + 30)] do
        let mut line := ByteArray.empty
        for column in [:width] do
          let c := shade (escapeTime next escaped (pixel column row))
          for _ in [:side] do
            line := line.push c.r |>.push c.g |>.push c.b |>.push 255
        for _ in [:side] do pixels := pixels ++ line
      return { s with pixels, drawn := min height (s.drawn + 30) }
  next s := if s.drawn < height then .refine .refine else .idle
  observe s := Id.run do
    let c := pixel s.column s.row
    let path := orbit next escaped c
    let place := fun (z : Complex) => ({ x := (z.re + 2.2) * 150, y := (1.2 - z.im) * 150 } : CanvasPoint)
    let start := place c
    let mut commands := #[CanvasCmd.polyline (path.map place) 1.5 rose]
    for z in path do
      let p := place z
      commands := commands.push (.fillCircle p.x p.y 3 rose)
    commands := commands ++ #[.fillCircle start.x start.y 7 ink, .fillCircle start.x start.y 5 .white]
    let result := match escapeTime next escaped c with
      | some i => s!"leaves the disc after {i} steps"
      | none => s!"is still inside after {limit} steps"
    let blank := height * width * side * side * 4 - s.pixels.size
    let pixels := s.pixels ++ ⟨Array.replicate blank 0⟩
    return { label := s!"c = {decimal c.re} {if c.im < 0 then "-" else "+"} {decimal c.im.abs}i"
             content := { width := (width * side).toUInt32, height := (height * side).toUInt32, pixels := some pixels, commands
                          caption := s!"The orbit of c {result}" } }

def play (next : Complex → Complex → Complex) (escaped : Complex → Bool) (column : Nat) :
    RuntimeM (DisplayView CanvasView) :=
  let position : Position Display.Slider :=
    { column := { label := "Move c left or right", max := 239, value := (min column 239).toUInt32 }
      height := { label := "Move c down or up", max := 180, value := 146 } }
  (model next escaped).controls position .move

-- ANCHOR: mandelbrot
/-- The next point of the orbit is `z² + c`. -/
def next (c z : Complex) : Complex :=
  { re := z.re * z.re - z.im * z.im + c.re
    im := 2 * z.re * z.im + c.im }

/-- Outside radius 2, an orbit never returns. -/
def escaped (z : Complex) : Bool :=
  z.re * z.re + z.im * z.im > 4

def explore (column : Nat) :
    RuntimeM (DisplayView CanvasView) :=
  play next escaped column
-- ANCHOR_END: mandelbrot

end LeanRunGallery.Mandelbrot
