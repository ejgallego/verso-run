/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/
module
public import VersoCast.Manual.Preview
public import VersoCast.Debug
public import VersoLeanRun.Manual
public import Vir.Infoview.Widget
public meta import VersoLeanRun.Cast.Server
public meta import Vir.Infoview.Widget
meta import all VersoCast.Manual.Preview
meta import all VersoCast.Manual
meta import all VersoCast.SourceMap
meta import all VersoCast.Debug
meta import all VersoCast.Debug.Types
meta import all VersoCast.Highlighting
meta import all VersoCast.Renderer
meta import all VersoCast.Renderer.Style
meta import all VersoCast.Renderer.Table
meta import all VersoCast.JsStrings
meta import all VersoLeanRun.Manual
meta import all VersoLeanRun.Model
meta import Vir.Attributes

set_option compiler.postponeCompile false

public section
namespace VersoLeanRun.Cast
open Lean.Vir Lean.Vir.React
open scoped Lean.Vir.Js Lean.Vir.ProofWidgets.Jsx

private def create (placement math : FunctionComponent Props) :
    RuntimeM VersoCast.Manual.Preview.Bridge :=
  VersoCast.Manual.Preview.create {
    createRenderers := fun styles => do
      let highlighter ← VersoCast.Highlighting.Highlighter.create
      let manual ← VersoCast.Manual.createRenderers styles (some highlighter)
      pure fun page matchesSelection => { manual with
        mathComponent? := some math
        renderBlock? := fun key attributes block children => do
          -- Verso encodes external Lean source as a flat array. Cast’s Manual
          -- renderer expects nested pairs. Render the highlighted field directly.
          if block.name == `Verso.Genre.Manual.Block.lean then
            let .arr #[_, source, _] := block.data | return none
            let .ok (hl : SubVerso.Highlighting.Highlighted) := Lean.fromJson? source | return none
            let props ← attributes "lean" styles.plain
            return some (← jsx%{<pre @props={props}>{highlighter.code (hl.deIndent hl.indentation)}</pre>})
          match Block.leanRun.decode? block with
          | .ok none => return ← manual.renderBlock? key attributes block children
          | .error error =>
            let props ← attributes "lean-run" styles.part
            return some (← jsx%{<section @props={props}>
              <p role="alert">{ProofWidgets.Html.text s!"Invalid Lean Run block: {error}"}</p>
            </section>})
          | .ok (some entry) =>
            let props ← attributes "lean-run" styles.part
            let provenance ← js%{
              "session" := page.session, "signal" := page.signal, "snapshotRef" := page.snapshotRef,
              "uri" := (← JsValue.ofString page.uri),
              "version" := (← JsValue.ofFloat page.version.toFloat) }
            let input ← js%{
              "page" := provenance,
              "matchesSelection" := (← JsValue.ofBool matchesSelection),
              "description" := (← JsValue.ofString entry.browserDescription.compress) }
            let renderedChildren := Js.Array.ofArray (← children.render ())
            let placementNode := Node.functionComponent placement input (← Js.Array.empty)
            if entry.collapsed then
              return some (← jsx%{<section @props={props}>
                <details className="lean-run-source">
                  <summary>View Lean implementation</summary>
                  {renderedChildren}
                </details>
                {placementNode}
              </section>})
            else
              return some (← jsx%{<section @props={props}>
                {renderedChildren}
                {placementNode}
              </section>}) } }

@[vir_export]
def View : RuntimeM (FunctionComponent Infoview.PanelWidgetProps) := do
  FunctionComponent.ofLean fun props => do
    let bridgeRef ← Hooks.useRef (← Js.Nullable.null)
    let some host ← VersoCast.Renderer.hostComponent? props (← js#"pageHost")
      | return ← jsx%{<p role="alert">Missing Lean Run page host.</p>}
    let some placement ← VersoCast.Renderer.hostComponent? props (← js#"runPlacement")
      | return ← jsx%{<p role="alert">Missing Lean Run placement.</p>}
    let some math ← VersoCast.Renderer.hostComponent? props (← js#"mathComponent")
      | return ← jsx%{<p role="alert">Missing Lean Run math component.</p>}
    let bridgeObj ← match Js.Nullable.toOption (← React.Ref.get bridgeRef) with
      | some existing => pure existing
      | none => do
        let bridge ← create placement math
        let debugPanel ← VersoCast.Debug.PanelFromJson
        let obj ← js%{ "decode" := bridge.decode, "view" := bridge.view, "debugPanel" := debugPanel }
        React.Ref.set bridgeRef (Js.Nullable.ofJs obj)
        pure obj
    let decode ← Js.Object.get bridgeObj (← js#"decode")
    let view ← Js.Object.get bridgeObj (← js#"view")
    let debugPanel ← Js.Object.get bridgeObj (← js#"debugPanel")
    let pos ← Infoview.PanelWidgetProps.pos props
    let uri ← Infoview.PanelPosition.uri pos
    let input ← js%{ "uri" := uri, "position" := pos, "decode" := decode, "view" := view,
      "debugPanel" := debugPanel }
    Node.functionComponent host input (← Js.Array.empty)

-- Keep `vir_proof_widget`'s generated default `widgetProps` internal so callers
-- always construct `VersoLeanRun.Cast.Props` with a validated `runRuntimeManifest`.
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
  return mkStrLit <| script.replace "__VIR_SHELL__"
    ("widget_module:hash," ++ toString Lean.Vir.Infoview.widget.javascriptHash.val)

@[widget_module]
def widget : Lean.Widget.Module where
  javascript := preparedCastWidget%

structure Props where
  wasmPath : String
  irPackage : Infoview.IRPackage
  setupHint : String
  runRuntimeManifest : Lean.Json
  deriving Lean.Server.RpcEncodable

end VersoLeanRun.Cast
