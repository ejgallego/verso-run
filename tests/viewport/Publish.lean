import Viewport
import Curve
import Vir.Resources.Assets
import Vir.Resources.Site
import VersoLeanRun.PlaybackAssets
import Vir.Compiler.Interface.Classify.Signature
import Vir.Compiler.Interface.Encode
import Lean.Elab.Term

open Lean VersoLeanRun

-- Classify the expected callable independently of the generated pack.
open Lean.Elab.Term in
elab "sessionSignature%" declaration:ident : term => do
  let info ← getConstInfo declaration.getId
  let .ok signature ← Vir.Interface.analyzeExportInterface info.type
    | throwError "Cannot classify {declaration}"
  return toExpr (info.name.toString, signature.toExpectedSignatureJson)

local instance : ToJson UInt32 := ⟨fun n => toJson n.toNat⟩
deriving instance ToJson for Display.Slider, LeanRunGate.Curve.Frequencies, Viewport.Sliders

def assets : Vir.Resources.ResourceSet := include_vir_assets (modules := #[Viewport, Curve])

def main (args : List String) : IO Unit := do
  let [dir] := args | throw <| IO.userError "expected one output directory"
  let inventory := { assets with programs := assets.programs.push playbackProgram }
  let site ← IO.ofExcept <| inventory.forSite "resources" |>.mapError reprStr
  let root : System.FilePath := dir
  for file in site.files do
    let path := root / file.path
    IO.FS.createDirAll path.parent.get!
    IO.FS.writeBinFile path file.bytes
  let writePlan := fun (name pack : String) (exportInfo : String × String) (controls : Json) => do
    let (entry, signature) := exportInfo
    let plan := Json.mkObj [
      ("runtimeModule", toJson site.runtimeModule),
      ("runtimeManifest", toJson site.runtimeManifest),
      ("programPack", toJson pack),
      ("playback", Json.mkObj [
        ("pack", toJson site.programPacks[2]!), ("expectedExports", ← IO.ofExcept playbackExports)]),
      ("entry", toJson entry),
      ("controls", controls),
      ("expectedExports", Json.mkObj [(entry, ← IO.ofExcept <| Json.parse signature)])]
    IO.FS.writeFile (root / s!"{name}.json") plan.compress
  writePlan "viewport" site.programPacks[0]! (sessionSignature% Viewport.start)
    (toJson Viewport.controls)
  writePlan "curve" site.programPacks[1]! (sessionSignature% Curve.start)
    (toJson LeanRunGate.Curve.controls)
