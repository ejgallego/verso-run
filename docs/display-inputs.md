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
python3 -m http.server 8830 --bind 127.0.0.1 --directory _out/viewport
```

Open [the local explorer](http://127.0.0.1:8830/). Raise the iteration limit
from 16 to 64 and lower it to 32. The colors change while the count of orbit
updates stays fixed. Drag the canvas or focus it and press an arrow key.
Changing the sampled coordinates starts a new field. Stop retires the worker.
Run starts a fresh session with the current controls. Reset selects the
original target.

The [fixture](../tests/viewport/) is a standalone VIR client. It reuses the
Mandelbrot computation, canvas renderer and playback scheduler. The published
`leanRun` form, Cast preview and their compiler contracts still use one slider.

## Where the state lives

| Owner | State and responsibility |
| --- | --- |
| Browser | Accumulate pointer and keyboard movement, convert CSS coordinates to image pixels, and retain the newest desired target. |
| Lean | Bound the target, decide when the field is reusable, advance unfinished orbits, and choose the next action. |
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

## What to generalize

Keep the pure `Display` and the typed session. At the document boundary,
try a small set of bounded controls that produce a single typed value.
Derive the expected callback signature from that type and validate the
control bindings during elaboration. A second example with two independent
parameters should test whether the design can express more than a viewport.

Keep ordered actions separate. Two clicks on “advance” mean two steps.
Replacing one with the other is wrong. A reset that only selects the default
target can coalesce. A reset that clears model history needs an explicit
command or a fresh run.

Playback speed schedules `.step`. Simulation time belongs to the model.
A `.refine` computes a better observation of the same target and does not
advance simulation time. Recorded sequences can seek without running Lean.
Live and recorded views can share controls without sharing a clock or a
worker lifetime.

Each 256 × 192 RGBA frame transfers 192 KiB, even on a cache hit. A changed
palette can affect every pixel. For a fixed bitmap with moving annotations,
measure a retained background plus fresh commands separately before adding
a partial-frame protocol. The experiment makes no change to the frame format.
