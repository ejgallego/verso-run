/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/
import Lean.Data.Json
import Vir.Resources.Runtime
import Vir.Resources.Validate

def main : IO Unit := do
  let bundle := Vir.Resources.Runtime.bundle
  IO.ofExcept (bundle.validate.mapError reprStr)
  unless bundle.descriptor.compatibility.leanRevision == Lean.githash do
    throw <| IO.userError "The infoview runtime does not match the selected Lean compiler"
  let some path := bundle.entryPath? "wasm"
    | throw <| IO.userError "The selected runtime has no Wasm role"
  let some wasm := bundle.file? path
    | throw <| IO.userError "The selected runtime has no Wasm payload"
  let some encodedDescriptor := String.fromUTF8? (Vir.Resources.encodeDescriptor bundle.descriptor)
    | throw <| IO.userError "The canonical runtime descriptor is not valid UTF-8"
  let descriptor ← IO.ofExcept <| Lean.Json.parse encodedDescriptor
  IO.FS.createDirAll ".vir"
  IO.FS.writeBinFile ".vir/infoview.wasm" wasm.bytes
  IO.FS.writeFile ".vir/infoview-runtime.json" (Lean.Json.mkObj [
    ("contentId", .str bundle.contentId), ("descriptor", descriptor)]).compress
  IO.println s!"Prepared infoview runtime {bundle.contentId}"
