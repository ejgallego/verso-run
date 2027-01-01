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
public meta import VersoLeanRun.PlaybackAssets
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

structure PlaybackParams where
  deriving RpcEncodable

structure PlaybackReply where
  expectedExports : Json
  packagesBase64 : Array String
  deriving RpcEncodable

/-- Pure preparation for the trusted playback controller package set. -/
def preparePlayback : Except String PlaybackReply := do
  let packagesBase64 := (← VersoLeanRun.playbackPackages).map base64Encode
  return { expectedExports := ← VersoLeanRun.playbackExports, packagesBase64 }

private def liftInvalid (result : Except String α) : ExceptT RequestError IO α :=
  ExceptT.mk <| pure (result.mapError fun message => ⟨.invalidParams, message⟩)

private def liftInternal (result : Except String α) : ExceptT RequestError IO α :=
  ExceptT.mk <| pure (result.mapError fun message => ⟨.internalError, message⟩)

/-- Show the first typed blocker in the placement. Keep the full report for tooling. -/
private def summarizePackageError (declaration : String) (error : WidgetPackagePreparationError) : String :=
  let reason := match error.diagnostics[0]? with
    | some (.snapshotPreparationError message) => message
    | some (.missingDeclaration dep) => s!"Missing IR Declarations: `{dep.name}`{dep.pathSuffix}"
    | some (.missingNativeExtern dep) =>
      s!"Missing Native Extern Registrations: `{dep.name}`{dep.toClosureDependency.pathSuffix}"
    | some (.unsupportedInitGlobal dep) => s!"Unsupported Init Globals: `{dep.name}`{dep.pathSuffix}"
    | some (.packageDiagnostic diag) => s!"{diag.name} ({diag.source}): {diag.reason}"
    | none => "blocking VIR package diagnostics"
  s!"Cannot prepare {declaration}: {reason.replace "\n" " "}"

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
    let expected ← liftInvalid <| entry.form.expectedSignature fun name =>
      .error s!"Custom result presenter '{name}' is not supported in the infoview preview yet"
    let root ← liftInvalid <| Vir.parseDottedName entry.callable
    unless (vir_export.getState page.env).contains root do
      throw ⟨.invalidParams, "The selected callable is not registered for Run execution"⟩
    let some decl := page.env.find? root
      | throw ⟨.invalidParams, "The selected callable is unavailable"⟩
    ExceptT.mk onCheckpoint
    -- Match `Vir.Attributes.checkVirMarker`: a `module` file may still have an
    -- open `public section` at EOF, so disable exporting while analyzing `decl`.
    let analyzed : Except String Vir.Interface.ClassifiedSignature ← liftM (m := IO) do
      let action : MetaM (Except String Vir.Interface.ClassifiedSignature) :=
        withOptions (fun _ => page.options) do
          match ← Vir.Interface.analyzeExportInterface decl.type with
          | .ok signature => pure (.ok signature)
          | .error error =>
            let reason ← (← addMessageContext error.toMessageData).toString
            pure (.error s!"Cannot prepare {entry.callable}: {reason}")
      (action.run').toIO'
        { fileName := page.meta.uri, fileMap := .ofString "" }
        { env := page.env.setExporting false }
    unless expected.matches (← liftInvalid analyzed) do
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
      expectedExport := ← liftInternal <| Json.parse expected.toJson
      packageBase64 := encoded }).run

private def programForPage (page : Page) (document declaration : String) : RequestM ProgramReply := do
  requireMatchingVersion page
  let ctx ← read
  let check : IO (Except RequestError Unit) :=
    EIO.toBaseIO ((requireMatchingVersion page).run ctx)
  match ← prepareProgram page document declaration check with
  | .ok reply => pure reply
  | .error err => throw err

/-- Resolve an admitted built-in Run entry (scalar, `Html`, `SequenceView`,
`AutomatonView`, `RuntimeM (DisplayView α)`, `CanvasView`, or `Scene3DView`) in the exact captured page. Admission is
per-entry: unrelated diagnostics elsewhere in the page do not block a sound
declaration, while entries whose compiled IR closure has missing IR/externs or
`sorryDep?` are rejected. The browser never selects an arbitrary compiler root
or supplies the expected signature. -/
@[server_rpc_method]
def program (params : ProgramParams) : RequestM (RequestTask ProgramReply) :=
  RequestM.asTask <| programForPage params.snapshotRef.val params.document params.declaration

structure ProgramAtVersionParams where
  expectedVersion : Nat
  document : String
  declaration : String
  deriving ToJson, FromJson

/-- Resolve an admitted built-in Run entry for the current document at an exact
expected document version, without requiring the caller to hold a
`VersoCast.Manual.Preview.Server.Page` RPC reference. Intended for combined
Manual panels (such as `verso-blueprint`) that fetch their own checked document
snapshot. -/
@[server_rpc_method]
def programAtVersion (params : ProgramAtVersionParams) : RequestM (RequestTask ProgramReply) :=
  withPage (expectedVersion? := some params.expectedVersion) fun page =>
    programForPage page params.document params.declaration

/-- Serve the trusted Lean playback controller on demand for live views. -/
@[server_rpc_method]
def playback (_ : PlaybackParams) : RequestM (RequestTask PlaybackReply) :=
  RequestM.asTask do
    match preparePlayback with
    | .ok reply => pure reply
    | .error message => throw ⟨.internalError, message⟩

end VersoLeanRun.Cast.Server
