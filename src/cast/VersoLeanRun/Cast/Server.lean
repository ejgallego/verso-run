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

private def liftInvalid (result : Except String α) : Except RequestError α :=
  result.mapError fun message => ⟨.invalidParams, message⟩

private def liftInternal (result : Except String α) : Except RequestError α :=
  result.mapError fun message => ⟨.internalError, message⟩

/-- Pure-IO admission and package preparation for one Run entry in a captured `Page`.
Factored out of the RPC handler so native tests can exercise every admission branch
directly without launching an LSP server. -/
def prepareProgram (page : Page) (document declaration : String)
    (onCheckpoint : IO (Except RequestError Unit) := pure (.ok ())) :
    IO (Except RequestError ProgramReply) := do
  let check : IO (Except RequestError Unit) := onCheckpoint
  if page.hasErrors then
    return .error ⟨.invalidParams, "The selected Manual page has errors"⟩
  let entries ← match liftInvalid <| experiments Block.leanRun.decode? page.document with
    | .ok entries => pure entries
    | .error err => return .error err
  let matching := entries.filter fun entry =>
    entry.program == document && entry.declaration == declaration
  let some entry := matching[0]?
    | return .error ⟨.invalidParams, "The selected page has no such Run entry"⟩
  for other in matching do
    unless other.callable == entry.callable && other.form.sameContract entry.form do
      return .error ⟨.invalidParams, s!"Conflicting Run placements for {entry.declaration} in {entry.program}"⟩
  unless entry.form.presentation == .text do
    return .error ⟨.invalidParams, "Only scalar Run examples are supported in the infoview preview yet"⟩
  let expected ← match liftInvalid entry.form.expectedBuiltInExport with
    | .ok expected => pure expected
    | .error err => return .error err
  let root ← match liftInvalid <| Vir.parseDottedName entry.callable with
    | .ok root => pure root
    | .error err => return .error err
  unless (vir_export.getState page.env).contains root do
    return .error ⟨.invalidParams, "The selected callable is not registered for Run execution"⟩
  let some decl := page.env.find? root
    | return .error ⟨.invalidParams, "The selected callable is unavailable"⟩
  if let .error err := ← check then return .error err
  let analyzed : Except String String ← do
    let action : MetaM (Except String String) :=
      withOptions (fun _ => page.options) do
        match ← Vir.Interface.analyzeExportInterface decl.type with
        | .ok signature => pure (.ok signature.toExpectedSignatureJson)
        | .error error =>
          let reason ← (← addMessageContext error.toMessageData).toString
          pure (.error s!"Cannot prepare {entry.callable}: {reason}")
    (action.run').toIO' { fileName := page.meta.uri, fileMap := .ofString "" } { env := page.env }
  let rawSignature ← match liftInvalid analyzed with
    | .ok raw => pure raw
    | .error err => return .error err
  let actual ← match liftInternal <| Lean.Json.parse rawSignature with
    | .ok actual => pure actual
    | .error err => return .error err
  unless actual == expected do
    return .error ⟨.invalidParams, "The selected callable no longer has the admitted Run signature"⟩
  if let .error err := ← check then return .error err
  let (_, package) ← match liftInternal (← prepareWidgetPackage page.meta.uri page.env root) with
    | .ok pkg => pure pkg
    | .error err => return .error err
  if let .error err := ← check then return .error err
  let bytes ← match liftInternal <| Vir.GeneratePackage.emitPackage package.closure package.manifest with
    | .ok bytes => pure bytes
    | .error err => return .error err
  if let .error err := ← check then return .error err
  let encoded := base64Encode bytes
  if let .error err := ← check then return .error err
  return .ok {
    uri := page.meta.uri
    version := page.meta.version
    callable := entry.callable
    expectedExport := expected
    packageBase64 := encoded }

/-- Resolve an admitted scalar Run entry in the exact captured page. The browser
never selects an arbitrary compiler root or supplies the expected signature. -/
@[server_rpc_method]
def program (params : ProgramParams) : RequestM (RequestTask ProgramReply) :=
  RequestM.asTask do
    let page := params.snapshotRef.val
    requireErrorFree page
    let ctx ← read
    let check : IO (Except RequestError Unit) :=
      EIO.toBaseIO ((requireMatchingVersion page).run ctx)
    match ← prepareProgram page params.document params.declaration check with
    | .ok reply => pure reply
    | .error err => throw err

end VersoLeanRun.Cast.Server
