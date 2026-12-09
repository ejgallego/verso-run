/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/
module
public import LeanRunInfoview.Setup
public import Illuminate
public import LeanRunSequence.Examples
public import LeanRunSequence.Life
public meta import LeanRunInfoview.Setup

set_option compiler.postponeCompile false
open Verso Genre Manual VersoLeanRun Illuminate

show_panel_widgets [local VersoLeanRun.Cast.widget with LeanRunInfoview.widgetProps]

#doc (Manual) "Rich Lean views in the infoview" =>

Html, Illuminate SVG, SequenceView, and AutomatonView examples run through the
shared built-in presenter inside the Cast infoview.

```leanRun (entry := htmlCard) (input := "Ada")
public def htmlCard (name : String) : Lean.Html :=
  html%{<div style="padding:.6rem;font-family:system-ui,sans-serif">
    <h2 style="margin:0 0 .25rem">Hello, {name}!</h2>
    <p style="margin:0">Rendered in a sandboxed infoview frame.</p>
  </div>}
```

```leanRun (entry := chainDiagram) (input := "4")
public def chainDiagram (count : Nat) : Lean.Html :=
  let message := "Choose a whole number of nodes from 1 to 8."
  if count < 1 || count > 8 then
    html%{<p role="alert">{message}</p>}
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
    } "cast_"
    html%{<section style="padding:.75rem;background:#f5f8fc">
      <p style="margin:0 0 .4rem;color:#536273">{s!"{count} nodes, {count - 1} links"}</p>
      {Lean.Html.raw svg}
    </section>}
```

```leanRunAnchor stackView (project := ".") (module := LeanRunSequence.Examples) (entry := LeanRunSequence.Examples.stackView) (input := "2 3 + 4 *")
public def stackView (program : String) : VersoLeanRun.SequenceView :=
  (evaluate program).view renderSnapshot
```

```leanRunAnchor lifeView (project := ".") (module := LeanRunSequence.Life) (entry := LeanRunSequence.Life.lifeView) (input := ".#.\n..#\n###") +multiline
public def lifeView (seed : String) : VersoLeanRun.AutomatonView :=
  match parse seed with
  | .error message => AutomatonView.error message
  | .ok board =>
    let machine : Automaton State := {
      initial := { board }, step := State.step }
    machine.view renderState (fun n => s!"Generation {n}")
```
