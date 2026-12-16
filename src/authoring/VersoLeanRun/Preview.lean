/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/
module
public import VersoLeanRun.Views
public section

namespace VersoLeanRun.Preview

/-- One document policy for Html results, sequences, and live automata.
Lean owns both HTML escaping (`Lean.Html.render`) and this CSP shell. -/
def document (markup : String) : String :=
  "<!doctype html><html><head><meta charset=\"utf-8\">" ++
  "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data:\">" ++
  "<style>body{margin:0;font:16px system-ui,sans-serif;color:#1e2936;overflow-wrap:anywhere}</style>" ++
  "</head><body>" ++ markup ++ "</body></html>"

/-- Wire payload for a compiled `Lean.Html` result, already serialized and
wrapped with Lean's CSP preview policy inside the worker. -/
structure RenderedHtml where
  srcdoc : String
  deriving BEq, Repr, Inhabited

/-- Wire payload for a compiled `SequenceView`, with every frame pre-rendered
and wrapped with Lean's CSP preview policy inside the worker. -/
abbrev RenderedSequence := Sequence String

/-- Wire payload for a live `AutomatonView` session, with each observed frame
pre-rendered and wrapped with Lean's CSP preview policy inside the worker. -/
abbrev RenderedAutomatonSession := AutomatonSession String

/-- Action that starts a wire-ready live automaton session. -/
abbrev RenderedAutomatonView := Lean.Vir.RuntimeM RenderedAutomatonSession

def renderHtml (html : Lean.Html) : RenderedHtml :=
  { srcdoc := document html.render }

def renderSequence (view : SequenceView) : RenderedSequence :=
  view.map fun html => document html.render

def renderAutomaton (view : AutomatonView) : RenderedAutomatonView := do
  return (← view).map fun html => document html.render

/-- The worker transmits only a rendered observation and its scheduling tag. -/
structure DisplayFrame (α : Type) where
  frame : Frame α
  demand : String

structure RenderedDisplaySession (α : Type) where
  controls : Array Display.Slider
  initial : DisplayFrame α
  dispatch : Array UInt32 → Lean.Vir.RuntimeM (DisplayFrame α)
  advance : Lean.Vir.RuntimeM (DisplayFrame α)

private def renderOutput (render : α → β) (output : Display.Output α) : DisplayFrame β :=
  let demand := match output.demand with
    | .idle => "idle"
    | .step => "step"
    | .refine => "refine"
    | .done => "done"
    | .error => "error"
  { frame := output.frame.map render, demand }

private def mapDisplay (render : α → β) (view : Lean.Vir.RuntimeM (DisplayView α)) :
    Lean.Vir.RuntimeM (RenderedDisplaySession β) := do
  let { controls, session } ← view
  return {
    controls
    initial := renderOutput render session.initial
    dispatch := fun value => do return renderOutput render (← session.dispatch value)
    advance := do return renderOutput render (← session.advance) }

def renderDisplay : Lean.Vir.RuntimeM (DisplayView Lean.Html) →
    Lean.Vir.RuntimeM (RenderedDisplaySession String) :=
  mapDisplay fun html => document html.render

def renderCanvasDisplay : Lean.Vir.RuntimeM (DisplayView CanvasView) →
    Lean.Vir.RuntimeM (RenderedDisplaySession CanvasView) :=
  mapDisplay id

end VersoLeanRun.Preview
