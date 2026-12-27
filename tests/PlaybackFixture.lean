/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
-/
import Vir.Resources.Runtime
import Vir.Resources.Members
import VersoLeanRun.PlaybackAssets

-- Exercise the real controller in Node without preparing a Cast editor project.
def main (args : List String) : IO Unit := do
  let [dir] := args | throw <| IO.userError "Expected a fixture directory"
  let output : System.FilePath := dir
  let runtime ← IO.ofExcept Vir.Resources.Runtime.bundle.runtimePayload
  let packages ← IO.ofExcept VersoLeanRun.playbackPackages
  let fixture := Lean.Json.mkObj [
    ("contentId", .str runtime.contentId),
    ("descriptor", runtime.descriptor),
    ("expectedExports", ← IO.ofExcept VersoLeanRun.playbackExports),
    ("packages", Lean.toJson (packages.map fun bytes => bytes.data.map UInt8.toNat))]
  IO.FS.createDirAll output
  IO.FS.writeBinFile (output / "runtime.wasm") runtime.wasm.bytes
  IO.FS.writeFile (output / "playback.json") fixture.compress
