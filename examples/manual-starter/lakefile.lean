import Lake
open Lake DSL

require verso_run from git "https://github.com/ejgallego/verso-run" @ "e33b06deec722770a6f262c494de354ca6a14fdd"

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
