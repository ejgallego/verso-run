/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/
import Vir.Resources.Runtime
import Vir.Resources.Validate

def main (args : List String) : IO Unit := do
  let [output] := args | throw <| IO.userError "Usage: lean-run-infoview-assets WASM_PATH"
  let bundle := Vir.Resources.Runtime.bundle
  IO.ofExcept (bundle.validate.mapError reprStr)
  unless bundle.descriptor.compatibility.leanRevision == Lean.githash do
    throw <| IO.userError "The infoview runtime does not match the selected Lean compiler"
  let some wasm := bundle.entryPath? "wasm" >>= bundle.file?
    | throw <| IO.userError "The selected runtime has no Wasm payload"
  let path : System.FilePath := output
  if let some dir := path.parent then IO.FS.createDirAll dir
  let tmp : System.FilePath := s!"{path}.tmp"
  IO.FS.writeBinFile tmp wasm.bytes
  IO.FS.rename tmp path
