/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
-/
module
public import VersoCast.Renderer
public import VersoCast.Highlighting
public import Verso.Code.Highlighted
public import VersoLeanRun.Manual
public import Vir.Infoview.Client.Types
public import Vir.React
public import Vir.ProofWidgets.Jsx

set_option compiler.postponeCompile false

public section
namespace VersoLeanRun.Cast.Renderer
open Lean.Vir Lean.Vir.React
open scoped Lean.Vir.Js Lean.Vir.ProofWidgets.Jsx

/-- The displayed document and its lifetime. A host without a Cast snapshot
uses the version-checked RPC. Abort the signal when retiring the selection,
including on close and reopen at the same URI and version. -/
structure Selection where
  session : Infoview.RpcSession
  signal : Browser.AbortSignal
  uri : String
  version : Nat
  matchesSelection : Bool
  snapshotRef? : Option Js.Any := none

private def placementNode (placement : FunctionComponent Props) (page : Selection)
    (entry : Experiment) : ReactM Node := do
  let provenance ← js%{
    "session" := page.session, "signal" := page.signal,
    "uri" := (← page.uri.toJs), "version" := (← JsValue.ofFloat page.version.toFloat) }
  if let some ref := page.snapshotRef? then
    Js.Object.set provenance (← js#"snapshotRef") ref
  let input ← js%{
    "page" := provenance, "matchesSelection" := (← JsValue.ofBool page.matchesSelection),
    "description" := (← entry.browserDescription.compress.toJs) }
  Node.functionComponent placement input (← Js.Array.empty)

/-- Create once per widget runtime. Apply the result to each displayed page.
The host retains its Manual renderer, including navigation and other extensions.
Only the controls mount inside Cast's error boundary, so source remains readable
if a placement fails. -/
def withLeanRun (styles : VersoCast.Renderer.Styles)
    (base : VersoCast.Renderer.Renderers Verso.Genre.Manual)
    (highlighter : VersoCast.Highlighting.Highlighter)
    (placement boundary : FunctionComponent Props) :
    RuntimeM (Selection → VersoCast.Renderer.Renderers Verso.Genre.Manual) := do
  let host ← VersoCast.Renderer.HostComponents.create boundary (fun _ => none)
  let bind ← VersoCast.Renderer.HostMount.ofLean (α := Selection × Experiment) "Lean Run"
    (fun (page, _) => s!"{page.version}:{page.uri}")
    (fun (page, entry) _ _ => placementNode placement page entry)
  return fun page => { base with
    blockIdentity? := fun block =>
      match Block.leanRun.decode? block with
      | .ok (some entry) => some s!"lean-run:{entry.declaration}:{entry.callable}"
      | _ => base.blockIdentity? block
    renderBlock? := fun key attributes block children => do
      -- External Lean source uses a flat array. Leave other layouts to the host.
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
      | .ok (some entry) =>
        let props ← attributes "lean-run" styles.part
        let rendered := Js.Array.ofArray (← children.render ())
        let some controls ← host.mount key entry.callable (bind (page, entry)) (← Js.Object.empty)
          | return none
        if entry.collapsed then
          return some (← jsx%{<section @props={props}>
            <details className="lean-run-source">
              <summary>View Lean implementation</summary>
              {rendered}
            </details>
            {controls}
          </section>})
        return some (← jsx%{<section @props={props}>{rendered}{controls}</section>}) }

end VersoLeanRun.Cast.Renderer
