/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/
module
public import VersoLeanRun.Cast.Setup
public import LeanRunSequence.Examples
public import LeanRunSequence.Life
public import LeanRunRendered.Examples
public import Illuminate
public meta import VersoLeanRun.Cast.Setup

set_option compiler.postponeCompile false
open Verso Genre Manual VersoLeanRun

show_panel_widgets [local VersoLeanRun.Cast.widget with VersoLeanRun.Cast.widgetProps]

#doc (Manual) "Rich built-in views in the infoview" =>

Html, Illuminate SVG, finite sequences, live automata, and 2D canvases run through
the unified worker and thin native browser presenters.

```leanRun (entry := htmlCard) (input := "Ada")
public def htmlCard (name : String) : Verso.Output.Html :=
  html%{<section class="rich-card">
    <h2>Hello, {name}!</h2>
  </section>}
```

```leanRun (entry := chainDiagram) (input := "3")
open Illuminate

public def chainDiagram (count : Nat) : Verso.Output.Html :=
  if count < 1 || count > 8 then
    html%{<p role="alert">Choose 1 to 8 nodes.</p>}
  else
    let ink := Color.rgb 40 85 117
    let stroke : Stroke := { color := ink, width := 2 }
    let circle := PathData.circle 20
    let commands : Array (DrawCmd Empty) :=
      (List.range count).foldl (init := #[]) fun commands n =>
        let x := n.toFloat * 60
        let commands := commands
          |>.push (.pushTransform (Matrix.translate x 0))
          |>.push (.fillPath circle (.solid { color := Color.rgb 237 245 255 }) none)
          |>.push (.strokePath circle stroke)
          |>.push (.drawTextRun (toString (n + 1)) { fontSize := 16, color := ink } ⟨0, 0⟩)
          |>.push .popTransform
        if n + 1 < count then
          commands.push (.strokePath (PathData.line ⟨x + 21, 0⟩ ⟨x + 39, 0⟩) stroke)
        else commands
    let svg := Svg.render commands {
      minX := -29, minY := -29
      width := (count - 1).toFloat * 60 + 58
      height := 58
    } "cast_chain_"
    html%{<div>{Lean.Html.raw svg}</div>}
```

```leanRunAnchor stackView (project := ".") (module := LeanRunSequence.Examples) (entry := LeanRunSequence.Examples.stackView) (input := "6 7 * 2 +")
public def stackView (program : String) : VersoLeanRun.SequenceView :=
  (evaluate program).view renderSnapshot
```

```leanRunAnchor lifeView (project := ".") (module := LeanRunSequence.Life) (entry := LeanRunSequence.Life.lifeView) (input := "...\n###\n...") +multiline
public def lifeView (seed : String) : VersoLeanRun.AutomatonView :=
  match parse seed with
  | .error message => AutomatonView.error message
  | .ok board =>
    let machine : Automaton State := {
      initial := { board }, step := State.step }
    machine.view renderState (fun n => s!"Generation {n}")
```

```leanRunAnchor gradientCanvas (project := ".") (module := LeanRunRendered.Examples) (entry := LeanRunRendered.Examples.gradientCanvas) (input := "64")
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
```

```leanRunAnchor torusScene (project := ".") (module := LeanRunRendered.Examples) (entry := LeanRunRendered.Examples.torusScene) (input := "16")
public def torusScene (segments : Nat) : Scene3DView :=
  let n := min (max segments 8) 48
  let tau := 6.283185307179586
  let mesh := Mesh3D.ofSurface n n (uClosed := true) (vClosed := true)
    (fun u v =>
      let a := u * tau; let b := v * tau
      let r := 1.15 + 0.42 * Float.cos b
      ⟨r * Float.cos a, 0.42 * Float.sin b, r * Float.sin a⟩)
    (colorFn := some fun u v =>
      let r := UInt8.ofNat (Float.toUInt32 (127.5 + 110.0 * Float.cos (u * tau))).toNat
      let g := UInt8.ofNat (Float.toUInt32 (127.5 + 110.0 * Float.sin (v * tau))).toNat
      let b := UInt8.ofNat (Float.toUInt32 (155.0 + 85.0 * Float.sin ((u + v) * tau))).toNat
      CanvasColor.rgb r g b)
  { width := 360, height := 240
    camera := { position := ⟨0.0, 2.2, 3.8⟩, target := ⟨0.0, 0.0, 0.0⟩ }
    meshes := #[mesh]
    showAxes := true
    caption := s!"{n}x{n} parametric torus" }
```
