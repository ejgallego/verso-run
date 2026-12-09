# Manual Run preview in the Lean infoview

This optional demo renders Manual prose, math, highlighted inline and anchored
Lean code, and built-in Run controls (scalar, `Lean.Html`/Illuminate SVG,
`SequenceView`, and `AutomatonView`) inside the Lean infoview. Each Run placement
owns an independent browser worker. Editing the file stops running workers
synchronously; once Lean finishes checking the page, choose **Run** to execute
any sound block.

Inline and display math use Cast's `verso-cast/katex` component with KaTeX and
`woff2` fonts bundled from Verso's pinned assets, so no remote font server is
required.

## Prepare and open

Prerequisites: Lean (`elan`), Node/npm, Python 3, and VS Code with the Lean 4
extension.

```sh
python3 scripts/setup-cast-demo.py
```

The script installs VIR's `esbuild` dependency if needed, prepares
`.vir/infoview.wasm` and `.vir/infoview-runtime.json`, bundles
`.vir-generated/CastWidget.mjs`, builds `demo/infoview/LeanRunInfoview/Demo.lean`,
and prints the `code` command to open it. Pass `--editor-fixture` to build the
clean `tests/cast/CastEditorFixture.lean` instead.

Open the Lean infoview after checking completes:

- Run `greet` (`"Ada"` → `"Hello, Ada!"`), anchored `double` (`21` → `42`), and
  the second `greet` placement (`"Grace"`).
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

## Current limits

All built-in Run blocks (`String`, `Nat`, `Bool`, `UInt64`, `Lean.Html` /
Illuminate SVG, `SequenceView`, and `AutomatonView`) execute in the infoview
preview. Custom `ResultPresenter` blocks are disabled up front in the infoview
and keep their full implementation on published sites.
