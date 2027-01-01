import Lake
open Lake DSL

-- VIR's source revision also selects its matching browser runtime.
require verso from git "https://github.com/leanprover/verso.git" @ "df1f1b371ac1dddb9f817ac91e54f4745ab6e0df"
require lean_vir from git "https://github.com/leanprover/lean-vir" @ "7d3e04ca4797ccbe4f8e8b8f7163cdb0847593a3"
require illuminate from git "https://github.com/leanprover/illuminate" @ "81c656a1af8a0a50a7c40c8a196f599bf35cdd56"
require «verso-slides» from git "https://github.com/leanprover/verso-slides" @ "803b9b2999de78811c6d8ee39ea749b4029f75f1"
require «verso-cast» from git "https://github.com/ejgallego/verso-cast" @ "a2caf6849f3a094e1c48f1d109f1858d5a2ee8e6"

package verso_run where
  enableArtifactCache := true
  restoreAllArtifacts := true

-- Browser files are embedded by the public library. Tracking the directory makes
-- edits invalidate its consumers even when Lean source is unchanged.

input_dir leanRunWeb where
  path := "web"
  text := true

-- Each library owns a source directory. Explicit module globs preserve public
-- imports without claiming descendants that belong to another library.

lean_lib VersoLeanRunViews where
  srcDir := "src/views"
  leanOptions := #[⟨`doc.verso.module, true⟩]
  roots := #[]
  globs := #[.one `VersoLeanRun.Views, .one `VersoLeanRun.Frame,
    .one `VersoLeanRun.Sequence, .one `VersoLeanRun.Display,
    .one `VersoLeanRun.DisplaySession, .one `VersoLeanRun.Automaton,
    .one `VersoLeanRun.Canvas, .one `VersoLeanRun.Scene3D,
    .one `VersoLeanRun.Result]

-- Build the trusted playback program before embedding it in publishers.
lean_lib VersoLeanRunPlayback where
  srcDir := "src/playback"
  roots := #[`VersoLeanRun.Playback]

lean_lib VersoLeanRunPlaybackAssets where
  srcDir := "src/playback-assets"
  roots := #[`VersoLeanRun.PlaybackAssets]
  needs := #[`+VersoLeanRun.Playback:virResourcePack]

lean_lib VersoLeanRunAuthoring where
  srcDir := "src/authoring"
  roots := #[]
  globs := #[.one `VersoLeanRun.Model, .one `VersoLeanRun.Preview,
    .one `VersoLeanRun.Callable, .one `VersoLeanRun.Anchored,
    .one `VersoLeanRun.Inline, .one `VersoLeanRun.Render,
    .one `VersoLeanRun.Collect, .one `VersoLeanRun.Contract]

-- Genre authoring and native publication retain their public imports.

lean_lib VersoLeanRun where
  srcDir := "src/manual"
  roots := #[]
  globs := #[.one `VersoLeanRun, .one `VersoLeanRun.Manual]
  needs := #[leanRunWeb]

lean_lib VersoLeanRunPublish where
  srcDir := "src/publication"
  roots := #[]
  globs := #[.one `VersoLeanRun.Publish, .one `VersoLeanRun.Publication,
    .one `VersoLeanRun.ResultPresenter]
  needs := #[leanRunWeb]

lean_lib VersoLeanRunBlog where
  srcDir := "src/blog"
  roots := #[]
  globs := #[.one `VersoLeanRun.Blog, .one `VersoLeanRun.Blog.Publish]
  needs := #[leanRunWeb]

lean_lib VersoLeanRunSlides where
  srcDir := "src/slides"
  roots := #[]
  globs := #[.one `VersoLeanRun.Slides, .one `VersoLeanRun.Slides.Publish]
  needs := #[leanRunWeb]

-- Demo documents and ordinary Lean producers. They never import their carriers.

lean_lib VersoRunGuide where
  srcDir := "doc"
  roots := #[`VersoRunGuide]

lean_lib VersoRunGuideResources where
  srcDir := "doc/resources"
  roots := #[`GuideResources]
  needs := #[`+VersoRunGuide.Authoring:virResourcePack]

@[default_target]
lean_exe «verso-run-guide» where
  srcDir := "doc"
  root := `GuideMain
  needs := #[leanRunWeb]

-- Anchored producer sources are read as raw text during document elaboration
-- (for `-- ANCHOR:` regions), which comments can change without altering `.olean`
-- hashes. Track them explicitly so Lake's artifact cache stays sound.
input_file anchorGateHelper where
  path := "demo/chapters/LeanRunGate/Helper.lean"
  text := true

input_file anchorGateStack where
  path := "demo/chapters/LeanRunGate/Stack.lean"
  text := true

input_file anchorBlogExamples where
  path := "demo/chapters/LeanRunBlog/Examples.lean"
  text := true

input_file anchorTypedExamples where
  path := "demo/chapters/LeanRunTyped/Examples.lean"
  text := true

input_file anchorSequenceExamples where
  path := "demo/chapters/LeanRunSequence/Examples.lean"
  text := true

input_file anchorSequenceLife where
  path := "demo/chapters/LeanRunSequence/Life.lean"
  text := true

input_file anchorRenderedExamples where
  path := "demo/chapters/LeanRunRendered/Examples.lean"
  text := true

input_file anchorGalleryRules where
  path := "demo/chapters/LeanRunGallery/Rules.lean"
  text := true

input_file anchorGalleryLife where
  path := "demo/chapters/LeanRunGallery/Life.lean"
  text := true

input_file anchorGalleryQueens where
  path := "demo/chapters/LeanRunGallery/Queens.lean"
  text := true

input_file anchorGallerySorting where
  path := "demo/chapters/LeanRunGallery/Sorting.lean"
  text := true

input_file anchorGalleryMandelbrot where
  path := "demo/chapters/LeanRunGallery/Mandelbrot.lean"
  text := true

input_file anchorGalleryLorenz where
  path := "demo/chapters/LeanRunGallery/Lorenz.lean"
  text := true

input_file anchorGalleryLissajous where
  path := "demo/chapters/LeanRunGallery/Lissajous.lean"
  text := true

input_file anchorGalleryStack where
  path := "demo/chapters/LeanRunGallery/Stack.lean"
  text := true

input_file anchorInfoviewHelper where
  path := "demo/infoview/LeanRunInfoview/Helper.lean"
  text := true

lean_lib LeanRunGateProgram where
  srcDir := "demo/chapters"
  roots := #[`LeanRunGate.Chapter, `LeanRunGate.Helper, `LeanRunGate.Stack,
    `LeanRunGate.Mandelbrot, `LeanRunGate.Curve]
  needs := #[anchorGateHelper, anchorGateStack, anchorTypedExamples,
    anchorSequenceExamples, anchorSequenceLife, anchorRenderedExamples]

lean_lib LeanRunBlogExamples where
  srcDir := "demo/chapters"
  roots := #[`LeanRunBlog.Examples]

lean_lib LeanRunBlogDocuments where
  srcDir := "demo/chapters"
  roots := #[`LeanRunBlog.Home, `LeanRunBlog.Page, `LeanRunBlog.Index, `LeanRunBlog.Post]
  needs := #[anchorGalleryRules, anchorGalleryLife, anchorGalleryQueens, anchorGallerySorting,
    anchorGalleryMandelbrot, anchorGalleryLorenz, anchorGalleryLissajous, anchorGalleryStack,
    anchorGateHelper, anchorBlogExamples, anchorTypedExamples,
    anchorSequenceExamples, anchorSequenceLife, anchorRenderedExamples]

lean_lib LeanRunSlidesDocuments where
  srcDir := "demo/chapters"
  roots := #[`LeanRunSlides.Deck]
  needs := #[anchorGateHelper, anchorBlogExamples, anchorTypedExamples,
    anchorSequenceExamples, anchorSequenceLife, anchorRenderedExamples]

-- The published examples, and the pictures of them on the landing page.
lean_lib LeanRunGalleryModels where
  srcDir := "demo/chapters"
  roots := #[`LeanRunGallery.Palette, `LeanRunGallery.Rules, `LeanRunGallery.Life,
    `LeanRunGallery.Queens, `LeanRunGallery.Sorting, `LeanRunGallery.Mandelbrot,
    `LeanRunGallery.Lorenz, `LeanRunGallery.Lissajous, `LeanRunGallery.Stack]

lean_lib LeanRunGalleryStills where
  srcDir := "demo/chapters"
  roots := #[`LeanRunGallery.Stills]

lean_lib LeanRunGalleryDocument where
  srcDir := "demo/chapters"
  roots := #[`LeanRunGallery.Examples]
  needs := #[anchorGalleryRules, anchorGalleryLife, anchorGalleryQueens, anchorGallerySorting,
    anchorGalleryMandelbrot, anchorGalleryLorenz, anchorGalleryLissajous, anchorGalleryStack]

lean_lib LeanRunTypedExamples where
  srcDir := "demo/chapters"
  roots := #[`LeanRunTyped.Examples]

lean_lib LeanRunSequenceExamples where
  srcDir := "demo/chapters"
  roots := #[`LeanRunSequence.Examples, `LeanRunSequence.Life]

lean_lib LeanRunRenderedExamples where
  srcDir := "demo/chapters"
  roots := #[`LeanRunRendered.Examples]

-- Prepare module-owned packs before embedding them in disjoint carrier libraries.
-- Keep the graph acyclic: document → module resource facet → carrier → generator.

lean_lib LeanRunGateResources where
  srcDir := "demo/resources"
  roots := #[`LeanRunGate.Resources]
  needs := #[`+LeanRunGate.Chapter:virResourcePack]

lean_lib LeanRunGalleryResources where
  srcDir := "demo/resources"
  roots := #[`LeanRunGallery.Resources]
  needs := #[`+LeanRunGallery.Examples:virResourcePack]

lean_lib LeanRunBlogResources where
  srcDir := "demo/resources"
  roots := #[`LeanRunBlog.Resources]
  needs := #[`+LeanRunBlog.Page:virResourcePack]

lean_lib LeanRunBlogHomeResources where
  srcDir := "demo/resources"
  roots := #[`LeanRunBlog.HomeResources]
  needs := #[`+LeanRunBlog.Home:virResourcePack]

lean_lib LeanRunBlogPostResources where
  srcDir := "demo/resources"
  roots := #[`LeanRunBlog.PostResources]
  needs := #[`+LeanRunBlog.Post:virResourcePack]

lean_lib LeanRunSlidesResources where
  srcDir := "demo/resources"
  roots := #[`LeanRunSlides.Resources]
  needs := #[`+LeanRunSlides.Deck:virResourcePack]

-- Demo generators retain their existing default targets.

@[default_target]
lean_exe «lean-run-gallery» where
  srcDir := "demo/generators"
  root := `GalleryMain
  needs := #[leanRunWeb]

-- One small page for each feature, used by the tests.
@[default_target]
lean_exe «lean-run-demo» where
  srcDir := "demo/generators"
  root := `DemoMain
  needs := #[leanRunWeb]

@[default_target]
lean_exe «lean-run-blog-demo» where
  srcDir := "demo/generators"
  root := `BlogMain
  needs := #[leanRunWeb]

@[default_target]
lean_exe «lean-run-slides-demo» where
  srcDir := "demo/generators"
  root := `SlidesMain
  needs := #[leanRunWeb]

-- Native references and qualification tools; oracles retain their default targets.

-- Standalone typed-input experiment, outside the document's export set.
lean_lib LeanRunViewportFixture where
  srcDir := "tests/viewport"
  roots := #[`Viewport, `Curve]

-- A plain Lean client, with no Verso document or authoring adapter.
lean_lib LeanRunClientFixture where
  srcDir := "tests/client"
  roots := #[`ClientFixture]

lean_lib LeanRunClientResources where
  srcDir := "tests/client"
  roots := #[`ClientResources]
  needs := #[`+ClientFixture:virResourcePack]

lean_exe «lean-run-client-check» where
  srcDir := "tests/client"
  root := `ClientMain

script «check-library-ownership» do
  let pkg ← getRootPackage
  let source := pkg.dir / "src"
  for path in ← source.walkDir do
    if path.extension == some "lean" then
      let directories := pkg.leanLibs.filter fun lib =>
        path.toString.startsWith (lib.srcDir.toString ++ "/")
      unless directories.size == 1 do
        throw <| IO.userError s!"{path} needs one source directory owner, found {directories.map (·.name)}"
      let some lib := directories[0]? | throw <| IO.userError s!"No library for {path}"
      let relative := path.toString.dropPrefix? (lib.srcDir.toString ++ "/")
      let some relative := relative | throw <| IO.userError s!"Unexpected source path: {path}"
      let name := (System.FilePath.mk relative.toString).withExtension ""
        |>.components.foldl Lean.Name.str Lean.Name.anonymous
      let owners := pkg.leanLibs.filter (·.isBuildableModule name)
      unless owners.map (·.name) == #[lib.name] do
        throw <| IO.userError s!"{name} in {lib.srcDir} must belong to {lib.name}, found {owners.map (·.name)}"
  IO.println "Every library source module lives in its unique Lake owner's directory"
  return 0

@[default_target]
lean_exe «lean-run-oracle» where
  srcDir := "tests/native"
  root := `OracleMain

@[default_target]
lean_exe «lean-run-blog-oracle» where
  srcDir := "tests/native"
  root := `BlogOracleMain

@[default_target]
lean_exe «lean-run-typed-oracle» where
  srcDir := "tests/native"
  root := `TypedOracleMain

lean_exe «lean-run-gallery-oracle» where
  srcDir := "tests/native"
  root := `GalleryOracleMain

lean_exe «lean-run-publication-check» where
  srcDir := "tests/native"
  root := `PublicationMain

lean_exe «lean-run-blog-draft-check» where
  srcDir := "tests/native"
  root := `BlogDraftMain

-- Resource inventory checks execute natively: they hash complete embedded packs.
lean_exe «lean-run-resource-set-check» where
  srcDir := "tests/native"
  root := `ResourceSetMain

-- Requesting this program must reject its unavailable native provider.

lean_lib LeanRunGateFailures where
  srcDir := "tests/negative"
  roots := #[`UnavailableDependency]

-- The acceptance driver builds fixtures as needed. Run mutation checks sequentially.

@[test_driver]
script test (args) do
  let pkg ← getRootPackage
  -- Keep test caches inside the checkout; callers can still select their own.
  let uvCache ← IO.getEnv "UV_CACHE_DIR"
  let pythonCache ← IO.getEnv "UV_PYTHON_INSTALL_DIR"
  let result ← IO.Process.spawn {
    env := #[
      ("UV_CACHE_DIR", some (uvCache.getD (pkg.dir / ".cache/uv").toString)),
      ("UV_PYTHON_INSTALL_DIR", some (pythonCache.getD (pkg.dir / ".cache/uv-python").toString))]
    cwd := some pkg.dir
    cmd := "uv"
    args := #["run", "--with", "playwright", "python", "tests/acceptance.py"] ++ args.toArray
  }
  result.wait

-- Optional Cast infoview preview; Lake targets prepare runtime assets and the
-- widget bundle from this package's pinned dependencies.
input_file castBuildScript where
  path := "scripts/cast-build.mjs"
  text := true

input_file castBundleScript where
  path := "scripts/bundle-cast-demo.mjs"
  text := true

private def traceRequiredFile (path : System.FilePath) : JobM Unit := do
  unless ← path.pathExists do
    error s!"Missing required Cast bundle input: {path}"
  addTrace (← computeTrace path)

private def traceRequiredDir (dir : System.FilePath) (exts : Array String) : JobM Unit := do
  unless ← dir.pathExists do
    error s!"Missing required Cast bundle input directory: {dir}"
  let mut files : Array System.FilePath := #[]
  for entry in ← dir.walkDir do
    unless ← entry.isDir do
      if let some ext := entry.extension then
        if exts.contains ext then
          files := files.push entry
  if files.isEmpty then
    error s!"No matching inputs ({exts}) found under Cast bundle directory: {dir}"
  for entry in files.qsort (·.toString < ·.toString) do
    addTrace (← computeTrace entry)

private def requireWorkspacePkgDir (ws : Workspace) (name : Lean.Name) : JobM System.FilePath := do
  let some dep := ws.findPackageByName? name
    | error s!"Package `{name}` not found in workspace"
  IO.FS.realPath dep.dir

target castWidgetBundle (pkg) : System.FilePath := do
  let web ← leanRunWeb.fetch
  let buildScript ← castBuildScript.fetch
  let bundleScript ← castBundleScript.fetch
  let ws ← getWorkspace
  web.bindM fun _ => buildScript.bindM fun _ => bundleScript.mapM fun _ => do
    let pkgDir ← IO.FS.realPath pkg.dir
    let virDir ← requireWorkspacePkgDir ws `lean_vir
    let castDir ← requireWorkspacePkgDir ws `«verso-cast»
    let versoDir ← requireWorkspacePkgDir ws `verso
    addPureTrace "cast-widget-bundle/v2" "Cast widget bundle contract"
    traceRequiredFile (virDir / "package.json")
    traceRequiredDir (virDir / "web/src") #["js", "mjs"]
    traceRequiredFile (castDir / "package.json")
    traceRequiredDir (castDir / "js") #["js", "mjs"]
    traceRequiredFile (versoDir / "vendored-js/katex/katex.min.css")
    traceRequiredFile (versoDir / "vendored-js/katex/katex.min.js")
    traceRequiredDir (versoDir / "vendored-js/katex/fonts") #["woff2"]
    let bundle := pkgDir / ".vir-generated/CastWidget.mjs"
    buildFileUnlessUpToDate' bundle do
      let esbuild := virDir / "node_modules/esbuild"
      unless ← esbuild.pathExists do
        error s!"Missing esbuild at {esbuild}. Run `lake run verso_run/setup-cast` (or `npm --prefix {virDir} ci`) once, then retry."
      proc {
        cmd := "node"
        args := #["scripts/bundle-cast-demo.mjs"]
        cwd := some pkgDir
        env := (← getAugmentedEnv)
          |>.push ("LAKE_PKG_LEAN_VIR", some virDir.toString)
          |>.push ("LAKE_PKG_VERSO_CAST", some castDir.toString)
          |>.push ("LAKE_PKG_VERSO", some versoDir.toString)
      }
    return bundle

-- A host that already owns a Manual preview can use the RPC without bundling the standalone panel.
lean_lib VersoLeanRunCastEmbed where
  srcDir := "src/cast-embed"
  roots := #[]
  globs := #[.one `VersoLeanRun.Cast.Server, .one `VersoLeanRun.Cast.Renderer]
  requiresModuleSystem := true

lean_lib VersoLeanRunCast where
  srcDir := "src/cast"
  roots := #[]
  globs := #[.one `VersoLeanRun.Cast]
  requiresModuleSystem := true
  needs := #[leanRunWeb, castWidgetBundle]

lean_lib VersoLeanRunCastSetup where
  srcDir := "src/cast-setup"
  roots := #[]
  globs := #[.one `VersoLeanRun.Cast.Setup]
  requiresModuleSystem := true

lean_lib LeanRunInfoviewDemo where
  srcDir := "demo/infoview"
  roots := #[`LeanRunInfoview.Demo, `LeanRunInfoview.Helper]
  requiresModuleSystem := true

lean_lib LeanRunInfoviewSourceGate where
  srcDir := "tests/cast"
  roots := #[`CastEditorFixture, `CastMathDoc, `CastRichFixture]
  requiresModuleSystem := true
  needs := #[anchorInfoviewHelper, anchorSequenceExamples, anchorSequenceLife, anchorRenderedExamples]

/-- Prepare the optional Cast infoview preview (installs VIR's esbuild if needed,
builds CastWidget.mjs, and builds the demo, editor fixture, or downstream setup). -/
script «setup-cast» (args) do
  let editorFixture := args.contains "--editor-fixture"
  let ws ← getWorkspace
  let rootDir ← IO.FS.realPath ws.root.dir
  let some pkg := ws.findPackageByName? `verso_run | error "Package verso_run not found in workspace"
  let pkgDir ← IO.FS.realPath pkg.dir
  if editorFixture && rootDir != pkgDir then
    error "--editor-fixture is only supported inside the verso-run checkout"
  let some virPkg := ws.findPackageByName? `lean_vir | error "Package lean_vir not found in workspace"
  let virDir ← IO.FS.realPath virPkg.dir
  let esbuild := virDir / "node_modules/esbuild"
  unless ← esbuild.pathExists do
    let npmCache := rootDir / ".cache/npm"
    let child ← IO.Process.spawn {
      cmd := "npm"
      args := #["ci", "--cache", npmCache.toString]
      cwd := some virDir
    }
    let status ← child.wait
    if status != 0 then return status
  let lake ← getLake
  let docTarget := if editorFixture then "+CastEditorFixture:olean" else "+LeanRunInfoview.Demo:olean"
  let buildArgs := if rootDir == pkgDir then
    #["-d", rootDir.toString, "build", "castWidgetBundle", docTarget]
  else
    #["-d", rootDir.toString, "build", "@verso_run/castWidgetBundle",
      "@verso_run/VersoLeanRunCastSetup"]
  let status ← Lake.env lake.toString buildArgs
  if status != 0 then return status
  if rootDir != pkgDir then
    IO.println s!"Ready: built CastWidget.mjs and VersoLeanRunCastSetup for {rootDir}"
  else
    let docPath := if editorFixture then "tests/cast/CastEditorFixture.lean"
      else "demo/infoview/LeanRunInfoview/Demo.lean"
    IO.println s!"Ready: code --new-window {rootDir} --goto {rootDir / (docPath ++ ":14")}"
  return 0
