import Lake
open Lake DSL

require verso_run from git "https://github.com/ejgallego/verso-run" @ "f2ca187f0d34e4ec14ff6b592d44c8ffe76a504a"

package verso_run_starter

lean_lib StarterChapter where
  srcDir := "chapters"
  roots := #[`Starter.Chapter]

lean_lib StarterResources where
  srcDir := "resources"
  roots := #[`Starter.Resources]
  needs := #[`+Starter.Chapter:virResourcePack]

@[default_target]
lean_exe «starter-manual» where
  root := `Main
