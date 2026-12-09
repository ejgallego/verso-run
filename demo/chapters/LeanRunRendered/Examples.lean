module
public import VersoLeanRun.Views
public section
namespace LeanRunRendered.Examples
open VersoLeanRun Lean

-- ANCHOR: badge
public def badge (enabled : Bool) : Html :=
  html%{<p><strong>{if enabled then "Enabled" else "Disabled"}</strong></p>}
-- ANCHOR_END: badge

-- ANCHOR: wordSteps
public def wordSteps (seed : UInt64) : SequenceView :=
  let machine : Automaton UInt64 := { initial := seed, step := (· + 1) }
  (machine.trace 1 (fun i => if i == 0 then "Start" else "Increment")).view
    fun word => html%{<p>Exact word: {toString word}</p>}
-- ANCHOR_END: wordSteps

-- ANCHOR: wordCycle
public def wordCycle (seed : UInt64) : AutomatonView :=
  let machine : Automaton UInt64 := { initial := seed, step := (· + 1) }
  (machine.trace 1 (fun i => if i == 0 then "Start" else "Increment")).cycleView
    fun word => html%{<p>Exact word: {toString word}</p>}
-- ANCHOR_END: wordCycle

-- ANCHOR: gradientCanvas
public def gradientCanvas (size : Nat) : CanvasView :=
  let side := UInt32.ofNat (min (max size 32) 256)
  let half := side.toFloat / 2.0
  CanvasView.fromPixelFn side side (fun x y =>
    CanvasColor.rgb
      (UInt8.ofNat (x.toNat * 255 / side.toNat))
      (UInt8.ofNat (y.toNat * 255 / side.toNat))
      180)
    (commands := #[
      .strokeRect 2 2 (side.toFloat - 4) (side.toFloat - 4) 2 CanvasColor.white,
      .fillCircle half half (side.toFloat / 8.0) (CanvasColor.rgb 245 180 40)])
    (caption := s!"{side}x{side} RGB gradient with vector overlay")
-- ANCHOR_END: gradientCanvas

end LeanRunRendered.Examples
