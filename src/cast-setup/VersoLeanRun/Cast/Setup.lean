/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/
module
public import VersoLeanRun.Cast
public import Vir.Resources.Runtime
public import Vir.Resources.Validate
public import Lean.Data.Json.Parser
meta import Vir.Resources.Runtime
meta import Vir.Resources.Validate
meta import Lean.Data.Json.Parser
meta import Lean.Elab.Command

public section
namespace VersoLeanRun.Cast

/-- Validate VIR's locked runtime bundle and return its canonical manifest JSON. -/
def verifiedRuntimeManifest : Except String Lean.Json := do
  let bundle := Vir.Resources.Runtime.bundle
  bundle.validate.mapError reprStr
  unless bundle.descriptor.compatibility.leanRevision == Lean.githash do
    throw "The infoview runtime does not match the selected Lean compiler"
  let some path := bundle.entryPath? "wasm"
    | throw "The selected runtime has no Wasm role"
  let some _ := bundle.file? path
    | throw "The selected runtime has no Wasm payload"
  let some encoded := String.fromUTF8? (Vir.Resources.encodeDescriptor bundle.descriptor)
    | throw "The canonical runtime descriptor is not valid UTF-8"
  let descriptor ← Lean.Json.parse encoded
  return Lean.Json.mkObj [
    ("contentId", .str bundle.contentId),
    ("descriptor", descriptor)
  ]

-- Fail at compile time if the locked runtime bundle is invalid, mismatched with
-- the active Lean toolchain, or missing its Wasm payload/canonical descriptor.
run_cmd do
  let bundle := Vir.Resources.Runtime.bundle
  if let .error err := bundle.validate then
    throwError "Invalid VIR infoview runtime bundle: {reprStr err}"
  unless bundle.descriptor.compatibility.leanRevision == Lean.githash do
    throwError "The infoview runtime does not match the selected Lean compiler"
  let some path := bundle.entryPath? "wasm"
    | throwError "The selected runtime has no Wasm role"
  let some _ := bundle.file? path
    | throwError "The selected runtime has no Wasm payload"
  let some encoded := String.fromUTF8? (Vir.Resources.encodeDescriptor bundle.descriptor)
    | throwError "The canonical runtime descriptor is not valid UTF-8"
  if let .error err := Lean.Json.parse encoded then
    throwError "Invalid canonical runtime descriptor JSON: {err}"

/-- Canonical runtime manifest JSON derived directly from VIR's verified runtime bundle. -/
def runtimeManifest : Lean.Json :=
  match verifiedRuntimeManifest with
  | .ok json => json
  | .error err => panic! s!"Invalid VIR infoview runtime bundle: {err}"

/-- Independent expected content ID of VIR's locked runtime bundle. -/
def expectedRuntimeContentId : String :=
  Vir.Resources.Runtime.bundle.contentId

/-- Panel widget props with an optional explicit Wasm asset path and setup hint.
Leave `wasmPath` empty to serve the embedded runtime through `Lean.Vir.Infoview.readRuntime`. -/
def widgetPropsWith (wasmPath : String := "")
    (setupHint : String := "Import VersoLeanRun.Cast.Setup (which imports Vir.Infoview) and restart this file's Lean server.") :
    Props where
  wasmPath := wasmPath
  irPackage := irPackage
  setupHint := setupHint
  expectedRuntimeContentId := expectedRuntimeContentId
  runRuntimeManifest := runtimeManifest

/-- Standard panel widget props backed by VIR's embedded runtime (`Lean.Vir.Infoview.readRuntime`). -/
def widgetProps : Props :=
  widgetPropsWith ""

end VersoLeanRun.Cast
