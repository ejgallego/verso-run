module
import VersoLeanRun.Views
meta import Lean.Elab.Command

-- Models and their HTML displays use the standard library and VIR runtime.
-- Check the compiler import paths separately in layers.lean.
run_cmd do
  let env ← Lean.getEnv
  for name in env.header.moduleNames do
    for forbidden in #[`Verso, `VersoManual, `VersoBlog, `VersoSlides,
        `Verso.Doc, `Verso.Genre, `Vir.Attributes, `Vir.Browser,
        `VersoLeanRun.Manual, `VersoLeanRun.Callable, `VersoLeanRun.Publication,
        `VersoLeanRun.Preview] do
      if forbidden.isPrefixOf name then
        throwError "Views imported authoring or browser machinery: {name}"
