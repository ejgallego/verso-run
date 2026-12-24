/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/
module
public import VersoLeanRun
public import VersoLeanRun.Collect
public import VersoLeanRun.Publication

public section
open Verso Genre Manual

namespace VersoLeanRun

/-- Manual output adapter for complete embedded assets. The supplied runtime is
preserved; the common planner validates all bindings before writing. -/
def publish (resources : Vir.Resources.ResourceSet)
    (presenters : Array ResultPresenter := #[]) : ExtraStep := fun mode config _ text => do
  let rendered ← IO.ofExcept <| experiments Block.leanRun.decode? text
  if rendered.any (·.form.isLive) && !config.contentSecurityPolicy.allowWebAssemblyCompilation then
    throw <| IO.userError "Live Lean Run displays require WebAssembly on the page. Set contentSecurityPolicy.allowWebAssemblyCompilation := true in the Manual configuration."
  let publication ← IO.ofExcept <| preparePublication rendered resources (presenters := presenters)
  let output := config.destination / (match mode with | .single => "html-single" | .multi => "html-multi")
  writePublication output publication

end VersoLeanRun
