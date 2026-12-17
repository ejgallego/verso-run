module
public import VersoLeanRun.Views
public section
open VersoLeanRun

namespace Controls

/-- Check literal bounds when the author declares the control. -/
def slider (label : String) (lo value hi : UInt32)
    (_valid : label ≠ "" ∧ lo < hi ∧ lo ≤ value ∧ value ≤ hi := by decide) : Display.Slider :=
  { label, min := lo, max := hi, value }

def clamp (s : Display.Slider) (n : UInt32) : UInt32 := min s.max (max s.min n)

end Controls
