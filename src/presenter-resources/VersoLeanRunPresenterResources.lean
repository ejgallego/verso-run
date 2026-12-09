module
public import Vir.Resources.Assets
public import Lean.Data.Json.Parser
public import Lean.Data.Json.FromToJson.Basic
public meta import Vir.Compiler.Interface.Classify.Signature
public meta import Vir.Compiler.Interface.Encode
public meta import Lean.Elab.Term
public section

open Lean Elab Term in
elab "presenterSignature%" declaration:ident : term => do
  -- Load the prepared program environment for its actual declaration type.
  -- Static imports would pull browser-only externs into the native generator.
  let env ← importModules #[{ module := `VersoLeanRunPresenter }] {}
  let signature ← withEnv env do
    let info ← getConstInfo declaration.getId
    let .ok signature ← Vir.Interface.analyzeExportInterface info.type
      | throwError "Cannot classify presenter export {declaration.getId}"
    return signature.toExpectedSignatureJson
  return mkStrLit signature

namespace VersoLeanRunPresenterResources
def resources : Vir.Resources.ResourceSet :=
  include_vir_assets (modules := #[VersoLeanRunPresenter])

def htmlDeclaration : String := "VersoLeanRun.Presenter.mountHtml"
def sequenceDeclaration : String := "VersoLeanRun.Presenter.mount"
def automatonDeclaration : String := "VersoLeanRun.Presenter.stageAutomaton"
def automatonCommitDeclaration : String := "VersoLeanRun.Presenter.commitAutomaton"

/-- Full compiler-derived DOM contract; it is not a pure scalar form expectation. -/
def expectedMount : Except String Lean.Json :=
  Lean.Json.parse (presenterSignature% VersoLeanRun.Presenter.mount)
def expectedHtml : Except String Lean.Json :=
  Lean.Json.parse (presenterSignature% VersoLeanRun.Presenter.mountHtml)
def expectedAutomaton : Except String Lean.Json :=
  Lean.Json.parse (presenterSignature% VersoLeanRun.Presenter.stageAutomaton)
def expectedAutomatonCommit : Except String Lean.Json :=
  Lean.Json.parse (presenterSignature% VersoLeanRun.Presenter.commitAutomaton)

/-- Ordered `.irpkg` byte buffers for `VersoLeanRunPresenter` (dependencies first,
root last), extracted directly from its embedded `program.irpkg-set.json`. -/
def packageSetBytes : Except String (Array ByteArray) := do
  let some bundle := resources.programs.find? (·.descriptor.logicalId == "VersoLeanRunPresenter")
    | throw "Missing embedded VersoLeanRunPresenter bundle"
  let some setFile := bundle.file? "program.irpkg-set.json"
    | throw "Missing VersoLeanRunPresenter program.irpkg-set.json"
  let raw ← match String.fromUTF8? setFile.bytes with
    | some text => pure text
    | none => throw "VersoLeanRunPresenter program.irpkg-set.json is not valid UTF-8"
  let json ← Lean.Json.parse raw
  let packages ← (← json.getObjVal? "packages").getArr?
  if packages.isEmpty then
    throw "VersoLeanRunPresenter package set is empty"
  packages.mapM fun entry => do
    let path ← entry.getObjValAs? String "path"
    let some member := bundle.file? path
      | throw s!"Missing VersoLeanRunPresenter package member '{path}'"
    pure member.bytes

end VersoLeanRunPresenterResources
