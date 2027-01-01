/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/
module
public import VersoLeanRun.Cast
public import Vir.Resources.Runtime
public import Vir.Resources.Members
meta import Vir.Resources.Runtime
meta import Vir.Resources.Members
meta import Lean.Elab.Command

public section
namespace VersoLeanRun.Cast

-- The runtime pack has already passed Lake's inventory checks. Check the
-- compiler and the widget payload when compiling this module.
run_cmd do
  let bundle := Vir.Resources.Runtime.bundle
  unless bundle.descriptor.compatibility.leanRevision == Lean.githash do
    throwError "The infoview runtime does not match the selected Lean compiler"
  if let .error err := bundle.runtimePayload then
    throwError "Invalid VIR infoview runtime bundle: {err}"

/-- Canonical runtime manifest from the same locked bundle as the editor RPC. -/
def runtimeManifest : Lean.Json :=
  match Vir.Resources.Runtime.bundle.runtimePayload with
  | .ok payload => Lean.Json.mkObj [
      ("contentId", .str payload.contentId), ("descriptor", payload.descriptor)]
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
  runRuntimeManifest := if wasmPath.isEmpty then none else some runtimeManifest

/-- Standard panel widget props backed by VIR's embedded runtime (`Lean.Vir.Infoview.readRuntime`). -/
def widgetProps : Props :=
  widgetPropsWith

end VersoLeanRun.Cast
