/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
-/
module
public import Vir.Resources
public import Lean.Data.Json
import Vir.Resources.Assets
import Vir.Resources.Validate
public meta import Vir.Compiler.Interface.Classify.Signature
public meta import Vir.Compiler.Interface.Encode
public meta import Lean.Elab.Term

namespace VersoLeanRun

-- Derive expectations from the declarations, independently of the program pack.
open Lean Elab Term in
local elab "playbackSignatures%" : term => do
  -- The JS primitives in the controller cannot be linked into a native generator.
  let env ← importModules #[{ module := `VersoLeanRun.Playback }] {}
  let entries ← withEnv env do
    [`VersoLeanRun.Playback.create, `VersoLeanRun.Playback.drive].mapM fun name => do
      let info ← getConstInfo name
      let .ok signature ← Vir.Interface.analyzeExportInterface info.type
        | throwError "Cannot classify playback export {name}"
      return (name.toString, signature.toExpectedSignatureJson)
  return toExpr entries

/-- The same compiled controller serves published pages and editor previews. -/
public def playbackProgram : Vir.Resources.Bundle :=
  (include_vir_assets (modules := #[VersoLeanRun.Playback])).programs[0]!

/-- Check the loaded program against the declared entry points. -/
public def playbackExports : Except String Lean.Json := do
  let entries : List (String × String) := playbackSignatures%
  return Lean.Json.mkObj (← entries.mapM fun (name, raw) => do
    pure (name, ← Lean.Json.parse raw))

/-- The controller's IR packages in dependency order, with its entry point last. -/
public def playbackPackages : Except String (Array ByteArray) := do
  let program := playbackProgram
  program.validate.mapError reprStr
  let some index := program.entryPath? "programSet" >>= program.file?
    | throw "Missing playback package set"
  let some text := String.fromUTF8? index.bytes | throw "Invalid playback package set"
  let entries ← (← (← Lean.Json.parse text).getObjVal? "packages").getArr?
  entries.mapM fun entry => do
    let path ← entry.getObjValAs? String "path"
    let some file := program.file? path | throw s!"Missing playback package {path}"
    pure file.bytes

end VersoLeanRun
