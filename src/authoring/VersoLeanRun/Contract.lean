/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/
module
public import VersoLeanRun.Model
public import VersoLeanRun.Preview
public import VersoLeanRun.Views
public import Vir.Compiler.Interface.Encode
public meta import Vir.Compiler.Interface.Classify.Signature
public meta import Vir.Compiler.Interface.ToExpr
public meta import Lean.Elab.Term

public section
namespace VersoLeanRun
open Vir.Interface

private def ScalarKind.interfaceType : ScalarKind → InterfaceType
  | .string => .string
  | .nat => .nat
  | .bool => .bool
  | .uint64 => .uint64

open Lean Elab Term in
/-- Classify a closed result independently of the scalar input and program pack.
VIR unwraps the effect and determines the nested value layout. -/
meta def classifyResult (ref : Syntax) (result : Expr) (errorPrefix : String) :
    TermElabM ClassifiedSignature := do
  let signature ← match ← analyzeExportInterface result with
    | .ok signature => pure signature
    | .error error => throwErrorAt ref "{errorPrefix}: {error.toMessageData}"
  unless signature.args.isEmpty do
    throwErrorAt ref "{errorPrefix}: expected a result type without further arguments"
  return signature

open Lean Elab Term in
local elab "builtinResult%" type:term:max : term => do
  let signature ← classifyResult type (← elabType type) "Cannot classify rendered result"
  return toExpr (signature.result, signature.effect)

/-- Resolve the admitted form to a unary VIR contract. Only custom results
need a presenter supplied by the host. -/
def FormKind.expectedSignature (form : FormKind)
    (custom : String → Except String InterfaceType) : Except String ExpectedSignature := do
  let input := form.scalar.interfaceType
  let (result, effect) : InterfaceType × InterfaceEffect ← match form.presentation with
    | .text => pure (input, .pure)
    | .custom name => do pure (← custom name, .pure)
    | .html => pure (builtinResult% Preview.RenderedHtml)
    | .sequence => pure (builtinResult% Preview.RenderedSequence)
    | .automaton => pure (builtinResult% Preview.RenderedAutomatonView)
    | .display .html => pure (builtinResult% (Lean.Vir.RuntimeM (DisplayView String)))
    | .display .canvas => pure (builtinResult% (Lean.Vir.RuntimeM (DisplayView CanvasView)))
    | .canvas => pure (builtinResult% CanvasView)
    | .scene3d => pure (builtinResult% Scene3DView)
  return { args := #[input], result, effect }

end VersoLeanRun
