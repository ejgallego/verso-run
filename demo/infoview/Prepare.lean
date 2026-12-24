/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/
import Lean.Data.Json
import Vir.Resources.Runtime
import Vir.Resources.Validate
import VersoLeanRun.PlaybackAssets

-- The webview opens programs from bytes. Preserve VIR's package order
-- and the same independently derived signatures used by published sites.
private def playback : Except String Lean.Json := do
  let program := VersoLeanRun.playbackProgram
  program.validate.mapError reprStr
  let some index := program.entryPath? "programSet" >>= program.file?
    | throw "Missing playback package set"
  let some text := String.fromUTF8? index.bytes | throw "Invalid playback package set"
  let entries ← (← (← Lean.Json.parse text).getObjVal? "packages").getArr?
  let packages ← entries.mapM fun entry => do
    let path ← entry.getObjValAs? String "path"
    let some file := program.file? path | throw s!"Missing playback package {path}"
    pure <| Lean.toJson (file.bytes.data.map UInt8.toNat)
  return Lean.Json.mkObj [
    ("expectedExports", ← VersoLeanRun.playbackExports), ("packages", .arr packages)]

private def writeBinFileAtomic (path : System.FilePath) (bytes : ByteArray) : IO Unit := do
  let tmp : System.FilePath := s!"{path}.tmp"
  IO.FS.writeBinFile tmp bytes
  IO.FS.rename tmp path

private def writeFileAtomic (path : System.FilePath) (contents : String) : IO Unit :=
  writeBinFileAtomic path contents.toUTF8

def main (args : List String) : IO Unit := do
  let outDir : System.FilePath ← match args with
    | [] => pure ".vir"
    | [dir] => pure dir
    | _ => throw <| IO.userError "Usage: lean-run-infoview-assets [OUTPUT_DIR]"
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
  IO.FS.createDirAll outDir
  writeFileAtomic (outDir / "playback.json") (← IO.ofExcept playback).compress
  writeBinFileAtomic (outDir / "infoview.wasm") wasm.bytes
  writeFileAtomic (outDir / "infoview-runtime.json") (Lean.Json.mkObj [
    ("contentId", .str bundle.contentId), ("descriptor", descriptor)]).compress
  IO.println s!"Prepared infoview runtime {bundle.contentId}"
