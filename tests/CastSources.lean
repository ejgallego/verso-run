/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/
module
public import VersoCast.Manual.Codec
public import CastEditorFixture
public import CastMathDoc
public import CastRichFixture
public import VersoLeanRun.Collect
public import VersoManual.ExternalLean
public import Verso.Code.External.Config
public import Verso.Code.Highlighted
public meta import CastEditorFixture
public meta import CastMathDoc
public meta import CastRichFixture
public meta import VersoLeanRun.Cast.Server
public meta import Vir.Infoview.Package
public meta import Lean.Elab.Command
public import Vir.Attributes
import Vir.Resources.Runtime
import Vir.Resources.Members

open Lean Lean.Elab.Command Lean.Vir.Infoview Verso Genre Manual VersoLeanRun

@[vir_export]
public def proofErasedSorryEntry (x : String) : String :=
  have _ : True := sorry
  x

@[vir_export]
public def displayEntry (input : String) : Lean.Vir.RuntimeM (DisplayView String) :=
  let model : Display Nat Nat Lean.Html := {
    initial := 0, update := fun _ n => n, next := fun _ => .idle
    observe := fun n => { label := input, content := Lean.Html.text (toString n) } }
  Preview.renderDisplay (model.slider { label := input, max := 10, value := 5 } id)

-- Only the effect differs. Admission must reject this declaration before packaging.
public axiom pureDisplayEntry : String → DisplayView String

private def computationalSorryHelper (x : String) : String :=
  if x.isEmpty then sorry else x

public def computationalSorryEntry (x : String) : String :=
  computationalSorryHelper x

@[implemented_by computationalSorryHelper]
public def implSorryEntry (x : String) : String := x

private partial def externalBlocks (node : Verso.Doc.Block Verso.Genre.Manual) :
    Array Verso.Genre.Manual.Block :=
  match node with
  | .other container children =>
    let own : Array Verso.Genre.Manual.Block :=
      if container.name == `Verso.Genre.Manual.Block.lean then #[container] else #[]
    children.foldl (fun found child => found ++ externalBlocks child) own
  | .concat children => children.foldl (fun found child => found ++ externalBlocks child) #[]
  | _ => #[]

private meta def emitWidgetPackage (source : String) (env : Environment) (root : Name)
    (path : System.FilePath) : CommandElabM Unit := do
  let (_, package) ← match ← liftIO <| prepareWidgetPackage source env root with
    | .ok package => pure package
    | .error error => throwError "Cannot prepare {root}: {error.report}"
  let bytes ← match Vir.GeneratePackage.emitPackage package.closure package.manifest with
    | .ok bytes => pure bytes
    | .error error => throwError "Cannot emit {root}: {error}"
  liftIO <| IO.FS.writeBinFile path bytes
  logInfo m!"PASS compiled {root} ({bytes.size} bytes)"

private meta def expectAdmissionError (label : String)
    (result : Except Lean.Server.RequestError VersoLeanRun.Cast.Server.ProgramReply)
    (expectedCode : Lean.JsonRpc.ErrorCode) (needle : String) : CommandElabM Unit := do
  match result with
  | .ok _ => throwError "Expected admission failure for {label}, but prepareProgram succeeded"
  | .error err =>
    unless err.code == expectedCode do
      throwError "Unexpected error code for {label}: got {toJson err.code}, expected {toJson expectedCode} ({err.message})"
    unless (err.message.splitOn needle).length > 1 do
      throwError "Unexpected error message for {label}: expected '{needle}' in '{err.message}'"

private meta def mkRunBlock (entry : Experiment) : Verso.Doc.Block Verso.Genre.Manual :=
  .other (VersoLeanRun.Block.leanRun entry) #[]

private meta def mkDocWith (blocks : Array (Verso.Doc.Block Verso.Genre.Manual)) :
    Verso.Doc.Part Verso.Genre.Manual :=
  { title := #[.text "Synthetic"], titleString := "Synthetic", metadata := none, content := blocks, subParts := #[] }

-- Exercise the RPC wire projection itself in the browser and byte-program tests.
private meta def writeContracts (page : VersoCast.Manual.Preview.Server.Page)
    (document file : String) (expected : Array (String × String)) : CommandElabM Unit := do
  let entries ← match experiments Block.leanRun.decode? page.document with
    | .ok xs => pure xs
    | .error err => throwError "{err}"
  let mut contracts := #[]
  for (decl, callable) in expected do
    let some entry := entries.find? (·.declaration == decl)
      | throwError "Missing fixture entry {decl}"
    match ← liftIO <| VersoLeanRun.Cast.Server.prepareProgram page document decl with
    | .error err => throwError "Server admission rejected valid entry {decl}: {err.message}"
    | .ok reply =>
      unless reply.uri == page.meta.uri && reply.version == page.meta.version &&
          reply.callable == callable && !reply.packageBase64.isEmpty do
        throwError "Server admission returned malformed reply for {decl}"
      contracts := contracts.push <| Json.mkObj [
        ("description", entry.browserDescription), ("expectedExport", reply.expectedExport)]
  liftIO <| IO.FS.writeFile ("_out/cast-placement/" ++ file) (Json.arr contracts).compress

-- Emit compiled VIR packages for the Cast view and real inline/anchor/Stop callables,
-- and exercise every admission branch of `VersoLeanRun.Cast.Server.prepareProgram`.
run_cmd do
  liftIO <| IO.FS.createDirAll "_out/cast-placement"
  liftIO <| IO.FS.createDirAll "_out/cast-math"
  let env ← getEnv
  emitWidgetPackage "tests/CastSources.lean" env `VersoLeanRun.Cast.View "_out/cast-placement/view.irpkg"
  liftIO <| IO.FS.writeBinFile "_out/cast-math/view.irpkg"
    (← IO.FS.readBinFile "_out/cast-placement/view.irpkg")
  emitWidgetPackage "tests/cast/CastEditorFixture.lean" env `greet "_out/cast-placement/greet.irpkg"
  emitWidgetPackage "tests/cast/CastEditorFixture.lean" env `CastEditorFixture.LeanRunInfoview.double.leanRun "_out/cast-placement/double.irpkg"
  emitWidgetPackage "tests/cast/CastEditorFixture.lean" env `count "_out/cast-placement/count.irpkg"
  emitWidgetPackage "tests/cast/CastRichFixture.lean" env `CastRichFixture.htmlCard.leanRun "_out/cast-placement/htmlCard.irpkg"
  emitWidgetPackage "tests/cast/CastRichFixture.lean" env `CastRichFixture.chainDiagram.leanRun "_out/cast-placement/chainDiagram.irpkg"
  emitWidgetPackage "tests/cast/CastRichFixture.lean" env `CastRichFixture.LeanRunSequence.Examples.stackView.leanRun "_out/cast-placement/stackView.irpkg"
  emitWidgetPackage "tests/cast/CastRichFixture.lean" env `CastRichFixture.LeanRunSequence.Life.lifeView.leanRun "_out/cast-placement/lifeView.irpkg"
  emitWidgetPackage "tests/cast/CastRichFixture.lean" env `CastRichFixture.LeanRunRendered.Examples.gradientCanvas.leanRun "_out/cast-placement/gradientCanvas.irpkg"
  emitWidgetPackage "tests/cast/CastRichFixture.lean" env `CastRichFixture.LeanRunRendered.Examples.torusScene.leanRun "_out/cast-placement/torusScene.irpkg"

  let doc := %doc CastEditorFixture
  let metaInfo : Lean.Server.DocumentMeta := {
    uri := "file:///CastEditorFixture.lean"
    mod := `CastEditorFixture
    version := 7
    text := .ofString ""
    dependencyBuildMode := .never
  }
  let basePage : VersoCast.Manual.Preview.Server.Page := {
    «meta» := metaInfo
    env := env
    options := {}
    document := doc
    hasErrors := false
  }
  -- 1. Happy path: inline and anchored entries prepare cleanly.
  writeContracts basePage "CastEditorFixture" "contracts.json" #[
    ("greet", "greet"),
    ("LeanRunInfoview.double", "CastEditorFixture.LeanRunInfoview.double.leanRun"),
    ("count", "count")]
  -- 2. Valid single-line + multiline placements of the same String entry succeed.
  let entries ← match experiments Block.leanRun.decode? doc with
    | .ok xs => pure xs
    | .error err => throwError "{err}"
  let some greetEntry := entries.find? (·.declaration == "greet")
    | throwError "Missing greet entry in CastEditorFixture"
  let multilineGreet := { greetEntry with form := ⟨.string .multiline, .text⟩ }
  let pairPage := { basePage with document := mkDocWith #[mkRunBlock greetEntry, mkRunBlock multilineGreet] }
  match ← liftIO <| VersoLeanRun.Cast.Server.prepareProgram pairPage "CastEditorFixture" "greet" with
  | .error err => throwError "Single-line + multiline String placements were wrongly rejected: {err.message}"
  | .ok _ => pure ()
  -- 3a. Per-entry soundness: real elaboration error in a sibling command sets
  -- `hasErrors := true` without blocking a sound entry in the same environment.
  let savedMessages := (← get).messages
  modify fun s => { s with messages := {} }
  let brokenStx ← match Lean.Parser.runParserCategory (← getEnv) `command
      "public def brokenSibling (x : String) : String := 123" with
    | .ok stx => pure stx
    | .error err => throwError "Failed to parse brokenSibling test command: {err}"
  elabCommand brokenStx
  let brokenMessages := (← get).messages
  let envAfterError ← getEnv
  modify fun s => { s with messages := savedMessages }
  let realHasErrors := brokenMessages.hasErrors
  unless realHasErrors do
    throwError "Expected brokenSibling elaboration to record a real Lean error"
  let errorPage := { basePage with env := envAfterError, hasErrors := realHasErrors }
  match ← liftIO <| VersoLeanRun.Cast.Server.prepareProgram errorPage "CastEditorFixture" "greet" with
  | .error err => throwError "Sound entry on a page with a real sibling error was wrongly rejected: {err.message}"
  | .ok reply =>
    unless reply.callable == "greet" && !reply.packageBase64.isEmpty do
      throwError "Sound entry on a page with a real sibling error returned malformed reply"
  -- 3b. Proof-erased `Prop` `sorry` is allowed (matches `#eval` and batch `verso-run`).
  let proofErased := { greetEntry with declaration := "proofErasedSorryEntry", callable := "proofErasedSorryEntry" }
  match ← liftIO <| VersoLeanRun.Cast.Server.prepareProgram
      { basePage with document := mkDocWith #[mkRunBlock proofErased] }
      "CastEditorFixture" "proofErasedSorryEntry" with
  | .error err => throwError "Proof-erased sorry entry was wrongly rejected: {err.message}"
  | .ok reply =>
    unless reply.callable == "proofErasedSorryEntry" && !reply.packageBase64.isEmpty do
      throwError "Proof-erased sorry entry returned malformed reply"
  -- 3c. Broken sibling / computational `sorry` (registered into `vir_export` to reach
  -- `prepareWidgetPackage` / `sorryDep?`) is rejected cleanly with `.invalidParams`
  -- and a concise one-line message (never raw multi-section Markdown).
  let envWithMarkedBroken :=
    #[`brokenSibling, `computationalSorryEntry, `implSorryEntry].foldl
      (fun env name => vir_export.modifyState env fun s => s.push name)
      envAfterError
  for (label, declName, needle) in #[
      ("brokenSibling", "brokenSibling", "Missing IR Declarations: `sorryAx`"),
      ("computationalSorryEntry", "computationalSorryEntry", "Missing IR Declarations: `sorryAx`"),
      ("implSorryEntry", "implSorryEntry", "Missing IR Declarations: `implSorryEntry`")] do
    let badEntry := { greetEntry with declaration := declName, callable := declName }
    let res ← liftIO <| VersoLeanRun.Cast.Server.prepareProgram
      { errorPage with env := envWithMarkedBroken, document := mkDocWith #[mkRunBlock badEntry] }
      "CastEditorFixture" declName
    match res with
    | .ok _ => throwError "Expected per-entry refusal for {label}, but prepareProgram succeeded"
    | .error err =>
      unless err.code == .invalidParams do
        throwError "Expected invalidParams for {label}, got {toJson err.code}: {err.message}"
      unless (err.message.splitOn "\n").length == 1 do
        throwError "Expected concise one-line refusal for {label}, got multi-line: {err.message}"
      unless (err.message.splitOn needle).length > 1 do
        throwError "Unexpected refusal message for {label}: expected '{needle}' in '{err.message}'"
  -- 4. Missing entry rejected.
  expectAdmissionError "missing entry"
    (← liftIO <| VersoLeanRun.Cast.Server.prepareProgram basePage "CastEditorFixture" "noSuchDecl")
    .invalidParams "no such Run entry"
  -- 5. Conflicting duplicate placements (distinct callable or distinct scalar contract) rejected.
  let conflictCallable := { greetEntry with callable := "count" }
  expectAdmissionError "conflicting callable"
    (← liftIO <| VersoLeanRun.Cast.Server.prepareProgram
      { basePage with document := mkDocWith #[mkRunBlock greetEntry, mkRunBlock conflictCallable] }
      "CastEditorFixture" "greet")
    .invalidParams "Conflicting Run placements"
  let conflictForm := { greetEntry with form := ⟨.nat, .text⟩ }
  expectAdmissionError "conflicting form"
    (← liftIO <| VersoLeanRun.Cast.Server.prepareProgram
      { basePage with document := mkDocWith #[mkRunBlock greetEntry, mkRunBlock conflictForm] }
      "CastEditorFixture" "greet")
    .invalidParams "Conflicting Run placements"
  -- 6. Custom result presenter rejected up front; built-in rich views admitted.
  let customEntry := { greetEntry with form := ⟨.string .line, .custom "CustomWidget"⟩ }
  expectAdmissionError "custom presentation"
    (← liftIO <| VersoLeanRun.Cast.Server.prepareProgram
      { basePage with document := mkDocWith #[mkRunBlock customEntry] }
      "CastEditorFixture" "greet")
    .invalidParams "Custom result presenter"
  let richPage : VersoCast.Manual.Preview.Server.Page := {
    «meta» := { metaInfo with uri := "file:///CastRichFixture.lean", mod := `CastRichFixture }
    env := env
    options := {}
    document := %doc CastRichFixture
    hasErrors := false
  }
  writeContracts richPage "CastRichFixture" "rich-contracts.json" #[
    ("htmlCard", "CastRichFixture.htmlCard.leanRun"),
    ("chainDiagram", "CastRichFixture.chainDiagram.leanRun"),
    ("LeanRunSequence.Examples.stackView", "CastRichFixture.LeanRunSequence.Examples.stackView.leanRun"),
    ("LeanRunSequence.Life.lifeView", "CastRichFixture.LeanRunSequence.Life.lifeView.leanRun"),
    ("LeanRunRendered.Examples.gradientCanvas", "CastRichFixture.LeanRunRendered.Examples.gradientCanvas.leanRun"),
    ("LeanRunRendered.Examples.torusScene", "CastRichFixture.LeanRunRendered.Examples.torusScene.leanRun")]
  let displayEntryFor (name : String) := { greetEntry with
    declaration := name, callable := name, form := ⟨.string .line, .display .html⟩ }
  let displayPage := { basePage with
    document := mkDocWith #[mkRunBlock (displayEntryFor "displayEntry"),
      mkRunBlock (displayEntryFor "pureDisplayEntry")] }
  match ← liftIO <| VersoLeanRun.Cast.Server.prepareProgram displayPage "CastEditorFixture" "displayEntry" with
  | .error err => throwError "Display admission failed: {err.message}"
  | .ok reply =>
    let .ok "runtime" := reply.expectedExport.getObjValAs? String "effect" |
      throwError "Missing runtime effect for Display"
  let testEnv := vir_export.modifyState env fun s => s.push `pureDisplayEntry
  expectAdmissionError "Display effect mismatch"
    (← liftIO <| VersoLeanRun.Cast.Server.prepareProgram
      { displayPage with env := testEnv } "CastEditorFixture" "pureDisplayEntry")
    .invalidParams "no longer has the admitted Run signature"
  -- 7. Unregistered callable rejected.
  let unregistered := { greetEntry with callable := "Nat.succ" }
  expectAdmissionError "unregistered vir_export"
    (← liftIO <| VersoLeanRun.Cast.Server.prepareProgram
      { basePage with document := mkDocWith #[mkRunBlock unregistered] }
      "CastEditorFixture" "greet")
    .invalidParams "not registered"
  -- 8. Signature mismatch rejected.
  let wrongSig := { greetEntry with form := ⟨.nat, .text⟩ }
  expectAdmissionError "signature mismatch"
    (← liftIO <| VersoLeanRun.Cast.Server.prepareProgram
      { basePage with document := mkDocWith #[mkRunBlock wrongSig] }
      "CastEditorFixture" "greet")
    .invalidParams "no longer has the admitted Run signature"
  -- 9. Cancellation checkpoint aborts cleanly with contentModified (.fileChanged).
  expectAdmissionError "checkpoint cancellation"
    (← liftIO <| VersoLeanRun.Cast.Server.prepareProgram basePage "CastEditorFixture" "greet"
      (onCheckpoint := pure (.error Lean.Server.RequestError.fileChanged)))
    .contentModified "File changed"
  -- 10. Trusted playback RPC payload prepares cleanly and serializes as expected.
  match VersoLeanRun.Cast.Server.preparePlayback with
  | .error err => throwError "preparePlayback failed: {err}"
  | .ok reply =>
    unless !reply.packagesBase64.isEmpty do
      throwError "preparePlayback returned empty packagesBase64"
    let json := Lean.Json.mkObj [
      ("expectedExports", reply.expectedExports),
      ("packagesBase64", Lean.toJson reply.packagesBase64)]
    liftIO <| IO.FS.writeFile "_out/cast-placement/playback.json" json.compress
  logInfo m!"PASS VersoLeanRun.Cast.Server.prepareProgram admission suite including Display effects + preparePlayback"

#eval show IO Unit from do
  IO.FS.createDirAll "_out/cast-placement"
  IO.FS.createDirAll "_out/cast-math"
  -- Resolve the actual widget-module import locally for the production linkage test.
  let shell := Lean.Vir.Infoview.widget
  let specifier := "widget_module:hash," ++ toString shell.javascriptHash.val
  let widget := VersoLeanRun.Cast.widget.javascript
  let panel := Lean.Vir.Infoview.embeddedWidget
  let panelId := "widget_module:hash," ++ toString panel.javascriptHash.val
  unless widget.contains specifier && widget.contains panelId && panel.javascript.contains specifier do
    throw <| IO.userError "Cast must link the embedded panel and the original VIR loaders"
  IO.FS.writeFile "_out/cast-placement/vir-shell.mjs" shell.javascript
  IO.FS.writeFile "_out/cast-placement/vir-panel.mjs" (panel.javascript.replace specifier "./vir-shell.mjs")
  IO.FS.writeFile "_out/cast-placement/run-widget.mjs"
    ((widget.replace specifier "./vir-shell.mjs").replace panelId "./vir-panel.mjs")
  let part := %doc CastEditorFixture
  let entries ← IO.ofExcept <| experiments Block.leanRun.decode? part
  unless entries.size == 4 do
    throw <| IO.userError s!"Expected 4 Run entries in CastEditorFixture, found {entries.size}"
  let blocks := part.content.flatMap externalBlocks
  unless blocks.size == 4 do
    throw <| IO.userError s!"Expected 4 external source blocks in CastEditorFixture, found {blocks.size}"
  let mut namedBlocks := 0
  for block in blocks do
    let .arr #[config, highlighted, names] := block.data
      | throw <| IO.userError "Expected the producer's flat external-source payload"
    discard <| IO.ofExcept <| Lean.fromJson? (α := Verso.Code.External.CodeConfig) config
    discard <| IO.ofExcept <| Lean.fromJson? (α := SubVerso.Highlighting.Highlighted) highlighted
    let .arr names := names | throw <| IO.userError "Expected producer names"
    if !names.isEmpty then namedBlocks := namedBlocks + 1
  unless namedBlocks == 3 do
    throw <| IO.userError s!"Expected 3 highlighted producer blocks (inline greet, anchor double, inline count), found {namedBlocks}"
  IO.FS.writeFile "_out/cast-placement/document.json" (VersoCast.Manual.Codec.documentValue part).compress
  let richPart := %doc CastRichFixture
  let richEntries ← IO.ofExcept <| experiments Block.leanRun.decode? richPart
  unless richEntries.size == 6 do
    throw <| IO.userError s!"Expected 6 Run entries in CastRichFixture, found {richEntries.size}"
  IO.FS.writeFile "_out/cast-placement/rich-document.json" (VersoCast.Manual.Codec.documentValue richPart).compress
  IO.FS.writeFile "_out/cast-math/document.json" (VersoCast.Manual.Codec.documentValue (%doc CastMathDoc)).compress
  let runtime ← IO.ofExcept Vir.Resources.Runtime.bundle.runtimePayload
  IO.FS.writeBinFile "_out/cast-placement/runtime.wasm" runtime.wasm.bytes
  IO.FS.writeBinFile "_out/cast-math/runtime.wasm" runtime.wasm.bytes
  unless VersoLeanRun.Cast.widgetProps.runRuntimeManifest.isNone do
    throw <| IO.userError "Embedded props should only carry the expected runtime ID"
  let asset := VersoLeanRun.Cast.widgetPropsWith ".vir/infoview.wasm"
  let some manifest := asset.runRuntimeManifest
    | throw <| IO.userError "Staged Wasm assets need an independent manifest"
  unless (← IO.ofExcept (manifest.getObjValAs? String "contentId")) ==
      VersoLeanRun.Cast.widgetProps.expectedRuntimeContentId do
    throw <| IO.userError "Cast runtime manifest and expected content ID disagree"
  IO.FS.writeFile "_out/cast-placement/runtime.json" manifest.compress
  unless (VersoLeanRun.Cast.runtimeManifest.getObjVal? "descriptor").toOption != some .null do
    throw <| IO.userError "VersoLeanRun.Cast.runtimeManifest has null descriptor"
  unless VersoLeanRun.Cast.widgetProps.expectedRuntimeContentId == VersoLeanRun.Cast.expectedRuntimeContentId &&
      VersoLeanRun.Cast.expectedRuntimeContentId.length == 64 do
    throw <| IO.userError "VersoLeanRun.Cast.widgetProps.expectedRuntimeContentId is invalid"
  unless VersoLeanRun.Cast.widgetProps.wasmPath.isEmpty do
    throw <| IO.userError "VersoLeanRun.Cast.widgetProps.wasmPath should default to empty for embedded readRuntime"
  unless asset.wasmPath == ".vir/infoview.wasm" do
    throw <| IO.userError "VersoLeanRun.Cast.widgetPropsWith did not preserve explicit wasmPath"
  IO.println "PASS actual leanRun and leanRunAnchor external source layouts, contracts, and Cast.Setup manifest"
