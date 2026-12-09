/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/
module
public meta import VersoCast.Manual.Preview.Server
public meta import VersoLeanRun.Manual
public meta import VersoLeanRun.Collect
public meta import VersoLeanRun.Contract
public meta import VersoLeanRunPresenterResources
public meta import Vir.Infoview.Package
public meta import Vir.Attributes

public meta section
namespace VersoLeanRun.Cast.Server
open Lean Server Lean.Vir.Infoview VersoCast.Manual.Preview.Server

structure ProgramParams where
  snapshotRef : WithRpcRef Page
  document : String
  declaration : String
  deriving RpcEncodable

structure ProgramReply where
  uri : Lsp.DocumentUri
  version : Nat
  callable : String
  expectedExport : Json
  packageBase64 : String
  deriving RpcEncodable

structure PresenterParams where
  deriving RpcEncodable

structure PresenterSpecReply where
  declaration : String
  expectedExport : Json
  commitDeclaration : Option String := none
  commitExpectedExport : Option Json := none
  deriving ToJson, RpcEncodable

structure PresenterBundleReply where
  packageSetBase64 : Array String
  html : PresenterSpecReply
  sequence : PresenterSpecReply
  automaton : PresenterSpecReply
  deriving ToJson, RpcEncodable

private def liftInvalid (result : Except String α) : ExceptT RequestError IO α :=
  ExceptT.mk <| pure (result.mapError fun message => ⟨.invalidParams, message⟩)

private def liftInternal (result : Except String α) : ExceptT RequestError IO α :=
  ExceptT.mk <| pure (result.mapError fun message => ⟨.internalError, message⟩)

private def blockingHeadings : Array String := #[
  "## Missing IR Declarations",
  "## Missing Native Extern Registrations",
  "## Unsupported Init Globals",
  "## Package Diagnostics"
]

/-- Extract a concise one-line summary from `prepareWidgetPackage`'s report so
blocking diagnostics do not dump multi-section Markdown into `.lean-run-output`. -/
private def summarizePackageError (declaration error : String) : String :=
  let trimmed := error.trimAscii.toString
  if !trimmed.startsWith "# Generated IR Package Report" then
    s!"Cannot prepare {declaration}: {trimmed}"
  else
    let lines := trimmed.splitOn "\n"
    let rec findIssue (sectionName? : Option String) : List String → Option String
      | [] => none
      | line :: rest =>
        if line.startsWith "## " then
          let next := if blockingHeadings.contains line then some (line.drop 3).toString else none
          findIssue next rest
        else
          match sectionName? with
          | some sec =>
            if line.startsWith "- " then some s!"{sec}: {(line.drop 2).toString}"
            else findIssue sectionName? rest
          | none => findIssue none rest
    match findIssue none lines with
    | some issue => s!"Cannot prepare {declaration}: {issue}"
    | none => s!"Cannot prepare {declaration}: blocking VIR package diagnostics"

/-- Pure-IO admission and package preparation for one Run entry in a captured `Page`.
Factored out of the RPC handler so native tests can exercise every admission branch
directly without launching an LSP server. -/
def prepareProgram (page : Page) (document declaration : String)
    (onCheckpoint : IO (Except RequestError Unit) := pure (.ok ())) :
    IO (Except RequestError ProgramReply) :=
  (show ExceptT RequestError IO ProgramReply from do
    let entries ← liftInvalid <| experiments Block.leanRun.decode? page.document
    let matching := entries.filter fun entry =>
      entry.program == document && entry.declaration == declaration
    let some entry := matching[0]?
      | throw ⟨.invalidParams, "The selected page has no such Run entry"⟩
    for other in matching do
      unless other.callable == entry.callable && other.form.sameContract entry.form do
        throw ⟨.invalidParams, s!"Conflicting Run placements for {entry.declaration} in {entry.program}"⟩
    if let .custom name := entry.form.presentation then
      throw ⟨.invalidParams, s!"Custom result presenter '{name}' is not supported in the infoview preview yet"⟩
    let expected ← liftInvalid entry.form.expectedBuiltInExport
    let root ← liftInvalid <| Vir.parseDottedName entry.callable
    unless (vir_export.getState page.env).contains root do
      throw ⟨.invalidParams, "The selected callable is not registered for Run execution"⟩
    let some decl := page.env.find? root
      | throw ⟨.invalidParams, "The selected callable is unavailable"⟩
    ExceptT.mk onCheckpoint
    -- Match `Vir.Attributes.checkVirMarker`: a `module` file may still have an
    -- open `public section` at EOF, so disable exporting while analyzing `decl`.
    let analyzed : Except String String ← liftM (m := IO) do
      let action : MetaM (Except String String) :=
        withOptions (fun _ => page.options) do
          match ← Vir.Interface.analyzeExportInterface decl.type with
          | .ok signature => pure (.ok signature.toExpectedSignatureJson)
          | .error error =>
            let reason ← (← addMessageContext error.toMessageData).toString
            pure (.error s!"Cannot prepare {entry.callable}: {reason}")
      (action.run').toIO'
        { fileName := page.meta.uri, fileMap := .ofString "" }
        { env := page.env.setExporting false }
    let rawSignature ← liftInvalid analyzed
    let actual ← liftInternal <| Lean.Json.parse rawSignature
    unless actual == expected do
      throw ⟨.invalidParams, "The selected callable no longer has the admitted Run signature"⟩
    ExceptT.mk onCheckpoint
    let (_, package) ←
      match ← liftM (m := IO) (prepareWidgetPackage page.meta.uri page.env root) with
      | .ok pkg => pure pkg
      | .error err => throw ⟨.invalidParams, summarizePackageError entry.declaration err⟩
    -- Match Lean's `#eval` execution boundary (`DeclInfo.sorryDep?`): reject
    -- compiled IR closures that depend on `sorry` or an elaboration error while
    -- allowing proof-erased `Prop` `sorry` (consistent with batch `verso-run`).
    if let some dep := package.closure.decls.findSome? fun loaded =>
        match loaded.decl with
        | .fdecl _ _ _ _ info => info.sorryDep?
        | .extern .. => none then
      let detail :=
        if dep == root || dep.toString == entry.declaration then
          "its implementation contains sorry or an elaboration error"
        else
          s!"its implementation depends on sorry or an elaboration error in {dep}"
      throw ⟨.invalidParams, s!"Cannot run {entry.declaration}: {detail}"⟩
    ExceptT.mk onCheckpoint
    let bytes ← liftInternal <| Vir.GeneratePackage.emitPackage package.closure package.manifest
    ExceptT.mk onCheckpoint
    let encoded := base64Encode bytes
    ExceptT.mk onCheckpoint
    return {
      uri := page.meta.uri
      version := page.meta.version
      callable := entry.callable
      expectedExport := expected
      packageBase64 := encoded }).run

/-- Pure preparation of the shared built-in `VersoLeanRunPresenter` package set
and compiler-derived DOM contracts for `html`, `sequence`, and `automaton` views. -/
def preparePresenterBundle : Except RequestError PresenterBundleReply :=
  (show Except String PresenterBundleReply from do
    let packageSet ← VersoLeanRunPresenterResources.packageSetBytes
    let htmlExpected ← VersoLeanRunPresenterResources.expectedHtml
    let sequenceExpected ← VersoLeanRunPresenterResources.expectedMount
    let automatonExpected ← VersoLeanRunPresenterResources.expectedAutomaton
    let automatonCommitExpected ← VersoLeanRunPresenterResources.expectedAutomatonCommit
    return {
      packageSetBase64 := packageSet.map base64Encode
      html := {
        declaration := VersoLeanRunPresenterResources.htmlDeclaration
        expectedExport := htmlExpected }
      sequence := {
        declaration := VersoLeanRunPresenterResources.sequenceDeclaration
        expectedExport := sequenceExpected }
      automaton := {
        declaration := VersoLeanRunPresenterResources.automatonDeclaration
        expectedExport := automatonExpected
        commitDeclaration := some VersoLeanRunPresenterResources.automatonCommitDeclaration
        commitExpectedExport := some automatonCommitExpected } }).mapError
    fun message => ⟨.internalError, message⟩

/-- Resolve an admitted built-in Run entry (scalar, `Html`, `SequenceView`, or
`AutomatonView`) in the exact captured page. Admission is per-entry: unrelated
diagnostics elsewhere in the page do not block a sound declaration, while entries
whose compiled IR closure has missing IR/externs or `sorryDep?` are rejected.
The browser never selects an arbitrary compiler root or supplies the expected signature. -/
@[server_rpc_method]
def program (params : ProgramParams) : RequestM (RequestTask ProgramReply) :=
  RequestM.asTask do
    let page := params.snapshotRef.val
    requireMatchingVersion page
    let ctx ← read
    let check : IO (Except RequestError Unit) :=
      EIO.toBaseIO ((requireMatchingVersion page).run ctx)
    match ← prepareProgram page params.document params.declaration check with
    | .ok reply => pure reply
    | .error err => throw err

/-- Supply the built-in `VersoLeanRunPresenter` `.irpkg` set and compiler-derived
DOM contracts for `html`, `sequence`, and `automaton` views inside the infoview. -/
@[server_rpc_method]
def presenter (_params : PresenterParams) : RequestM (RequestTask PresenterBundleReply) :=
  RequestM.asTask do
    checkCancelled
    match preparePresenterBundle with
    | .ok reply => pure reply
    | .error err => throw err

end VersoLeanRun.Cast.Server
