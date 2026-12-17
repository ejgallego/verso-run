import assert from "node:assert/strict";
import { Playback, DisplayPlayback } from "../web/playback.js";
let requests = [];
const player = new Playback(() => new Promise((resolve, reject) => requests.push({resolve, reject})), () => {}, 10);
const tick = () => new Promise(resolve => setTimeout(resolve, 30));
player.play(); player.play(); void player.step();
assert.equal(requests.length, 1);
player.pause(); requests[0].resolve(); await tick();
assert.equal(requests.length, 1);
assert.equal(player.pending, false);
player.play(); assert.equal(requests.length, 2);
requests[1].resolve(); await tick(); assert.equal(requests.length, 3);
assert.equal(player.pending, true);
player.reset(); player.play(); assert.equal(requests.length, 4);
requests[2].resolve(); await tick();
assert.equal(player.pending, true); assert.equal(requests.length, 4);
player.pause(); requests[3].resolve(); await tick();
assert.equal(player.pending, false); assert.equal(requests.length, 4);
void player.step(); assert.equal(requests.length, 5);
requests[4].reject(new Error("worker failed")); await tick();
assert.equal(player.playing, false); assert.equal(player.pending, false);
player.reset();
console.log("automaton scheduling preserves backpressure, pause, reset generations and failure recovery");

// Control the clock separately from frame completion. Changing the delay
// replaces a scheduled tick and never starts work during presentation.
const timers = new Map();
const { setTimeout: schedule, clearTimeout: cancel } = globalThis;
globalThis.setTimeout = (callback, ms) => { timers.set(callback, ms); return callback; };
globalThis.clearTimeout = callback => timers.delete(callback);
try {
  const pending = [];
  const recording = new Playback(() => new Promise(resolve => pending.push(resolve)), () => {}, 1000);
  recording.play();
  recording.setDelay(500);
  assert.equal(pending.length, 1);
  assert.equal(timers.size, 0);
  pending.shift()(true);
  await Promise.resolve();
  assert.deepEqual([...timers.values()], [500]);
  recording.setDelay(100);
  assert.deepEqual([...timers.values()], [100]);
  recording.play();
  assert.equal(pending.length, 0);
  const [tick] = timers.keys();
  tick();
  assert.equal(pending.length, 1);
  pending.shift()(false);
  await Promise.resolve();
  assert.equal(recording.playing, false);
  assert.equal(timers.size, 0);
  assert.throws(() => recording.setDelay(0), RangeError);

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
  let finish, fail;
  const live = new DisplayPlayback(value => new Promise((resolve, reject) => {
    sent.push(value);
    finish = resolve;
    fail = reject;
  }));
  const runNext = () => {
    assert.deepEqual([...timers.values()], [0]);
    return timers.keys().next().value();
  };
  live.commit("idle");
  assert.equal(timers.size, 0);
  live.retarget("1");
  live.retarget("2");
  const first = runNext();
  live.retarget("3");
  live.retarget("4");
  live.commit("refine");
  assert.equal(timers.size, 0);
  finish();
  await first;
  live.suspend(true);
  assert.equal(timers.size, 0);
  live.suspend(false);
  const second = runNext();
  assert.deepEqual(sent, ["2", "4"]);
  live.commit("refine");
  finish();
  await second;
  const refinement = runNext();
  assert.deepEqual(sent, ["2", "4", null]);
  live.commit("step");
  finish();
  await refinement;
  assert.equal(timers.size, 0);
  live.suspend(true);
  live.play();
  await live.step();
  assert.equal(live.playing, false);
  assert.equal(live.pending, false);
  assert.equal(timers.size, 0);
  live.suspend(false);

  // The host waits for a new frame after each command.
  const drain = async expected => {
    for (const command of expected) {
      const next = runNext();
      assert.deepEqual(sent.shift(), command);
      live.commit("step");
      finish();
      await next;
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
  const one = runNext();
  live.play();
  live.commit("step");
  finish();
  await one;
  assert.deepEqual(sent.shift(), null);
  assert.deepEqual([...timers.values()], [0]);
  live.pause();
  await drain([null, null]);

  live.retarget([7, 2]);
  live.requestStep();
  live.retarget([7, 6]);
  const edit = runNext();
  live.play();
  live.commit("step");
  finish();
  await edit;
  assert.deepEqual(sent.shift(), [7, 2]);
  live.pause();
  live.suspend(true);
  assert.equal(timers.size, 0);
  live.suspend(false);
  await drain([null, [7, 6]]);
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
  await drain([[3, 2], null, null, [4, 5]]);
  live.requestStep();
  live.requestStep();
  const last = runNext();
  live.commit("idle");
  finish();
  await last;
  assert.equal(timers.size, 0);
  live.commit("step");
  const manual = live.step();
  live.retarget("5");
  live.commit("done");
  finish();
  await manual;
  live.retarget("6");
  assert.equal(timers.size, 0);
  live.reset();
  live.commit("refine");
  const retired = runNext();
  live.reset();
  finish();
  await retired;
  assert.equal(timers.size, 0);
  live.commit("refine");
  const failed = runNext();
  fail(new Error("worker failed"));
  await failed;
  assert.equal(timers.size, 0);
  console.log("display coalesces targets, respects visibility, and stops on reset, completion or failure");
} finally {
  globalThis.setTimeout = schedule;
  globalThis.clearTimeout = cancel;
}
console.log("recorded playback changes pace without overlapping and stops at completion");
