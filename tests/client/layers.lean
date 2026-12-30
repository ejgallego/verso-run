module
import VersoLeanRun.Preview
import ClientResources
meta import Lean.Elab.Command

-- Check ordinary imports separately from the meta imports used to register and
-- classify exports. The preview helper and native carrier must not import Verso
-- authoring or browser DOM machinery.
open Lean in
private meta partial def importsOf (env : Environment) (name : Name) (includeMeta : Bool)
    (visited : NameSet := {}) : NameSet := Id.run do
  if visited.contains name then return visited
  let mut visited := visited.insert name
  if let some index := env.getModuleIdx? name then
    for imported in env.header.moduleData[index.toNat]!.imports do
      if imported.isMeta && !includeMeta then continue
      -- Allow only Vir.Host's direct dependencies for host metadata and
      -- validation. Other paths into the compiler must still fail.
      if name == `Vir.Host && imported.module ∈
          [`Vir.Compiler.HostMetadata, `Vir.Compiler.HostValidation,
           `Vir.Compiler.Interface.Classify.JsInterface] then continue
      visited := importsOf env imported.module includeMeta visited
  return visited

run_cmd do
  let env ← Lean.getEnv
  for (root, includeMeta, forbidden) in #[
      (`VersoLeanRun.Views, true, #[`Vir.Compiler]),
      (`VersoLeanRun.Preview, false, #[`Verso, `VersoManual, `VersoBlog, `VersoSlides,
        `VersoLeanRun.Callable, `VersoLeanRun.Publication, `Vir.Compiler, `Vir.Browser]),
      (`ClientResources, false, #[`Verso, `Vir.Browser,
        `VersoManual, `VersoBlog, `VersoSlides, `Vir.Compiler])] do
    for imported in importsOf env root includeMeta do
      for forbiddenPrefix in forbidden do
        if forbiddenPrefix.isPrefixOf imported then
          throwError "{root} imports forbidden machinery: {imported}"
