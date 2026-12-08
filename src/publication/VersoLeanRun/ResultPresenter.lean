/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/
module
public import VersoLeanRun.Model
public meta import VersoLeanRun.Model
public import VersoLeanRun.Views
public import Vir.Resources
public import Lean.Data.Json.Parser
public meta import Vir.Compiler.Interface.Classify.Signature
public meta import Vir.Compiler.Interface.Encode
public meta import Lean.Elab.Term
public section
namespace VersoLeanRun

/-- Compiled VIR call contracts indexed by supported `ScalarKind` inputs. -/
structure ScalarSignatures where private mk ::
  entries : Array (ScalarKind × String)

def ScalarSignatures.expectedExport (signatures : ScalarSignatures) (input : ScalarKind) :
    Except String Lean.Json := do
  let some (_, raw) := signatures.entries.find? (·.1 == input)
    | throw s!"Missing compiled VIR signature for scalar input {repr input}"
  Lean.Json.parse raw

/-- A concrete result type and its independently compiled call contracts.
Construct with `resultType% My.Result` in the native publisher.
-/
structure ResultType where private mk ::
  name : String
  signatures : ScalarSignatures

def ResultType.expectedExport (type : ResultType) (input : ScalarKind) : Except String Lean.Json :=
  type.signatures.expectedExport input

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
private meta def classifyScalarSignatures (ref : Syntax) (result : Expr)
    (requireCustom : Bool) : TermElabM Expr := do
  let mut pairExprs : Array Expr := #[]
  let pairType := mkApp2 (mkConst ``Prod [Level.zero, Level.zero])
    (mkConst ``ScalarKind) (mkConst ``String)
  for kind in ScalarKind.all do
    let signature ← match ← Vir.Interface.analyzeExportInterface
        (mkForall `input .default (mkConst (scalarTypeName kind)) result) with
      | .ok signature => pure signature
      | .error error =>
        if requireCustom then
          throwErrorAt ref "Cannot classify result presenter: {error.toMessageData}"
        else
          throwErrorAt ref "Cannot classify rendered callable: {error.toMessageData}"
    if requireCustom then
      unless signature.effect == .pure do
        throwErrorAt ref "A result presenter needs a pure result interface"
      match signature.result with
      | .structure .. | .customInductive .. => pure ()
      | _ => throwErrorAt ref "A result presenter needs a concrete structure or inductive result"
    let pair := mkApp4 (mkConst ``Prod.mk [Level.zero, Level.zero])
      (mkConst ``ScalarKind) (mkConst ``String)
      (mkConst (scalarCtorName kind)) (mkStrLit signature.toExpectedSignatureJson)
    pairExprs := pairExprs.push pair
  let arrayExpr ← Meta.mkArrayLit pairType pairExprs.toList
  return mkApp (mkConst ``ScalarSignatures.mk) arrayExpr

open Lean Elab Term in
/-- Classify scalar calls returning one of the built-in rendered view types. -/
elab "builtinResultSignatures%" type:ident : term => do
  let resolved ← resolveGlobalConstNoOverload type
  classifyScalarSignatures type (mkConst resolved) (requireCustom := false)

open Lean Elab Term in
/-- Classify scalar calls returning the given concrete type, without inspecting
the downloaded program. The ordinary model module can stay free of compiler imports.
-/
elab "resultType%" type:ident : term => do
  let builtIn : Array Name := #[
    ``String, ``Nat, ``Bool, ``UInt64,
    ``Lean.Html, ``SequenceView, ``AutomatonView, ``AutomatonSession]
  let resolved ← resolveGlobalConstNoOverload type
  if builtIn.contains resolved then
    throwErrorAt type "Result type '{resolved}' already has a built-in Lean Run display and cannot be registered as a ResultPresenter"
  let result ← Meta.whnf (mkConst resolved)
  let .const name [] := result
    | throwErrorAt type "A result presenter needs a concrete, unparameterized result type"
  if builtIn.contains name then
    throwErrorAt type "Result type '{name}' already has a built-in Lean Run display and cannot be registered as a ResultPresenter"
  let info ← getConstInfo name
  unless info.levelParams.isEmpty do
    throwErrorAt type "A result presenter needs a concrete, unparameterized result type"
  unless ← Meta.isDefEq (← Meta.inferType result) (mkSort (Level.succ Level.zero)) do
    throwErrorAt type "A result presenter needs a concrete, unparameterized result type"
  if (← Meta.synthInstance? (mkApp (mkConst ``CustomResult) result)).isNone then
    throwErrorAt type "Result type '{name}' needs a CustomResult instance before registering a ResultPresenter"
  let signatures ← classifyScalarSignatures type result (requireCustom := true)
  return mkApp2 (mkConst ``ResultType.mk) (mkStrLit name.toString) signatures

/-- Publish a result-only renderer (and optional worker normalizer) for one concrete
Lean result type. Module and auxiliary paths are site-relative, beneath `lean-run/`.
When `workerModule` is `none`, the stock worker clones the decoded Lean value and
transfers reachable `ArrayBuffer`s automatically. The stock host retains controls,
execution, cancellation and placement ownership.
-/
structure ResultPresenter where
  resultType : ResultType
  rendererModule : Vir.Resources.File
  workerModule : Option Vir.Resources.File := none
  files : Array Vir.Resources.File := #[]

private def safePath (path : String) : Bool :=
  path.startsWith "lean-run/" && (path.splitOn "/").all (fun part =>
    !part.isEmpty && part != "." && part != ".." &&
      part.toList.all (fun c => c.isAlphanum && c.toNat < 128 || c == '-' || c == '_' || c == '.'))

private def pathCollides (a b : String) : Bool :=
  let a := a.toLower
  let b := b.toLower
  a == b || a.startsWith (b ++ "/") || b.startsWith (a ++ "/")

private def reservedResultTypes : Array String := #[
  "text", "html", "sequence", "automaton",
  "String", "Nat", "Bool", "UInt64",
  "Lean.Html", "VersoLeanRun.SequenceView", "VersoLeanRun.AutomatonView",
  "VersoLeanRun.AutomatonSession"]

/-- Validate every supplied presenter against the complete reserved inventory in one pass.
Allow identical `(path, bytes)` deduplication across custom presenter assets, while
rejecting collisions with reserved/stock paths, case aliases, distinct bytes at one
path, and file/directory prefix collisions. When `activeNames` is supplied, only
referenced presenters are emitted into the returned files and registry JSON.
-/
def ResultPresenter.inventory (presenters : Array ResultPresenter)
    (existing : Array Vir.Resources.File)
    (activeNames : Option (Array String) := none) :
    Except String (Array Vir.Resources.File × Lean.Json) := do
  let mut validated : Array Vir.Resources.File := #[]
  let mut emitted : Array Vir.Resources.File := #[]
  let mut registry := #[]
  let mut names : Array String := #[]
  for presenter in presenters do
    let name := presenter.resultType.name
    if name.isEmpty || reservedResultTypes.contains name then
      throw s!"Invalid or reserved result presenter type '{name}'"
    if names.contains name then throw s!"Duplicate result presenter for type '{name}'"
    names := names.push name
    let isActive := match activeNames with
      | some active => active.contains name
      | none => true
    let presenterFiles :=
      (match presenter.workerModule with | some worker => #[worker] | none => #[]) ++
      #[presenter.rendererModule] ++ presenter.files
    for file in presenterFiles do
      unless safePath file.path do throw s!"Unsafe result presenter path '{file.path}'"
      if existing.any (fun prior => pathCollides prior.path file.path) then
        throw s!"Colliding result presenter path '{file.path}'"
      if let some prior := validated.find? (fun prior => pathCollides prior.path file.path) then
        unless prior.path == file.path && prior.bytes == file.bytes do
          throw s!"Colliding result presenter path '{file.path}'"
      else
        validated := validated.push file
      if isActive && !emitted.any (fun prior => prior.path == file.path) then
        emitted := emitted.push file
    if isActive then
      let mut entry : List (String × Lean.Json) := [
        ("rendererModule", .str presenter.rendererModule.path)]
      if let some worker := presenter.workerModule then
        entry := ("workerModule", .str worker.path) :: entry
      registry := registry.push (name, Lean.Json.mkObj entry)
  return (existing ++ emitted, Lean.Json.mkObj registry.toList)

end VersoLeanRun
