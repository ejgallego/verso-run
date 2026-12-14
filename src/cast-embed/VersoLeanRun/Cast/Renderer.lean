/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/
module
public import VersoCast.Renderer
public import VersoCast.Highlighting
public import Verso.Code.Highlighted
public import VersoLeanRun.Manual
public import VersoLeanRun.Model
public import Vir.React
public import Vir.ProofWidgets.Jsx

/-!
Reusable `VersoCast` block renderer helper for embedding `leanRun` and
`leanRunAnchor` blocks inside any `Verso.Genre.Manual` Cast preview (including
both the standalone `VersoLeanRun.Cast.widget` panel and combined panels such as
`verso-blueprint`).

Intentionally imports no `Vir.Infoview.*` module and has no build prerequisite
on `.vir-generated/CastWidget.mjs` or `.vir/infoview-runtime.json`.
-/

public section
namespace VersoLeanRun.Cast.Renderer
open Lean.Vir Lean.Vir.React
open scoped Lean.Vir.Js Lean.Vir.ProofWidgets.Jsx

/-- Default host-component registry name for `Block.leanRun` placements. -/
def defaultComponentName : String := "leanRun"

/-- Stable sibling-local React identity for `Block.leanRun` blocks so unrelated
edits elsewhere in a document do not remount active Run consoles. -/
def runBlockIdentity? (block : Verso.Genre.Manual.Block) : Option String :=
  match Block.leanRun.decode? block with
  | .ok (some entry) => some s!"lean-run:{entry.declaration}:{entry.callable}"
  | _ => none

/-- Mount a valid `Block.leanRun` extension through Cast's boundary-wrapped host
component slot (`HostComponents`). Props are JSON-only (`description` and
`collapsed`). Cast forwards the highlighted Lean source children as `children`
and the section's navigation/highlight props as `attributes`. -/
def runHostBlock? (componentName : String := defaultComponentName)
    (block : Verso.Genre.Manual.Block) : Option VersoCast.Renderer.HostMount :=
  match Block.leanRun.decode? block with
  | .ok (some entry) =>
    some {
      name := componentName
      props := #[
        ("description", entry.browserDescription),
        ("collapsed", Lean.toJson entry.collapsed)
      ]
      children := true
      resetKey? := some s!"{entry.declaration}:{entry.callable}"
    }
  | _ => none

/-- Extend a `VersoCast.Renderer.Renderers Verso.Genre.Manual` record with
`Block.leanRun` identity, host-component mounting (`hostBlock?`), and
diagnostic error fallback (`renderBlock?`).

Callers supply `host?` on `base` (registering `RunPlacement` from
`web/cast/placement.js` under `componentName`) and wrap their rendered preview
in `RunHostProvider` (or `RunRuntimeProvider` + `RunPageProvider`). Pass the
Manual highlighter to handle external Lean source in the pinned Verso format. -/
def withLeanRun (styles : VersoCast.Renderer.Styles)
    (base : VersoCast.Renderer.Renderers Verso.Genre.Manual)
    (componentName : String := defaultComponentName)
    (highlighter? : Option VersoCast.Highlighting.Highlighter := none) :
    VersoCast.Renderer.Renderers Verso.Genre.Manual :=
  { base with
    blockIdentity? := fun block =>
      (runBlockIdentity? block).orElse fun _ => base.blockIdentity? block
    hostBlock? := fun block =>
      (runHostBlock? componentName block).orElse fun _ => base.hostBlock? block
    renderBlock? := fun key attributes block children => do
      -- The pinned Verso emits a flat array for external Lean source. Cast
      -- expects nested pairs. Leave other formats to the host renderer.
      if let some highlighter := highlighter? then
        if block.name == `Verso.Genre.Manual.Block.lean then
          if let .arr #[_, source, _] := block.data then
            if let .ok (hl : SubVerso.Highlighting.Highlighted) := Lean.fromJson? source then
              let props ← attributes "lean" styles.plain
              return some (← jsx%{<pre @props={props}>{highlighter.code (hl.deIndent hl.indentation)}</pre>})
      match Block.leanRun.decode? block with
      | .ok none => base.renderBlock? key attributes block children
      | .error error =>
        let props ← attributes "lean-run" styles.part
        return some (← jsx%{<section @props={props}>
          <p role="alert">{ProofWidgets.Html.text s!"Invalid Lean Run block: {error}"}</p>
        </section>})
      | .ok (some _) =>
        -- Reached only when `base.host?` is absent or does not register `componentName`.
        let props ← attributes "lean-run" styles.part
        let renderedChildren := Js.Array.ofArray (← children.render ())
        return some (← jsx%{<section @props={props}>
          {renderedChildren}
          <p role="alert">{ProofWidgets.Html.text s!"Missing Lean Run host component '{componentName}'."}</p>
        </section>}) }

end VersoLeanRun.Cast.Renderer
