# verso-run

**Runnable Lean examples for Verso documents.**

verso-run runs Lean functions interactively from compiled Verso documents.
Functions can return primitive values, HTML (including SVG), or recorded and
live views. Authors define the computation and its display in Lean; readers
supply inputs and run the published examples in their browser.

Functions can be defined in the document or imported from a Lean module.
Each model runs through [VIR](https://github.com/leanprover/lean-vir) in a
dedicated worker. **Stop** interrupts a running example. Live displays and
automata also require WebAssembly on the page for their Lean playback
controller. Readers need no Lean installation.
Manual, Blog pages and posts, and Slides are supported, and an optional
[infoview preview](demo/infoview/README.md) runs Manual blocks in VS Code.
Readers can edit function inputs; editing Lean source in the browser is not
supported.

[Published demo](https://ejgallego.github.io/verso-run/) ·
[User guide](https://ejgallego.github.io/verso-run/guide/) ·
[View API](https://ejgallego.github.io/verso-run/api/) ·
[Manual starter](examples/manual-starter/README.md)

[![Build and test](https://github.com/ejgallego/verso-run/actions/workflows/ci.yml/badge.svg)](https://github.com/ejgallego/verso-run/actions/workflows/ci.yml)

![Lean computes and renders a diagram with Illuminate](docs/images/illuminate-desktop-4.png)

## Explore the published examples

These links open the demo published from `main`. Readers can run the examples
without installing Lean.

| Example | Try |
| --- | --- |
| [Cellular automata](https://ejgallego.github.io/verso-run/Cellular-automata/) | Drag the slider through all 256 rules |
| [Game of Life](https://ejgallego.github.io/verso-run/Game-of-Life/) | Edit the glider gun, then Play or Step |
| [Eight queens](https://ejgallego.github.io/verso-run/Eight-queens/) | Step through a search and read its state |
| [Insertion sort with a proof](https://ejgallego.github.io/verso-run/Proved-sorting/) | Follow each insertion, then read the correctness proof |
| [Mandelbrot set](https://ejgallego.github.io/verso-run/Mandelbrot-set/) | Move a point and follow its orbit |
| [Lorenz attractor](https://ejgallego.github.io/verso-run/Lorenz-attractor/) | Rotate the plot and compare the paths after 4000 and 100 steps |
| [Lissajous curves](https://ejgallego.github.io/verso-run/Lissajous-curves/) | Change either number while the point moves |
| [Stack machine](https://ejgallego.github.io/verso-run/Stack-machine/) | `6 7 * 2 +`, then `1 +` |
| [Blog page](https://ejgallego.github.io/verso-run/blog/page/) | Exact natural numbers from an imported source anchor |
| [Blog post](https://ejgallego.github.io/verso-run/blog/notes/2026-10-8-running-lean-in-a-post/) | Greetings, an HTML card, and Stop |
| [Slides](https://ejgallego.github.io/verso-run/slides/) | Run exact numbers and greetings, then navigate away to stop work |

The [leanRun reference](https://ejgallego.github.io/verso-run/guide/reference/) lists the supported input and
result types, the block's arguments and its limits.

## Try it locally

Install [elan](https://github.com/leanprover/elan) and Python 3.11 or later. The checkout selects
Lean 4.37.1 and fetches its compatible dependencies and runtime automatically.

```sh
git clone https://github.com/ejgallego/verso-run.git
cd verso-run
lake build
python3 scripts/build-demo-site.py
python3 -m http.server 8795 --bind 127.0.0.1 --directory _out/html-multi
```

After the server starts, open the [local landing page](http://127.0.0.1:8795/).
Its links open the demo, user guide and API reference built from this checkout.
The guide covers authoring, imported functions, HTML results, sequences and
automata, genre setup, hosting, and troubleshooting. Lean examples remain
readable without JavaScript; Manual also retains TeX output.

To start a new document, follow the
[Authoring guide](https://ejgallego.github.io/verso-run/guide/authoring/#guide-authoring-setup)
(or the local guide above) for the current project setup and publication steps.
To try a working project, copy the [Manual starter](examples/manual-starter/README.md).
The guide project and starter still pin Lean 4.37.0-rc2 with an earlier revision of verso-run.
The starter includes a greeting and a typed HTML card.

## Contributing

[Contributing](CONTRIBUTING.md) covers development, checks, and documentation.
The [library map](docs/internals.md#library-boundaries) explains the source layout.
User-guide sources live in `doc/`; the View API explanations live beside the
public library in `src/views/`. [Architecture](docs/internals.md),
[validation](docs/validation.md), [history](docs/history.md), and the
[roadmap](ROADMAP.md) remain in Markdown.

Licensed under [Apache-2.0](LICENSE).
