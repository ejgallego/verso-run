# Structured targets for live displays

A reader drags a Mandelbrot image, zooms in, and asks for more detail.
The worker may still be computing an earlier image. Which inputs can the
browser safely skip?

This experiment sends one **complete target** containing the center, zoom
level and iteration limit. The browser applies every gesture to the desired
target immediately. It can replace the waiting target while one request is
in flight. Sending just the latest movement would lose part of the drag.
Sending just the latest slider would lose the new center.

## Try it

From the repository root, with Chromium available, run

```sh
uv run --with playwright python tests/check-viewport.py
python3 -m http.server 8831 --bind 127.0.0.1 --directory _out/viewport
```

Open [the local explorer](http://127.0.0.1:8831/). Raise the iteration limit
from 16 to 64 and lower it to 32. The colors change while the count of orbit
updates stays fixed. Drag the canvas or focus it and press an arrow key.
Changing the sampled coordinates starts a new field.

Open the [Lissajous curve](http://127.0.0.1:8831/?curve). Press Step several
times and then Play. The gold point follows two oscillations, one horizontal
and one vertical. Move either slider during playback. Play pauses, the curve
changes and the point stays at the same simulation step, including any tick
already in flight. Reset restores the two frequencies while keeping the step.
Stop retires the worker. Run creates a new session at step zero.

The [two examples](../tests/viewport/) share a standalone VIR client, canvas
renderer and playback scheduler. The published Lissajous curves chapter
uses the same model through `leanRun`. The direct client additionally tests
gestures and the original structured VIR callback.

## Where the state lives

| Owner | State and responsibility |
| --- | --- |
| Browser | Accumulate pointer and keyboard movement, convert CSS coordinates to image pixels, and retain the newest desired target. |
| Lean | Bound the target, reuse the field or path when possible, and choose the next action. |
| Worker | Own one VIR program and session per run. Transfer complete observations. |
| Presenter | Keep the last accepted image visible while work is pending. Skip superseded observations. |

The [Lean model](../tests/viewport/Viewport.lean) uses the existing
`Display.Session Target CanvasView`. A target replaces the pending proposal.
Only Lean can propose a refinement. A batch advances at most 16 iterations
per unfinished orbit. Lowering the limit reuses the escape table. Changing the
window discards it, even when two windows overlap. Coordinates use 1/256 of
a base pixel so an eight-level zoom can still address individual pixels.

The [browser test](../tests/check-viewport.py) requests 128 iterations, then
zooms, pans twice and chooses 50 while the worker is busy. The next request
contains all four changes. The accepted depths are 16, 32, 48 and 50. The
test compares complete RGBA images with a calculation that starts every
orbit from zero.

## Two sliders and a clock

The [curve model](../demo/chapters/LeanRunGate/Curve.lean) uses one record shape twice.

```lean
structure Frequencies (α : Type) where
  horizontal : α
  vertical : α

def controls : Frequencies Display.Slider :=
  { horizontal := .range "Horizontal cycles" 1 3 8
    vertical := .range "Vertical cycles" 1 2 8 }
```

The three numbers are the lower bound, initial value and upper bound.
Lean checks these bounds and requires a nonempty label at declaration time.
In the standalone experiment the publisher serializes the record and
independently classifies the compiled entry. The browser builds a range input for each field. Every edit reads all
the controls and sends a `Frequencies UInt32` to the worker. The worker model
clamps incoming values against the same declarations. No JavaScript code
has to name either frequency.

A tick increments the step number and reuses the sampled path. A tuning
event replaces the frequencies and recomputes the path without advancing
time. Each frame still sends all
drawing commands, including the path. There is no bitmap to transfer.

## Document controls and gestures

The [document example](../demo/chapters/LeanRunGate/Chapter.lean) connects
this model to `leanRun` with `model.controls settings Event.tune`. Lean
derives the mapping from the record once during elaboration. The worker
receives bounded values in field order and the model receives a typed record.
The [worker contract](internals.md) is the same for HTML and canvas frames.

The viewport also needs a [gesture adapter](../tests/viewport/pan.js) to combine
a pointer position with slider values. This remains a separate experiment.

The shared scheduler preserves every explicit Step while the model proposes
steps. A Step between edits uses the target in force at the time of the click.
A reset that only selects the default target can coalesce. A reset that
clears model history needs an explicit command or a fresh run.

Playback speed sets the interval for automatic steps. Pause leaves explicit
steps and edits in order. Simulation time belongs to the model.
A `.refine` computes a better observation of the same target and does not
advance simulation time. Recorded sequences can seek without running Lean.
Live and recorded views can share controls without sharing a clock or a
worker lifetime.

Each 256 × 192 RGBA frame transfers 192 KiB, even on a cache hit. A changed
palette can affect every pixel. For a fixed bitmap with moving annotations,
measure a retained background plus fresh commands separately before adding
a partial-frame protocol. The experiment makes no change to the frame format.
