import assert from "node:assert/strict";
import { Playback } from "../web/playback.js";
import { LivePlayer } from "../web/live.js";
import { openPlayback } from "./playback-runtime.mjs";
const program = await openPlayback();
const player = send => new LivePlayer(program, send, () => {}, {
  display: true, delay: 200, hidden: false, fail: assert.fail,
});
// Control the clock separately from frame completion. Changing the delay
// replaces a scheduled tick and never starts work during presentation.
const timers = new Map();
const { setTimeout: schedule, clearTimeout: cancel } = globalThis;
globalThis.setTimeout = (callback, ms) => { timers.set(callback, ms); return callback; };
globalThis.clearTimeout = callback => timers.delete(callback);
try {
  let count = 0;
  const recording = new Playback(() => ++count, () => {}, 1000);
  recording.play();
  recording.setDelay(500);
  recording.step();
  assert.equal(count, 1);
  assert.equal(timers.size, 0);
  recording.finish();
  assert.deepEqual([...timers.values()], [500]);
  recording.setDelay(100);
  assert.deepEqual([...timers.values()], [100]);
  recording.play();
  assert.equal(count, 1);
  const [tick] = timers.keys();
  tick();
  assert.equal(count, 2);
  recording.reset();
  assert.equal(recording.playing, false);
  assert.equal(timers.size, 0);
  assert.throws(() => recording.setDelay(0), RangeError);

  const stopped = new Playback(assert.fail, () => { if (stopped.playing) stopped.reset(); });
  stopped.play();
  assert.equal(stopped.pending, false, "Stop from Play listener must prevent dispatch");

  // Only an adjacent target can supersede a frame. A Step queued
  // before the next target and terminal replies must always be shown.
  const drag = player(() => {});
  drag.event("present", "step");
  drag.event("edit", [1]);
  assert.equal(drag.event("present", "step"), false);
  assert.equal(drag.event("present", "step"), true);
  drag.event("restart");
  drag.event("present", "step");
  drag.event("edit", [2]);
  assert.equal(drag.event("present", "refine"), false);
  assert.equal(drag.toolbar.mode, "playback", "a skipped paint keeps the visible controls");
  assert.equal(drag.toolbar.activity, "advancing");
  drag.event("restart");
  drag.event("present", "step");
  drag.event("step");
  drag.event("edit", [3]);
  assert.equal(drag.event("present", "step"), true);
  drag.event("restart");
  for (const end of ["done", "error"]) {
    drag.event("present", "idle");
    drag.event("edit", [4]);
    assert.equal(drag.event("present", end), true);
    assert.equal(drag.toolbar.mode, "finished");
    assert.equal(drag.toolbar.activity, end === "done" ? "complete" : "failed");
    assert.equal(timers.size, 0);
    drag.event("restart");
  }

  const sent = [];
  const advance = { kind: "advance" };
  const dispatch = value => ({ kind: "dispatch", value });
  const live = player(value => sent.push(value));
  const runNext = () => {
    assert.deepEqual([...timers.values()], [0]);
    return timers.keys().next().value();
  };
  live.event("present", "idle");
  assert.equal(live.toolbar.mode, "adjust");
  assert.equal(live.toolbar.activity, "ready");
  assert.equal(timers.size, 0);
  live.event("edit", "1");
  live.event("edit", "2");
  runNext();
  live.event("edit", "3");
  live.event("edit", "4");
  assert.equal(timers.size, 0);
  live.event("present", "refine");
  live.event("suspend", true);
  assert.equal(live.toolbar.activity, "paused");
  assert.equal(timers.size, 0);
  live.event("suspend", false);
  assert.equal(live.toolbar.activity, "updating");
  runNext();
  assert.deepEqual(sent, [dispatch("2"), dispatch("4")]);
  live.event("present", "refine");
  assert.equal(live.toolbar.mode, "adjust");
  assert.equal(live.toolbar.activity, "updating");
  runNext();
  assert.deepEqual(sent, [dispatch("2"), dispatch("4"), advance]);
  live.event("present", "step");
  assert.equal(timers.size, 0);
  live.event("suspend", true);
  live.event("toggle");
  live.event("step");
  assert.equal(live.toolbar.activity, "paused");
  assert.equal(live.toolbar.canStep, false);
  assert.equal(timers.size, 0);
  live.event("suspend", false);

  // The host waits for a new frame after each command.
  const drain = expected => {
    for (const command of expected) {
      runNext();
      assert.deepEqual(sent.shift(), command);
      live.event("present", "step");
    }
    assert.equal(timers.size, 0);
  };
  // Delay and Pause govern automatic ticks, even when Play starts while
  // a manually requested transition is still being presented.
  sent.length = 0;
  live.event("step");
  live.event("step");
  live.event("step");
  live.event("delay", 2000);
  runNext();
  live.event("toggle");
  live.event("present", "step");
  assert.deepEqual(sent.shift(), advance);
  assert.deepEqual([...timers.values()], [0]);
  live.event("toggle");
  drain([advance, advance]);

  live.event("edit", [7, 2]);
  live.event("step");
  live.event("edit", [7, 6]);
  runNext();
  live.event("toggle");
  live.event("present", "step");
  assert.deepEqual(sent.shift(), dispatch([7, 2]));
  live.event("toggle");
  live.event("suspend", true);
  assert.equal(timers.size, 0);
  live.event("suspend", false);
  drain([advance, dispatch([7, 6])]);
  live.event("step");
  live.event("restart");
  assert.equal(timers.size, 0);
  live.event("present", "step");

  // A Step is an ordering boundary. Adjacent edits can still coalesce.
  live.event("edit", [1, 2]);
  live.event("edit", [3, 2]);
  live.event("step");
  live.event("step");
  live.event("edit", [4, 2]);
  live.event("edit", [4, 5]);
  drain([dispatch([3, 2]), advance, advance, dispatch([4, 5])]);
  live.event("step");
  live.event("step");
  runNext();
  live.event("present", "idle");
  assert.equal(timers.size, 0);
  live.event("present", "step");
  live.event("step");
  runNext();
  live.event("edit", "5");
  live.event("present", "done");
  live.event("edit", "6");
  assert.equal(timers.size, 0);
  live.event("restart");
  live.event("present", "refine");
  runNext();
  live.event("restart");
  assert.equal(timers.size, 0);
  sent.length = 0;
  const target = { window: { x: 132, y: 14 }, limit: 10 };
  live.event("present", "step");
  live.event("edit", target);
  live.event("step");
  live.event("edit", [23]);
  runNext();
  assert.equal(sent.shift().value, target, "the opaque target retains its identity through VIR");
  assert.equal(live.toolbar.canStep, true, "a display can queue Step during an edit");
  live.event("present", "step");
  drain([advance, dispatch([23])]);
  live.dispose();
  drag.dispose();
  console.log("display coalesces targets, respects visibility, and stops on reset or completion");
} finally {
  program.dispose();
  globalThis.setTimeout = schedule;
  globalThis.clearTimeout = cancel;
}
console.log("recorded playback changes pace without overlapping and stops at completion");
