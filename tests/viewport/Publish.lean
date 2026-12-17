import Viewport
import Vir.Resources.Assets
import Vir.Resources.Site
import Vir.Compiler.Interface.Classify.Signature
import Vir.Compiler.Interface.Encode
import Lean.Elab.Term

open Lean

-- Classify the expected callable independently of the generated pack.
open Lean.Elab.Term in
elab "viewportSignature%" : term => do
  let info ← getConstInfo ``Viewport.start
  let .ok signature ← Vir.Interface.analyzeExportInterface info.type
    | throwError "Cannot classify Viewport.start"
  return mkStrLit signature.toExpectedSignatureJson

def assets : Vir.Resources.ResourceSet := include_vir_assets (modules := #[Viewport])

def main (args : List String) : IO Unit := do
  let [dir] := args | throw <| IO.userError "expected one output directory"
  let site ← IO.ofExcept <| assets.forSite "resources" |>.mapError reprStr
  let root : System.FilePath := dir
  for file in site.files do
    let path := root / file.path
    IO.FS.createDirAll path.parent.get!
    IO.FS.writeBinFile path file.bytes
  let signature ← IO.ofExcept <| Json.parse viewportSignature%
  let plan := Json.mkObj [
    ("runtimeModule", toJson site.runtimeModule),
    ("runtimeManifest", toJson site.runtimeManifest),
    ("programPack", toJson site.programPacks[0]!),
    ("expectedExports", Json.mkObj [("Viewport.start", signature)])]
  IO.FS.writeFile (root / "plan.json") plan.compress
