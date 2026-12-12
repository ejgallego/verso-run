import assert from "node:assert/strict";
import { Playback } from "../web/playback.js";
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
} finally {
  globalThis.setTimeout = schedule;
  globalThis.clearTimeout = cancel;
}
console.log("recorded playback changes pace without overlapping and stops at completion");
