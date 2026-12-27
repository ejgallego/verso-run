# Manual Run preview in the Lean infoview

This optional demo renders Manual prose, math, highlighted inline Lean code,
and interactive Run controls inside the Lean infoview. Each Run
placement owns an independent browser worker. Editing the file stops running
workers synchronously; once Lean finishes checking the page, choose **Run** to
execute any sound block.

Inline and display math use Cast's `verso-cast/katex` component with KaTeX and
`woff2` fonts bundled from Verso's pinned assets, so no remote font server is
required.

## Prepare and open

Install Lean (`elan`), Node/npm, and VS Code with the Lean 4 extension 0.0.246
or newer for its React 19 Infoview.

```sh
lake run setup-cast
```

(`python3 scripts/setup-cast-demo.py` wraps the same command.)

The script installs VIR's `esbuild` dependency if missing, runs Lake's
`castWidgetBundle` target to prepare `.vir-generated/CastWidget.mjs`, builds
`demo/infoview/LeanRunInfoview/Demo.lean`, and prints the `code` command to
open it. No `.vir/` directory is needed for editor previews: `Vir.Infoview`
serves the embedded runtime Wasm directly via `Lean.Vir.Infoview.readRuntime`.
After the one-time `esbuild` install, `lake build LeanRunInfoviewDemo` (or
`lake build VersoLeanRunCastSetup`) keeps the widget bundle up to date
automatically. Pass `--editor-fixture` to build the clean
`tests/cast/CastEditorFixture.lean` instead.

Open the Lean infoview after checking completes:

- Run `greet` (`"Ada"` → `"Hello, Ada!"`) and `double`
  (`9007199254740993` → `18014398509481986`).
- Run `count` with its large initial input and choose **Stop** while it runs;
  other placements and the editor stay responsive.
- Edit a function body without rebuilding any site: active workers stop
  immediately, reader-typed inputs are preserved when block markup is unchanged,
  and the next **Run** executes the new definition.
- Admission is per entry (matching `#eval`): if another part of the file has a
  Lean error, the preview header notes the page error while unaffected Run
  blocks stay runnable. Entries whose compiled implementation contains `sorry`,
  missing IR, or an elaboration error fail cleanly when run.

After rebuilding preview dependencies while an editor is open, run **Restart
File** in the infoview to reload imports without losing unsaved edits.

## Verification

```sh
lake run check-library-ownership
lake build +CastEditorFixture:olean +CastMathDoc:olean +CastRichFixture:olean
lake env lean tests/CastSources.lean
node tests/cast-byte-program.mjs
UV_CACHE_DIR="$PWD/.cache/uv" uv run --with playwright python tests/cast-placement.py
UV_CACHE_DIR="$PWD/.cache/uv" uv run --with playwright python tests/cast-math.py
```

For an opt-in check against a real VS Code instance launched with
`--remote-debugging-port=9449` and `CastEditorFixture.lean` open without unsaved
edits:

```sh
UV_CACHE_DIR="$PWD/.cache/uv" uv run --with playwright python tests/cast-editor-readiness.py \
  --cdp http://127.0.0.1:9449
```

## What the demo showcases

`demo/infoview/LeanRunInfoview/Demo.lean` exercises the full built-in
`verso-run` + `verso-cast` surface in one document:

- KaTeX inline and display math, cursor-following, and the *Debug* timing panel
- Editable scalar calls with strings (`greet`) and exact natural numbers (`double`)
- Parametric Illuminate SVG (`chainDiagram`)
- Recorded step-by-step `SequenceView` with keyboard tabs (`stackView`)
- Live `AutomatonView` Game of Life with Play/Pause/Step/Restart (`lifeView`)
- Zero-copy 2D `CanvasView` Mandelbrot fractal with vector axes (`mandelbrotCanvas`)
- Zero-copy 3D WebGL2 `Scene3DView` shaded torus (`torusScene`) and RK4 Lorenz
  strange attractor (`lorenzScene`) with interactive drag/wheel/keyboard orbit
- Collapsed long-running loop (`count`) demonstrating real worker `Stop`

## Current limits

All built-in Run views (scalars, `Html` / Illuminate SVG, `SequenceView`,
`AutomatonView`, `CanvasView`, and `Scene3DView`) execute in the infoview preview. Custom
`ResultPresenter` blocks are disabled up front in the infoview and keep their
full implementation on published sites.
