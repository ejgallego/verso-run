# A small runnable manual

Copy this directory to start an independent Verso Manual project. It includes
a `String → String` greeting and a `String → Lean.Html` card.
The project uses a published `verso-run` Git revision and has no sibling checkout,
local path dependency, or Illuminate example code.

From a clean `verso-run` checkout, copy the starter and enter the new project:

```sh
cp -R examples/manual-starter ../my-manual
cd ../my-manual
```

Install [elan](https://github.com/leanprover/elan), then, from this directory:

```sh
lake build
lake exe starter-manual --with-html-single --with-tex --depth 2
python3 -m http.server 8796 --bind 127.0.0.1 --directory _out/html-multi
```

Open <http://127.0.0.1:8796/Greeting/> or
<http://127.0.0.1:8796/HTML-card/>, change the name, and choose Run. The build
also creates single-page HTML in `_out/html-single` and TeX in `_out/tex`.
Serve the complete HTML directory over HTTP, including `lean-run/` and all
generated assets. The site also works when copied under a nested URL prefix.

This project pins Lean 4.37.0-rc2 and [verso-run `f2ca187`](https://github.com/ejgallego/verso-run/tree/f2ca187f0d34e4ec14ff6b592d44c8ffe76a504a).
Lake fetches the matching Verso, VIR, and runtime. See the
[authoring guide](https://ejgallego.github.io/verso-run/guide/authoring/)
for the project setup and more examples.

## The pieces to edit

- Write the document and runnable functions in `chapters/Starter/Chapter.lean`.
  Use `entry` to select a function. Its result type determines how the reader
  sees the output. For HTML, use `html%{…}` to escape text such as the name.
- `resources/Starter/Resources.lean`: embeds the complete runtime and program
  `ResourceSet` returned by `include_vir_assets (modules := #[Starter.Chapter])`
  in the `StarterResources` library.
- `Main.lean`: passes that embedded set to `VersoLeanRun.publish`.
- `lakefile.lean`: orders the build so the chapter compiles before resource
  preparation, embedding, and the native generator. The resource library lists
  `` `+Starter.Chapter:virResourcePack `` in `needs`. This module facet does not
  depend on the carrier library or package name.
- `lake-manifest.json`: locks the extension and its transitive Git dependencies
  to the revisions used to validate this starter.

Add a function to the chapter and select it with `entry`. The build includes
the selected callable and its dependencies in the chapter's program bundle.
Examples of pure, monomorphic functions include `String → String`, `Nat → Nat`,
`Bool → Bool`, `UInt64 → UInt64`, and `String → Lean.Html`.
Use `+multiline` to give String inputs a textarea. Ctrl+Enter or ⌘+Enter runs
the function. The document build compiles the displayed source, while readers
change its input. Unsupported types and unavailable runtime operations are
reported during authoring or resource preparation.

Keep `compiler.postponeCompile false`. Native precompilation is not qualified.
The chapter imports extension support, while the native generator imports the
chapter and its separate resource carrier. Keep these dependencies acyclic.

The parent repository's `tests/starter.py` copies this directory to an isolated
project and builds it from the pinned public Git revision without reusing Lake
artifacts. Its 11 checks run the real worker in Chromium at root and nested URLs
and cover escaped HTML, source without JavaScript, and TeX output.

The starter is provided under the Apache-2.0 license in [LICENSE](LICENSE).
