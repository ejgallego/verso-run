/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/
module
public import LeanRunInfoview.Setup
public import LeanRunInfoview.Helper
public import LeanRunSequence.Examples
public import LeanRunSequence.Life
public import LeanRunRendered.Examples
public import Illuminate
public meta import LeanRunInfoview.Setup

set_option compiler.postponeCompile false
open Verso Genre Manual VersoLeanRun

show_panel_widgets [local VersoLeanRun.Cast.widget with LeanRunInfoview.widgetProps]

#doc (Manual) "Interactive Lean in the infoview" =>

This document exercises compiled Lean functions inside the VS Code infoview
through VIR and Verso Cast. Move the cursor across sections to watch the preview
follow your edits; change any function, wait for Lean to recheck, and choose
*Run* again. Open the *Debug* drawer in the preview header to inspect render and
worker timing.

# Scalar calls and exact arithmetic

Inline and display math render locally via KaTeX: for $`z \in \mathbb{C}`$,
$`z_{n+1} = z_n^2 + c`$, and the Lorenz flow on $`\mathbb{R}^3`$ obeys

$$`\dot{x} = \sigma (y - x), \qquad \dot{y} = x(\rho - z) - y, \qquad \dot{z} = xy - \beta z.`

Edit `greet` below and choose *Run* to see live worker execution:

```leanRun (entry := greet) (input := "Ada")
public def greet (name : String) : String := "Hello, " ++ name ++ "!"
```

Imported functions keep source anchors and exact arbitrary-precision `Nat`
values (try `9007199254740993`):

```leanRunAnchor double (project := ".") (module := LeanRunInfoview.Helper) (entry := LeanRunInfoview.double) (input := "9007199254740993")
public def LeanRunInfoview.double (n : Nat) : Nat := n + n
```

# Parametric SVG with Illuminate

Functions returning `Html` run in the worker and render inside a sandboxed
iframe, including parametric SVG built with Illuminate drawing commands:

```leanRun (entry := chainDiagram) (input := "5") (height := 120)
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
    } "demo_chain_"
    html%{<div>{Lean.Html.raw svg}</div>}
```

# Recorded sequences and live automata

A `SequenceView` records every step once in the worker and lets readers step
through frames with keyboard tabs (`ArrowLeft`/`ArrowRight`, `Home`, `End`):

```leanRunAnchor stackView (project := ".") (module := LeanRunSequence.Examples) (entry := LeanRunSequence.Examples.stackView) (input := "6 7 * 2 +") (height := 140)
public def stackView (program : String) : VersoLeanRun.SequenceView :=
  (evaluate program).view renderSnapshot
```

An `AutomatonView` keeps its state live inside its dedicated worker. Choose
*Play* or *Step*, edit the seed grid while running, and choose *Restart*:

```leanRunAnchor lifeView (project := ".") (module := LeanRunSequence.Life) (entry := LeanRunSequence.Life.lifeView) (input := ".#.\n..#\n###\n...\n...") +multiline
public def lifeView (seed : String) : VersoLeanRun.AutomatonView :=
  match parse seed with
  | .error message => AutomatonView.error message
  | .ok board =>
    let machine : Automaton State := {
      initial := { board }, step := State.step }
    machine.view renderState (fun n => s!"Generation {n}")
```

# Built-in 2D Canvas: Mandelbrot set

Returning `CanvasView` transfers a packed RGBA `ByteArray` zero-copy from the
worker and draws vector overlays on top:

```leanRun (entry := mandelbrotCanvas) (input := "48")
public def mandelbrotCanvas (maxIter : Nat) : CanvasView :=
  let limit := min (max maxIter 8) 128
  let w : UInt32 := 256
  let h : UInt32 := 192
  let wf := w.toFloat
  let hf := h.toFloat
  let palette (i : Nat) : CanvasColor :=
    if i >= limit then CanvasColor.rgb 12 16 28
    else
      let t := i.toFloat / limit.toFloat
      let r := UInt8.ofNat (Float.toUInt32 (127.5 + 127.5 * Float.cos (6.28318 * (t * 2.5 + 0.00)))).toNat
      let g := UInt8.ofNat (Float.toUInt32 (127.5 + 127.5 * Float.cos (6.28318 * (t * 2.5 + 0.18)))).toNat
      let b := UInt8.ofNat (Float.toUInt32 (127.5 + 127.5 * Float.cos (6.28318 * (t * 2.5 + 0.42)))).toNat
      CanvasColor.rgb r g b
  let originX := (2.2 / 3.2) * wf
  let originY := hf / 2.0
  CanvasView.fromPixelFn w h (fun px py => Id.run do
    let x0 := -2.2 + 3.2 * (px.toFloat / wf)
    let y0 := -1.2 + 2.4 * (py.toFloat / hf)
    let mut x := 0.0
    let mut y := 0.0
    let mut iter := 0
    while x * x + y * y <= 4.0 && iter < limit do
      let nx := x * x - y * y + x0
      y := 2.0 * x * y + y0
      x := nx
      iter := iter + 1
    return palette iter)
    (commands := #[
      .line 0 originY wf originY 1 (CanvasColor.rgba 255 255 255 90),
      .line originX 0 originX hf 1 (CanvasColor.rgba 255 255 255 90),
      .strokeRect 1 1 (wf - 2) (hf - 2) 2 (CanvasColor.rgba 255 255 255 180)])
    (caption := s!"Mandelbrot set (256x192, max {limit} iterations)")
```

# Built-in 3D WebGL2 scenes

Returning `Scene3DView` packs `Float32` geometry into zero-copy `ByteArray`
buffers and mounts an interactive WebGL2 viewport. Drag to orbit, scroll to
zoom, or double-click to reset without rerunning Lean.

First, a shaded parametric torus mesh (`Mesh3D.ofSurface`):

```leanRunAnchor torusScene (project := ".") (module := LeanRunRendered.Examples) (entry := LeanRunRendered.Examples.torusScene) (input := "24")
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

Second, a 3D Lorenz strange attractor integrated with RK4 in Lean
(`Polyline3D.ofPoints` + `PointCloud3D.ofPoints`):

```leanRun (entry := lorenzScene) (input := "2400")
public def lorenzScene (steps : Nat) : Scene3DView := Id.run do
  let n := min (max steps 200) 4000
  let dt := 0.0075
  let deriv (p : Vec3) : Vec3 :=
    ⟨10.0 * (p.y - p.x), p.x * (28.0 - p.z) - p.y, p.x * p.y - (8.0 / 3.0) * p.z⟩
  let rk4 (p : Vec3) : Vec3 :=
    let k1 := deriv p
    let k2 := deriv (p.add (k1.scale (dt * 0.5)))
    let k3 := deriv (p.add (k2.scale (dt * 0.5)))
    let k4 := deriv (p.add (k3.scale dt))
    let sum := k1.add (k2.scale 2.0) |>.add (k3.scale 2.0) |>.add k4
    p.add (sum.scale (dt / 6.0))
  let mut p : Vec3 := ⟨0.1, 0.0, 0.0⟩
  let mut pts := Array.mkEmpty (n + 1)
  let mut cols := Array.mkEmpty (n + 1)
  for i in [:n + 1] do
    let world : Vec3 := ⟨p.x * 0.075, (p.z - 25.0) * 0.075, p.y * 0.075⟩
    pts := pts.push world
    let t := i.toFloat / n.toFloat
    let r := UInt8.ofNat (Float.toUInt32 (55.0 + 195.0 * t)).toNat
    let g := UInt8.ofNat (Float.toUInt32 (215.0 - 95.0 * Float.abs (2.0 * t - 1.0))).toNat
    let b := UInt8.ofNat (Float.toUInt32 (245.0 - 185.0 * t)).toNat
    cols := cols.push (CanvasColor.rgb r g b)
    p := rk4 p
  let endpoints := #[pts[0]!, pts[pts.size - 1]!]
  let endpointCols := #[CanvasColor.rgb 90 240 160, CanvasColor.rgb 255 120 90]
  return {
    width := 420, height := 280
    background := CanvasColor.rgb 13 18 28
    camera := { position := ⟨0.0, 0.6, 4.2⟩, target := ⟨0.0, 0.0, 0.0⟩ }
    lines := #[Polyline3D.ofPoints pts (colors := cols)]
    points := #[PointCloud3D.ofPoints endpoints (colors := endpointCols) (pointSize := 8.0)]
    showAxes := true
    caption := s!"Lorenz attractor ({n} RK4 steps; green start, coral end)"
  }
```

# Real worker interruption

Each placement owns an independent worker. Start this collapsed long-running
loop and press *Stop* while other blocks above remain responsive:

```leanRun (entry := count) (input := "1000000000") +collapsed
public def count (limit : Nat) : Nat := Id.run do
  let mut total := 0
  for i in [:limit] do
    total := total + i
  return total
```
