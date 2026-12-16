/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/
module

/-!
# 2D Canvas

A {lit}`CanvasView` renders a 2D bitmap,
vector drawing commands, or both directly onto an HTML5 {lit}`<canvas>` element.
The browser uses the transferred pixel buffer directly in {lit}`ImageData`
and draws vector commands on top using the 2D canvas context. A
[live display](VersoLeanRun/DisplaySession/) sends a complete frame on
every update. The Lean model can reuse its bitmap across updates.
-/
public section

namespace VersoLeanRun

/-- An sRGBA colour with 8-bit channels (`0`–`255`). -/
structure CanvasColor where
  r : UInt8
  g : UInt8
  b : UInt8
  a : UInt8 := 255
  deriving BEq, Repr, Inhabited

namespace CanvasColor

/-- Construct an opaque RGB colour (`a = 255`). -/
@[inline] def rgb (r g b : UInt8) : CanvasColor := { r, g, b, a := 255 }

/-- Construct an RGBA colour. -/
@[inline] def rgba (r g b a : UInt8) : CanvasColor := { r, g, b, a }

def black : CanvasColor := rgb 0 0 0
def white : CanvasColor := rgb 255 255 255
def transparent : CanvasColor := rgba 0 0 0 0

end CanvasColor

/-- A 2D point in canvas pixel coordinates (origin at top-left). -/
structure CanvasPoint where
  x : Float
  y : Float
  deriving BEq, Repr, Inhabited

/-- A stateless 2D drawing command executed after any pixel buffer is blitted. -/
inductive CanvasCmd where
  /-- Fill the entire canvas with `color`. -/
  | clear (color : CanvasColor)
  /-- Fill an axis-aligned rectangle. -/
  | fillRect (x y width height : Float) (color : CanvasColor)
  /-- Stroke an axis-aligned rectangle outline. -/
  | strokeRect (x y width height lineWidth : Float) (color : CanvasColor)
  /-- Fill a circle centred at `(cx, cy)`. -/
  | fillCircle (cx cy radius : Float) (color : CanvasColor)
  /-- Stroke a circle outline centred at `(cx, cy)`. -/
  | strokeCircle (cx cy radius lineWidth : Float) (color : CanvasColor)
  /-- Stroke a line segment from `(x1, y1)` to `(x2, y2)`. -/
  | line (x1 y1 x2 y2 lineWidth : Float) (color : CanvasColor)
  /-- Stroke a connected sequence of points, optionally closing the path. -/
  | polyline (points : Array CanvasPoint) (lineWidth : Float) (color : CanvasColor) (closed : Bool := false)
  /-- Fill a closed polygon defined by `points`. -/
  | fillPolygon (points : Array CanvasPoint) (color : CanvasColor)
  /-- Draw filled text at `(x, y)` using a CSS font specification. -/
  | text (x y : Float) (content : String) (font : String := "14px sans-serif") (color : CanvasColor := CanvasColor.black)
  deriving BEq, Repr, Inhabited

/-- Built-in 2D canvas result combining an optional packed RGBA pixel buffer
(`4 * width * height` bytes, row-major) with optional 2D vector overlay commands
and an accessible caption. -/
structure CanvasView where
  /-- Canvas width in pixels (`1`–`2048`). -/
  width : UInt32
  /-- Canvas height in pixels (`1`–`2048`). -/
  height : UInt32
  /-- Optional row-major packed RGBA pixel buffer of exact length `4 * width * height`. -/
  pixels : Option ByteArray := none
  /-- Optional 2D vector commands drawn over `pixels` in order. -/
  commands : Array CanvasCmd := #[]
  /-- Optional accessible description displayed beneath the canvas. -/
  caption : String := ""
  deriving BEq, Inhabited

namespace CanvasView

/-- Maximum width or height accepted by the browser canvas presenter. -/
def maxDimension : UInt32 := 2048

/-- Maximum number of 2D drawing commands accepted in one `CanvasView`. -/
def maxCommands : Nat := 16384

/-- Maximum total path points across all `polyline` and `fillPolygon` commands. -/
def maxPoints : Nat := 65536

/-- Maximum UTF-16/UTF-8 length of a caption, text label, or font string. -/
def maxTextLength : Nat := 4096

/-- Construct a pixel-buffer canvas with optional overlay commands and caption. -/
def ofPixels (width height : UInt32) (pixels : ByteArray)
    (commands : Array CanvasCmd := #[]) (caption : String := "") : CanvasView :=
  { width, height, pixels := some pixels, commands, caption }

/-- Construct a vector-command canvas without a pixel buffer. -/
def ofCommands (width height : UInt32) (commands : Array CanvasCmd)
    (caption : String := "") : CanvasView :=
  { width, height, pixels := none, commands, caption }

/-- Build a pixel-buffer canvas by evaluating `pixel x y` for every pixel in row-major order. -/
def fromPixelFn (width height : UInt32) (pixel : UInt32 → UInt32 → CanvasColor)
    (commands : Array CanvasCmd := #[]) (caption : String := "") : CanvasView := Id.run do
  let w := width.toNat
  let h := height.toNat
  let mut buf := ByteArray.emptyWithCapacity (w * h * 4)
  for y in [:h] do
    let yf := UInt32.ofNat y
    for x in [:w] do
      let c := pixel (UInt32.ofNat x) yf
      buf := buf.push c.r |>.push c.g |>.push c.b |>.push c.a
  return { width, height, pixels := some buf, commands, caption }

private def isFinite (x : Float) : Bool :=
  !x.isNaN && !x.isInf

/-- Validate dimensions, pixel buffer size, command budgets, and finite geometry.
The browser worker and presenter enforce the same contract. -/
def validate (view : CanvasView) : Except String CanvasView := do
  if view.width == 0 || view.height == 0 then
    throw "Canvas dimensions must be positive"
  if view.width > maxDimension || view.height > maxDimension then
    throw s!"Canvas dimensions {view.width}x{view.height} exceed {maxDimension}x{maxDimension}"
  if view.caption.length > maxTextLength then
    throw s!"Canvas caption exceeds {maxTextLength} characters"
  if let some bytes := view.pixels then
    let expected := view.width.toNat * view.height.toNat * 4
    if bytes.size != expected then
      throw s!"Canvas pixel buffer has {bytes.size} bytes; expected {expected} for {view.width}x{view.height} RGBA"
  if view.commands.size > maxCommands then
    throw s!"Canvas has {view.commands.size} commands; limit is {maxCommands}"
  let mut totalPoints := 0
  for cmd in view.commands do
    match cmd with
    | .clear _ => pure ()
    | .fillRect x y w h _ =>
      unless isFinite x && isFinite y && isFinite w && isFinite h do
        throw "Canvas fillRect requires finite coordinates"
    | .strokeRect x y w h lw _ =>
      unless isFinite x && isFinite y && isFinite w && isFinite h && isFinite lw && lw > 0 do
        throw "Canvas strokeRect requires finite coordinates and positive lineWidth"
    | .fillCircle cx cy r _ =>
      unless isFinite cx && isFinite cy && isFinite r && r >= 0 do
        throw "Canvas fillCircle requires finite coordinates and non-negative radius"
    | .strokeCircle cx cy r lw _ =>
      unless isFinite cx && isFinite cy && isFinite r && r >= 0 && isFinite lw && lw > 0 do
        throw "Canvas strokeCircle requires finite coordinates, non-negative radius, and positive lineWidth"
    | .line x1 y1 x2 y2 lw _ =>
      unless isFinite x1 && isFinite y1 && isFinite x2 && isFinite y2 && isFinite lw && lw > 0 do
        throw "Canvas line requires finite coordinates and positive lineWidth"
    | .polyline points lw _ _ =>
      unless isFinite lw && lw > 0 do
        throw "Canvas polyline requires positive finite lineWidth"
      totalPoints := totalPoints + points.size
      if totalPoints > maxPoints then
        throw s!"Canvas exceeds {maxPoints} total path points"
      for pt in points do
        unless isFinite pt.x && isFinite pt.y do
          throw "Canvas polyline requires finite point coordinates"
    | .fillPolygon points _ =>
      totalPoints := totalPoints + points.size
      if totalPoints > maxPoints then
        throw s!"Canvas exceeds {maxPoints} total path points"
      for pt in points do
        unless isFinite pt.x && isFinite pt.y do
          throw "Canvas fillPolygon requires finite point coordinates"
    | .text x y content font _ =>
      unless isFinite x && isFinite y do
        throw "Canvas text requires finite coordinates"
      if content.length > maxTextLength || font.length > maxTextLength then
        throw s!"Canvas text exceeds {maxTextLength} characters"
  return view

end CanvasView
end VersoLeanRun

/-!
## Pixel buffers and vector overlays

Use {name (full := VersoLeanRun.CanvasView.fromPixelFn)}`CanvasView.fromPixelFn`
to generate a packed RGBA image from a pixel function, or
{name (full := VersoLeanRun.CanvasView.ofCommands)}`CanvasView.ofCommands`
for vector shapes and labels:

```lean
open VersoLeanRun

public def gradient (size : Nat) : CanvasView :=
  let side := UInt32.ofNat (min (max size 32) 256)
  CanvasView.fromPixelFn side side (fun x y =>
    CanvasColor.rgb
      (UInt8.ofNat (x.toNat * 255 / side.toNat))
      (UInt8.ofNat (y.toNat * 255 / side.toNat))
      180)
    (commands := #[.strokeRect 4 4 (side.toFloat - 8) (side.toFloat - 8) 2 CanvasColor.white])
    (caption := s!"{side}x{side} RGB gradient")
```

Returning {name (full := VersoLeanRun.CanvasView)}`CanvasView` from a
{lit}`leanRun` entry renders directly to a {lit}`<canvas>` element across
Manual, Blog, Slides, and the Cast infoview preview without a custom presenter.
-/
