import assert from "node:assert/strict";
import { Playback, DisplayPlayback } from "../web/playback.js";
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
  recording.finish(false);
  assert.equal(recording.playing, false);
  assert.equal(timers.size, 0);
  assert.throws(() => recording.setDelay(0), RangeError);

  const stopped = new Playback(assert.fail, () => { if (stopped.playing) stopped.reset(); });
  stopped.play();
  assert.equal(stopped.pending, false, "Stop from Play listener must prevent dispatch");

  // Only an adjacent target can supersede a frame. A Step queued
  // before the next target and terminal replies must always be shown.
  const drag = new DisplayPlayback(() => {});
  drag.commit("step");
  drag.retarget([1]);
  assert.equal(drag.acceptFrame("step"), false);
  assert.equal(drag.acceptFrame("step"), true);
  drag.reset();
  drag.commit("step");
  drag.retarget([2]);
  assert.equal(drag.acceptFrame("refine"), false);
  drag.reset();
  drag.commit("step");
  drag.requestStep();
  drag.retarget([3]);
  assert.equal(drag.acceptFrame("step"), true);
  drag.reset();
  for (const end of ["done", "error"]) {
    drag.commit("idle");
    drag.retarget([4]);
    assert.equal(drag.acceptFrame(end), true);
    drag.commit(end);
    assert.equal(timers.size, 0);
    drag.reset();
  }

  const sent = [];
  const live = new DisplayPlayback(value => sent.push(value));
  const runNext = () => {
    assert.deepEqual([...timers.values()], [0]);
    return timers.keys().next().value();
  };
  live.commit("idle");
  assert.equal(timers.size, 0);
  live.retarget("1");
  live.retarget("2");
  runNext();
  live.retarget("3");
  live.retarget("4");
  assert.equal(timers.size, 0);
  live.commit("refine");
  live.suspend(true);
  assert.equal(timers.size, 0);
  live.suspend(false);
  runNext();
  assert.deepEqual(sent, ["2", "4"]);
  live.commit("refine");
  runNext();
  assert.deepEqual(sent, ["2", "4", null]);
  live.commit("step");
  assert.equal(timers.size, 0);
  live.suspend(true);
  live.play();
  live.step();
  assert.equal(live.playing, false);
  assert.equal(live.pending, false);
  assert.equal(timers.size, 0);
  live.suspend(false);

  // The host waits for a new frame after each command.
  const drain = expected => {
    for (const command of expected) {
      runNext();
      assert.deepEqual(sent.shift(), command);
      live.commit("step");
    }
    assert.equal(timers.size, 0);
  };
  // Delay and Pause govern automatic ticks, even when Play starts while
  // a manually requested transition is still being presented.
  sent.length = 0;
  live.requestStep();
  live.requestStep();
  live.requestStep();
  live.setDelay(2000);
  runNext();
  live.play();
  live.commit("step");
  assert.deepEqual(sent.shift(), null);
  assert.deepEqual([...timers.values()], [0]);
  live.pause();
  drain([null, null]);

  live.retarget([7, 2]);
  live.requestStep();
  live.retarget([7, 6]);
  runNext();
  live.play();
  live.commit("step");
  assert.deepEqual(sent.shift(), [7, 2]);
  live.pause();
  live.suspend(true);
  assert.equal(timers.size, 0);
  live.suspend(false);
  drain([null, [7, 6]]);
  live.requestStep();
  live.reset();
  assert.equal(timers.size, 0);
  live.commit("step");

  // A Step is an ordering boundary. Adjacent edits can still coalesce.
  live.retarget([1, 2]);
  live.retarget([3, 2]);
  live.requestStep();
  live.requestStep();
  live.retarget([4, 2]);
  live.retarget([4, 5]);
  drain([[3, 2], null, null, [4, 5]]);
  live.requestStep();
  live.requestStep();
  runNext();
  live.commit("idle");
  assert.equal(timers.size, 0);
  live.commit("step");
  live.step();
  live.retarget("5");
  live.commit("done");
  live.retarget("6");
  assert.equal(timers.size, 0);
  live.reset();
  live.commit("refine");
  runNext();
  live.reset();
  assert.equal(timers.size, 0);
  console.log("display coalesces targets, respects visibility, and stops on reset or completion");
} finally {
  globalThis.setTimeout = schedule;
  globalThis.clearTimeout = cancel;
}
console.log("recorded playback changes pace without overlapping and stops at completion");
