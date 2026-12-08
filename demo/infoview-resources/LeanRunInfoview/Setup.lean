/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/
module
public import VersoLeanRun.Cast
public import Lean.Data.Json.Basic
public meta import VersoLeanRun.Cast
public meta import Lean.Data.Json.Parser
public meta import Lean.Elab.Term

-- Asset preparation validates the complete runtime once. Widget elaboration
-- parses and embeds the JSON manifest directly at compile time with no runtime
-- re-parsing or silent fallback.
open Lean Elab Term in
private meta partial def quoteJson : Json → TermElabM Expr
  | .null => pure (mkConst ``Json.null)
  | .bool b => pure (mkApp (mkConst ``Json.bool) (toExpr b))
  | .num n => do
    let mantissa := toExpr n.mantissa
    let exponent := toExpr n.exponent
    pure (mkApp (mkConst ``Json.num) (mkApp2 (mkConst ``JsonNumber.mk) mantissa exponent))
  | .str s => pure (mkApp (mkConst ``Json.str) (mkStrLit s))
  | .arr xs => do
    let items ← xs.toList.mapM quoteJson
    let arr ← Meta.mkArrayLit (mkConst ``Json) items
    pure (mkApp (mkConst ``Json.arr) arr)
  | .obj kv => do
    let pairType := mkApp2 (mkConst ``Prod [Level.zero, Level.zero]) (mkConst ``String) (mkConst ``Json)
    let pairs ← kv.toList.mapM fun (k, v) => do
      pure <| mkApp4 (mkConst ``Prod.mk [Level.zero, Level.zero])
        (mkConst ``String) (mkConst ``Json) (mkStrLit k) (← quoteJson v)
    let listExpr ← Meta.mkListLit pairType pairs
    pure (mkApp (mkConst ``Json.mkObj) listExpr)

open Lean Elab Term in
local elab "preparedRuntimeManifest%" : term => do
  let source := System.FilePath.mk (← readThe Core.Context).fileName
  let path := source.parent.getD "." / "../../../.vir/infoview-runtime.json"
  let contents ← IO.FS.readFile path
  match Lean.Json.parse contents with
  | .error error => throwError "Invalid prepared infoview manifest at {path}: {error}"
  | .ok json => quoteJson json

public def LeanRunInfoview.widgetProps : VersoLeanRun.Cast.Props where
  wasmPath := ".vir/infoview.wasm"
  irPackage := VersoLeanRun.Cast.irPackage
  setupHint := "Run python3 scripts/setup-cast-demo.py, then restart this file's Lean server."
  runRuntimeManifest := preparedRuntimeManifest%
