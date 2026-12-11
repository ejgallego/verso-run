module
public import VersoBlog
open Verso Genre Blog

#doc (Page) "Runnable Lean, wherever you write" =>

verso-run adds interactive Lean functions to Verso manuals, blog pages, and slides.
The document build compiles the functions; readers run them in their browser,
without a Lean installation. Results can be primitive values, HTML (including SVG),
or interactive views.

# Manual

A book with chapters, definition links, and source that also appears in TeX.
[Explore the manual](../Greeting/) or [see its source anchors](../Anchored-source/).

# Blog

Ordinary pages and dated posts, with the same Run controls.
[Try a runnable page](page/) or [read the runnable post](notes/2026-10-8-running-lean-in-a-post/).

# Slides

Runnable examples beside highlighted code and Reveal fragments.
Leaving a slide stops its example.
[Try the runnable slides](../slides/).

# Views

A function can also return a view that the page draws for it:

 * [Step through a stack program](../Stack-stepper/): recorded states, one per instruction.
 * [Explore Game of Life](../Game-of-Life/): a live simulation with Play and Step.
 * [Draw a canvas and orbit a 3D scene](../Typed-rendering/): `CanvasView` pixels and
   vector drawing, and a `Scene3DView` torus drawn with WebGL2.

# In the editor

The [Lean infoview demo](https://github.com/ejgallego/verso-run/tree/main/demo/infoview#readme)
shows the same Run controls and views in VS Code, beside the Lean source as you edit it.

# Write your own examples

The [User guide](../guide/) covers runnable blocks, imported functions, publication,
and the setup for each genre.

The [View API reference](../api/) introduces HTML results and the optional helpers
for recorded sequences, live computations, 2D canvases and 3D scenes, with checked
Lean examples and links to the library source.
