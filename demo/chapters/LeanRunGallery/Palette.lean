module
public import VersoLeanRun.Canvas
public section

/-! Colours and text shared by the examples. -/
namespace LeanRunGallery
open VersoLeanRun

def ink := CanvasColor.rgb 12 16 28
def slate := CanvasColor.rgb 37 52 73
def shade := CanvasColor.rgb 25 35 52
def teal := CanvasColor.rgb 118 227 202
def gold := CanvasColor.rgb 255 191 105
def rose := CanvasColor.rgb 239 120 130

def rect (x y width height : Nat) (color : CanvasColor) : CanvasCmd :=
  .fillRect x.toFloat y.toFloat width.toFloat height.toFloat color

/-- A short decimal for captions and labels. -/
def decimal (x : Float) (digits : Nat := 2) : String :=
  let scale := 10 ^ digits
  let n := (x.abs * scale.toFloat).round.toUInt64.toNat
  let fraction := toString (n % scale)
  let zeros := "".pushn '0' (digits - fraction.length)
  s!"{if x < 0 && n > 0 then "-" else ""}{n / scale}.{zeros}{fraction}"

end LeanRunGallery
