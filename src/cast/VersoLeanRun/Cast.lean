/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/
module
public import VersoCast.Manual.Preview
public import VersoCast.Debug
public import VersoLeanRun.Cast.Renderer
public import Vir.Infoview
public meta import VersoLeanRun.Cast.Server
-- Lake must refresh the captured widget program after an implementation-only
-- edit anywhere under these application roots, including private helpers.
meta import VersoCast.Manual.Preview
meta import VersoCast.Debug
meta import VersoLeanRun.Cast.Renderer
meta import Vir.Attributes

set_option compiler.postponeCompile false

public section
namespace VersoLeanRun.Cast
open Lean.Vir Lean.Vir.React
open scoped Lean.Vir.Js Lean.Vir.ProofWidgets.Jsx

private def create (placement boundary math : FunctionComponent Props) :
    RuntimeM VersoCast.Manual.Preview.Bridge :=
  VersoCast.Manual.Preview.create {
    createRenderers := fun styles => do
      let highlighter ← VersoCast.Highlighting.Highlighter.create
      let manual ← VersoCast.Manual.createRenderers styles (some highlighter)
      let render ← Renderer.withLeanRun styles manual highlighter placement boundary
      return fun page matchesSelection => { render {
          session := page.session, signal := page.signal, uri := page.uri, version := page.version,
          snapshotRef? := some page.snapshotRef, matchesSelection } with
        mathComponent? := some math } }

@[vir_export]
def View : RuntimeM (FunctionComponent Infoview.PanelWidgetProps) := do
  FunctionComponent.ofLean fun props => do
    let bridgeRef ← Hooks.useRef (← Js.Nullable.null)
    let some host ← VersoCast.Renderer.hostComponent? props (← js#"pageHost")
      | return ← jsx%{<p role="alert">Missing Lean Run page host.</p>}
    let some placement ← VersoCast.Renderer.hostComponent? props (← js#"runPlacement")
      | return ← jsx%{<p role="alert">Missing Lean Run placement.</p>}
    let some boundary ← VersoCast.Renderer.hostComponent? props (← js#"runBoundary")
      | return ← jsx%{<p role="alert">Missing Lean Run boundary.</p>}
    let some math ← VersoCast.Renderer.hostComponent? props (← js#"mathComponent")
      | return ← jsx%{<p role="alert">Missing Lean Run math component.</p>}
    let bridgeObj ← match Js.Nullable.toOption (← React.Ref.get bridgeRef) with
      | some existing => pure existing
      | none => do
        let bridge ← create placement boundary math
        let obj ← js%{ "page" := bridge.page, "locate" := bridge.locate }
        React.Ref.set bridgeRef (Js.Nullable.ofJs obj)
        pure obj
    Node.functionComponent host bridgeObj (← Js.Array.empty)

-- Keep `vir_proof_widget`'s generated default `widgetProps` internal so callers
-- always construct `VersoLeanRun.Cast.Props` with the locked content ID.
namespace Internal
vir_proof_widget View
end Internal

def irPackage : Infoview.IRPackage := Internal.irPackage

open Lean Elab Term in
elab "preparedCastWidget%" : term => do
  let source := System.FilePath.mk (← readThe Core.Context).fileName
  let script ← IO.FS.readFile (source.parent.getD "." / "../../../.vir-generated/CastWidget.mjs")
  -- Resolve the registered shell once while preparing this module. Repeating
  -- replacement over the embedded fonts during each document edit is costly.
  let panel := script.replace "__VIR_SHELL__"
    ("widget_module:hash," ++ toString Lean.Vir.Infoview.embeddedWidget.javascriptHash.val)
  return mkStrLit <| panel.replace "__VIR_LOADERS__"
    ("widget_module:hash," ++ toString Lean.Vir.Infoview.widget.javascriptHash.val)

@[widget_module]
def widget : Lean.Widget.Module where
  javascript := preparedCastWidget%

structure Props where
  /-- Leave empty to load VIR's embedded runtime via `Lean.Vir.Infoview.readRuntime`.
  Supply a project-relative path only to read a staged Wasm file via `readAsset`. -/
  wasmPath : String := ""
  irPackage : Infoview.IRPackage
  setupHint : String := ""
  expectedRuntimeContentId : String
  /-- Only project assets need a descriptor. The embedded RPC supplies its own. -/
  runRuntimeManifest : Option Lean.Json := none
  deriving Lean.Server.RpcEncodable

end VersoLeanRun.Cast
