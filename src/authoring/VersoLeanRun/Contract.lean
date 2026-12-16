/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/
module
public import VersoLeanRun.Model
public meta import VersoLeanRun.Model
public import VersoLeanRun.Preview
public import VersoLeanRun.Views
public import Lean.Data.Json.Parser
public import Vir.Compiler.Interface.Encode
public meta import Vir.Compiler.Interface.Classify.Signature
public meta import Vir.Compiler.Interface.Encode
public meta import Lean.Elab.Term

public section
namespace VersoLeanRun

/-- Compiled VIR call contracts indexed by supported `ScalarKind` inputs. -/
structure ScalarSignatures where
  entries : Array (ScalarKind × String)

def ScalarSignatures.expectedExport (signatures : ScalarSignatures) (input : ScalarKind) :
    Except String Lean.Json := do
  let some (_, raw) := signatures.entries.find? (·.1 == input)
    | throw s!"Missing compiled VIR signature for scalar input {repr input}"
  Lean.Json.parse raw

open Lean Elab Term in
private meta def scalarTypeName : ScalarKind → Name
  | .string => ``String
  | .nat => ``Nat
  | .bool => ``Bool
  | .uint64 => ``UInt64

open Lean Elab Term in
private meta def scalarCtorName : ScalarKind → Name
  | .string => ``ScalarKind.string
  | .nat => ``ScalarKind.nat
  | .bool => ``ScalarKind.bool
  | .uint64 => ``ScalarKind.uint64

open Lean Elab Term in
/-- Elaborate compiled VIR call contracts for all supported `ScalarKind` inputs
targeting `result`. Callers supply an error prefix and optional post-classification
validator (used by `resultType%` for custom-result invariants). -/
meta def classifyScalarSignatures (ref : Syntax) (result : Expr)
    (errorPrefix : String := "Cannot classify rendered callable")
    (validate : Syntax → Vir.Interface.ClassifiedSignature → TermElabM Unit := fun _ _ => pure ()) :
    TermElabM Expr := do
  let pairType := mkApp2 (mkConst ``Prod [Level.zero, Level.zero])
    (mkConst ``ScalarKind) (mkConst ``String)
  let pairExprs ← ScalarKind.all.mapM fun kind => do
    let signature ← match ← Vir.Interface.analyzeExportInterface
        (mkForall `input .default (mkConst (scalarTypeName kind)) result) with
      | .ok signature => pure signature
      | .error error => throwErrorAt ref "{errorPrefix}: {error.toMessageData}"
    validate ref signature
    pure <| mkApp4 (mkConst ``Prod.mk [Level.zero, Level.zero])
      (mkConst ``ScalarKind) (mkConst ``String)
      (mkConst (scalarCtorName kind)) (mkStrLit signature.toExpectedSignatureJson)
  let arrayExpr ← Meta.mkArrayLit pairType pairExprs.toList
  return mkApp (mkConst ``ScalarSignatures.mk) arrayExpr

open Lean Elab Term in
local elab "builtinResultSignatures%" type:term:max : term => do
  classifyScalarSignatures type (← elabType type)

private def htmlSignatures : ScalarSignatures := builtinResultSignatures% Preview.RenderedHtml
private def sequenceSignatures : ScalarSignatures := builtinResultSignatures% Preview.RenderedSequence
private def automatonSignatures : ScalarSignatures := builtinResultSignatures% Preview.RenderedAutomatonView
private def displaySignatures : ScalarSignatures := builtinResultSignatures% (Lean.Vir.RuntimeM (Preview.RenderedDisplaySession String))
private def canvasDisplaySignatures : ScalarSignatures := builtinResultSignatures% (Lean.Vir.RuntimeM (Preview.RenderedDisplaySession CanvasView))
private def canvasSignatures : ScalarSignatures := builtinResultSignatures% CanvasView
private def scene3dSignatures : ScalarSignatures := builtinResultSignatures% Scene3DView

/-- Encode the admitted input/result pair through VIR for built-in forms,
independently of the program bundle. Custom results require a registered
`ResultPresenter` and are rejected here. -/
def FormKind.expectedBuiltInExport (form : FormKind) : Except String Lean.Json :=
  match form.presentation with
  | .custom name =>
    throw s!"Custom result '{name}' needs its registered compiler contract"
  | .text =>
    let type : Vir.Interface.InterfaceType := match form.scalar with
      | .string => .string
      | .nat => .nat
      | .bool => .bool
      | .uint64 => .uint64
    let signature : Vir.Interface.ClassifiedSignature := {
      args := #[{ name := "input", type }], result := type, effect := .pure }
    Lean.Json.parse signature.toExpectedSignatureJson
  | .html => htmlSignatures.expectedExport form.scalar
  | .sequence => sequenceSignatures.expectedExport form.scalar
  | .automaton => automatonSignatures.expectedExport form.scalar
  | .display .html => displaySignatures.expectedExport form.scalar
  | .display .canvas => canvasDisplaySignatures.expectedExport form.scalar
  | .canvas => canvasSignatures.expectedExport form.scalar
  | .scene3d => scene3dSignatures.expectedExport form.scalar

end VersoLeanRun
