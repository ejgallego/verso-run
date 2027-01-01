/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
-/
module
public import Vir.Resources
public import Lean.Data.Json
import Vir.Resources.Assets
import Vir.Resources.Members
public meta import Vir.Compiler.Interface.Classify.Signature
import Vir.Compiler.Interface.Encode
public meta import Vir.Compiler.Interface.ToExpr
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
      return (name.toString, signature.toExpectedSignature)
  return toExpr entries

/-- The same compiled controller serves published pages and editor previews. -/
public def playbackProgram : Vir.Resources.Bundle :=
  (include_vir_assets (modules := #[VersoLeanRun.Playback])).programs[0]!

/-- Expected controller exports for the browser to check when it opens the program. -/
public def playbackExports : Lean.Json :=
  let entries : List (String × Vir.Interface.ExpectedSignature) := playbackSignatures%
  Lean.Json.mkObj (entries.map fun (name, signature) => (name, signature.toJsonValue))

/-- The controller's IR packages in dependency order, with its entry point last. -/
public def playbackPackages : Except String (Array ByteArray) := do
  return (← playbackProgram.programMembers).map (·.bytes)

end VersoLeanRun
