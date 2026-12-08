import assert from "node:assert/strict";
import { normalizeResult, defaultNormalizeResult } from "../web/result.js";
import { ResultView } from "../web/result-view.js";
import { scalarKind, presentationKind, presenterKey, sameForm } from "../web/contract.js";

const moduleUrl = source => `data:text/javascript,${encodeURIComponent(source)}`;
const tick = () => new Promise(resolve => setImmediate(resolve));
async function until(predicate) {
  for (let i = 0; i < 100; ++i) { if (predicate()) return; await tick(); }
  assert.fail("Fixture did not reach its checkpoint");
}
const packetForm = { input: { kind: "uint64" }, presentation: { kind: "custom", resultType: "Fixture.Packet" } };
const description = { program: "Fixture", declaration: "Fixture.packet", callable: "Fixture.packet",
  form: packetForm };
assert.equal(scalarKind(description.form), "uint64");
assert.equal(presentationKind(description.form), "custom");
assert.equal(presenterKey(description.form), "Fixture.Packet");
assert.equal(sameForm(packetForm, {
  presentation: { resultType: "Fixture.Packet", kind: "custom" },
  input: { kind: "uint64" },
}), true);
for (const form of [
  { input: "nat", presenter: "Fixture.Packet" },
  { input: { kind: "nat" }, presentation: { kind: "custom", resultType: "" } },
  { input: { kind: "html" }, presentation: { kind: "custom", resultType: "Packet" } },
  { input: { kind: "nat" }, presentation: { kind: "custom", resultType: "Packet" }, extra: true },
  { input: { kind: "nat" } },
])
  assert.throws(() => scalarKind(form), /Unsupported/);

const normalizer = moduleUrl(`export function normalizeResult(value, desc, { signal }) {
  if (!(signal instanceof AbortSignal)) throw new Error("Missing signal");
  value.label = "owned";
  desc.declaration = "mutated";
  desc.form.presentation.resultType = "Mutated";
  return { result:value, transfer:[value.bytes.buffer] };
}`);
const original = {label:"runtime", bytes:new Uint8Array([255,0])};
const packet = await normalizeResult(normalizer, original, description);
assert.equal(original.label, "runtime");
assert.equal(description.declaration, "Fixture.packet");
assert.equal(description.form.presentation.resultType, "Fixture.Packet");
const posted = structuredClone(packet.result, {transfer:packet.transfer});
assert.deepEqual([...posted.bytes], [255,0]);
assert.deepEqual([...original.bytes], [255,0]);
assert.equal(packet.result.bytes.buffer.byteLength, 0);
for (const [body, reason] of [
  ["return value", /result, transfer/],
  ["return {result:value,transfer:value.bytes.buffer}", /unique ArrayBuffers/],
  ["return {result:value,transfer:[value.bytes.buffer,value.bytes.buffer]}", /unique ArrayBuffers/],
  ["return {result:value,transfer:[new ArrayBuffer(4)]}", /reachable/],
  ["throw new Error('normalizer exploded')", /normalizer exploded/],
]) await assert.rejects(normalizeResult(moduleUrl(`export function normalizeResult(value){${body}}`), original, description), reason);
await assert.rejects(normalizeResult(moduleUrl(`export const other = 1;`), original, description), /must export normalizeResult/);
for (const thrown of ["'string failure'", "null"]) {
  let caught = Symbol("none");
  try {
    await normalizeResult(moduleUrl(`export function normalizeResult(){ throw ${thrown}; }`), original, description);
  } catch (error) { caught = error; }
  assert.equal(caught, thrown === "null" ? null : "string failure");
}
const graph = await normalizeResult(moduleUrl(`export function normalizeResult(value) {
  const result = {map:new Map([[value.bytes, new Set([value.bytes.buffer])]])};
  result.self = result;
  return {result, transfer:[value.bytes.buffer]};
}`), original, description);
assert.equal(graph.result.self, graph.result);
assert.equal(graph.transfer.length, 1);
// Default worker normalization (when workerModule is omitted) clones and transfers reachable buffers without detaching runtime storage.
const defaultPacket = defaultNormalizeResult(original);
assert.equal(defaultPacket.transfer.length, 1);
const defaultPosted = structuredClone(defaultPacket.result, {transfer: defaultPacket.transfer});
assert.deepEqual([...defaultPosted.bytes], [255, 0]);
assert.deepEqual([...original.bytes], [255, 0]);
assert.equal(defaultPacket.result.bytes.buffer.byteLength, 0);
console.log("PASS custom input projection, default & custom normalization, owned clone, signal, error handling and reachable unique transfers");

const messages = [];
globalThis.onmessage = null;
globalThis.postMessage = (data, transfer = []) => messages.push(structuredClone(data, {transfer}));
globalThis.fixtureRaw = original;
globalThis.fixtureDisposeError = null;
let runtime = moduleUrl(`export async function createProgram(options) {
  globalThis.fixtureOptions = options;
  return {
    call(){return globalThis.fixtureRaw},
    dispose(){
      globalThis.fixtureDisposed=true;
      if (globalThis.fixtureDisposeError) throw globalThis.fixtureDisposeError;
    }
  };
}`);
await import("../web/worker.js?custom-result-fixture");
const programRequest = {runtimeModule:runtime, runtimeManifest:"https://fixture/runtime.json",
  programManifest:"https://fixture/program.json", expectedExport:{independent:true},resultModule:normalizer};
await globalThis.onmessage({data:{operation:"invoke",requestId:1,description,programRequest,input:"255"}});
assert.deepEqual(globalThis.fixtureOptions.expectedExports, {"Fixture.packet":{independent:true}});
assert.equal(messages.at(-1).state, "success");
assert.deepEqual([...messages.at(-1).result.bytes], [255,0]);
assert.deepEqual([...original.bytes], [255,0]);
// Reordered form keys still match the worker's experiment identity.
await globalThis.onmessage({data:{operation:"invoke",requestId:2,
  description:{...description,form:{presentation:{resultType:"Fixture.Packet",kind:"custom"},input:{kind:"uint64"}}},
  programRequest,input:"255"}});
assert.equal(messages.at(-1).state, "success");
await globalThis.onmessage({data:{operation:"invoke",requestId:3,
  description:{...description,form:{input:{kind:"uint64"},presentation:{kind:"custom",resultType:"Other"}}},programRequest,input:"1"}});
assert.equal(messages.at(-1).state, "failed");
assert.match(messages.at(-1).error, /identity changed/);
assert.equal(globalThis.fixtureDisposed, true);
// Primitive and null throws in normalizeResult (even when program.dispose() also throws) never crash the worker.
for (const [label, literal] of [["string", "'raw string throw'"], ["null", "null"]]) {
  globalThis.fixtureDisposeError = "dispose string throw";
  const throwingNormalizer = moduleUrl(`export function normalizeResult() { throw ${literal}; }`);
  await globalThis.onmessage({data:{operation:"invoke",requestId:10,description,
    programRequest:{...programRequest,resultModule:throwingNormalizer},input:"1"}});
  assert.equal(messages.at(-1).state, "failed");
  assert.match(messages.at(-1).error, label === "null" ? /Details: null/ : /raw string throw/);
  assert.match(messages.at(-1).error, /Cleanup: dispose string throw/);
}
globalThis.fixtureDisposeError = null;
// Worker with omitted resultModule uses defaultNormalizeResult cleanly without detaching runtime storage.
await globalThis.onmessage({data:{operation:"invoke",requestId:11,description,
  programRequest:{runtimeModule:runtime, runtimeManifest:"https://fixture/runtime.json",
    programManifest:"https://fixture/program.json", expectedExport:{independent:true}}, input:"7"}});
assert.equal(messages.at(-1).state, "success");
assert.deepEqual([...messages.at(-1).result.bytes], [255, 0]);
assert.deepEqual([...original.bytes], [255, 0]);
console.log("PASS stock worker forwards independent signatures, supports optional workerModule, enforces key-order-independent identity, and formats primitive/null errors safely");

const counters = globalThis.fixtureRenderer = {
  mounts:0, shows:0, clear:0, pause:0, resume:0, dispose:0, signals:[], slotHiddenDuringShow:[],
};
const renderer = moduleUrl(`export function mount(slot, {signal}) {
  ++globalThis.fixtureRenderer.mounts;
  globalThis.fixtureRenderer.placement = signal;
  return {
    show(value,{signal}) {
      ++globalThis.fixtureRenderer.shows;
      globalThis.fixtureRenderer.signals.push(signal);
      globalThis.fixtureRenderer.slotHiddenDuringShow.push(slot.hidden);
      return globalThis.fixtureRenderer.pending;
    },
    clear(){++globalThis.fixtureRenderer.clear},
    pause(){++globalThis.fixtureRenderer.pause},
    resume(){++globalThis.fixtureRenderer.resume},
    dispose(){++globalThis.fixtureRenderer.dispose}
  };
}`);
const slot = {hidden:true, replaceChildren(){}};
const lifetime = new AbortController(), errors = [];
const view = new ResultView(slot, lifetime.signal, error => errors.push(error));
assert.equal(await view.show({bytes:[1]}, {rendererUrl: renderer}), true);
assert.equal(view.stoppable, true);
assert.equal(counters.slotHiddenDuringShow.at(-1), false);
assert.equal(slot.hidden, false);
const shownSignal = counters.signals.at(-1);
// Pausing an already-shown result does NOT abort its signal or re-call show() on resume; calls optional resume().
view.pause();
assert.equal(shownSignal.aborted, false);
assert.equal(counters.pause, 1);
assert.equal(await view.resume(), false);
assert.equal(counters.mounts, 1);
assert.equal(counters.shows, 1);
assert.equal(counters.resume, 1);
assert.equal(shownSignal.aborted, false);
// Pausing during an in-flight show() DOES abort and resume() re-triggers show().
let release;
counters.pending = new Promise(resolve => {release=resolve});
const inflight = view.show({bytes:[2]}, {rendererUrl: renderer});
await until(() => counters.signals.length === 2);
view.pause();
assert.equal(await inflight, false);
assert.equal(counters.signals.at(-1).aborted, true);
assert.equal(slot.hidden, true);
release(); await tick();
counters.pending = undefined;
assert.equal(await view.resume(), true);
assert.equal(counters.shows, 3);
assert.equal(counters.signals.at(-1).aborted, false);
assert.equal(slot.hidden, false);
// Clearing retires and clears once; subsequent dispose() does NOT double-call clear().
view.clear();
assert.equal(counters.clear, 1);
assert.equal(counters.signals.at(-1).aborted, true);
assert.equal(view.hasValue, false);
assert.equal(slot.hidden, true);
lifetime.abort(); view.dispose();
assert.equal(counters.clear, 1);
assert.equal(counters.dispose, 1);
assert.deepEqual(errors, []);
console.log("PASS stable slot visibility before show, pause/resume shown vs in-flight semantics, and non-duplicated clear on dispose");

// Minimal { show, clear }-only presenter: stoppable is false once shown; pause/resume/dispose work via Scope RAII.
{
  let slotCleared = 0;
  const minSlot = {hidden:true, replaceChildren(){ ++slotCleared; }};
  const minLife = new AbortController();
  const minErrors = [];
  globalThis.minState = {mountSignal: null, shownValues: [], cleared: 0};
  const minimalUrl = moduleUrl(`export function mount(slot, {signal}) {
    globalThis.minState.mountSignal = signal;
    return {
      show(value) { globalThis.minState.shownValues.push(value); },
      clear() { ++globalThis.minState.cleared; }
    };
  }`);
  const minView = new ResultView(minSlot, minLife.signal, e => minErrors.push(e));
  assert.equal(await minView.show({bars:[1,2,3]}, {rendererUrl: minimalUrl}), true);
  assert.equal(minView.stoppable, false);
  assert.deepEqual(globalThis.minState.shownValues, [{bars:[1,2,3]}]);
  minView.pause();
  assert.equal(await minView.resume(), false);
  minLife.abort();
  minView.dispose();
  assert.equal(globalThis.minState.mountSignal.aborted, true);
  assert.equal(globalThis.minState.cleared, 0);
  assert.ok(slotCleared >= 1);
  assert.deepEqual(minErrors, []);
  console.log("PASS minimal { show, clear } presenter has stoppable=false once shown and cleans up via Scope RAII");
}

// Mount failures: throw, incomplete hooks (scope aborted before dispose), invalid optional hook, and synchronous reentrant disposal during mount().
{
  const mountErrors = [];
  const vThrow = new ResultView({hidden:true, replaceChildren(){}}, new AbortController().signal, e => mountErrors.push(e));
  assert.equal(await vThrow.show({}, {rendererUrl: moduleUrl(`export function mount(){ throw new Error("mount failed"); }`)}), false);
  assert.match(mountErrors.at(-1).message, /mount failed/);
  vThrow.dispose();

  globalThis.incompleteOrder = [];
  const vIncomplete = new ResultView({hidden:true, replaceChildren(){}}, new AbortController().signal, e => mountErrors.push(e));
  const incompleteUrl = moduleUrl(`export function mount(slot, {signal}) {
    return { dispose() { globalThis.incompleteOrder.push(signal.aborted); } };
  }`);
  assert.equal(await vIncomplete.show({}, {rendererUrl: incompleteUrl}), false);
  assert.deepEqual(globalThis.incompleteOrder, [true]);
  assert.match(mountErrors.at(-1).message, /show and clear/);
  vIncomplete.dispose();

  const vBadOpt = new ResultView({hidden:true, replaceChildren(){}}, new AbortController().signal, e => mountErrors.push(e));
  assert.equal(await vBadOpt.show({}, {rendererUrl: moduleUrl(`export function mount(){ return { show(){}, clear(){}, pause: 123 }; }`)}), false);
  assert.match(mountErrors.at(-1).message, /optional hooks/);
  vBadOpt.dispose();

  globalThis.reentrantDisposed = [];
  const reentrantLife = new AbortController();
  let vReentrant;
  globalThis.triggerReentrantDispose = () => { reentrantLife.abort(); vReentrant.dispose(); };
  vReentrant = new ResultView({hidden:true, replaceChildren(){}}, reentrantLife.signal, e => mountErrors.push(e));
  const reentrantUrl = moduleUrl(`export function mount(slot, {signal}) {
    globalThis.triggerReentrantDispose();
    return {
      show(){ globalThis.reentrantShowed = true; },
      clear(){}, pause(){},
      dispose(){ globalThis.reentrantDisposed.push(signal.aborted); }
    };
  }`);
  assert.equal(await vReentrant.show({}, {rendererUrl: reentrantUrl}), false);
  assert.equal(globalThis.reentrantShowed, undefined);
  assert.deepEqual(globalThis.reentrantDisposed, [true]);
  assert.equal(vReentrant.renderer, null);
  console.log("PASS mount throw, incomplete/invalid hooks with abort-before-dispose, and synchronous reentrant disposal during mount");
}

// renderer.show() throwing an Error and throwing a primitive string.
{
  const showErrors = [];
  const showSlot = {hidden:true, replaceChildren(){}};
  const vErr = new ResultView(showSlot, new AbortController().signal, e => showErrors.push(e));
  const errUrl = moduleUrl(`export function mount() {
    return { show(v){ if (v === 1) throw new Error("show boom"); throw "primitive show boom"; },
      clear(){}, pause(){}, dispose(){} };
  }`);
  assert.equal(await vErr.show(1, {rendererUrl: errUrl}), false);
  assert.equal(showSlot.hidden, true);
  assert.match(showErrors.at(-1).message, /show boom/);
  assert.equal(await vErr.show(2, {rendererUrl: errUrl}), false);
  assert.equal(showSlot.hidden, true);
  assert.match(showErrors.at(-1).message, /primitive show boom/);
  vErr.dispose();
  console.log("PASS renderer.show() Error and primitive string throws restore hidden slot and report formatted errors");
}

const timers = [], realSetTimeout = globalThis.setTimeout, realClearTimeout = globalThis.clearTimeout;
globalThis.setTimeout = (callback, delay, ...rest) => delay === 15000 ? (timers.push(callback), -1) : realSetTimeout(callback, delay, ...rest);
globalThis.clearTimeout = timer => {if (timer !== -1) realClearTimeout(timer)};
try {
  let finish;
  globalThis.fixtureImport = new Promise(resolve => {finish=resolve});
  const held = moduleUrl(`await globalThis.fixtureImport; export function mount(){ globalThis.lateMount=true; }`);
  const v = new ResultView(slot, new AbortController().signal, error => errors.push(error));
  const showing = v.show({}, {rendererUrl: held});
  await tick();
  timers.at(-1)();
  assert.equal(await showing, false);
  assert.match(errors.at(-1).message, /timed out/);
  finish(); await tick(); await tick();
  assert.equal(globalThis.lateMount, undefined);
  console.log("PASS held renderer import deadline settles without release and late completion cannot mount");

  // renderer.show() 15s timeout aborts its signal and reports timeout.
  let neverFinishShow;
  globalThis.fixtureSlowShow = new Promise(resolve => { neverFinishShow = resolve; });
  globalThis.fixtureSlowShowSignal = null;
  const slowShowUrl = moduleUrl(`export function mount() {
    return {
      show(value, {signal}) { globalThis.fixtureSlowShowSignal = signal; return globalThis.fixtureSlowShow; },
      clear(){}, pause(){}, dispose(){}
    };
  }`);
  const slowSlot = {hidden:true, replaceChildren(){}};
  const slowErrors = [];
  const vSlow = new ResultView(slowSlot, new AbortController().signal, e => slowErrors.push(e));
  const slowShowing = vSlow.show({}, {rendererUrl: slowShowUrl});
  await until(() => globalThis.fixtureSlowShowSignal !== null);
  timers.at(-1)();
  assert.equal(await slowShowing, false);
  assert.equal(globalThis.fixtureSlowShowSignal.aborted, true);
  assert.equal(slowSlot.hidden, true);
  assert.match(slowErrors.at(-1).message, /timed out/);
  neverFinishShow();
  vSlow.dispose();
  console.log("PASS renderer.show() deadline aborts result signal, hides slot, and reports timeout");

  let makeVisible;
  globalThis.fixtureHiddenImport = new Promise(resolve => {makeVisible=resolve});
  const delayed = moduleUrl(`await globalThis.fixtureHiddenImport; export {mount} from ${JSON.stringify(renderer)};`);
  const hidden = new ResultView(slot, new AbortController().signal, error => errors.push(error));
  const initial = hidden.show({bytes:[3]}, {rendererUrl: delayed});
  await tick();
  hidden.pause();
  assert.equal(await initial, false);
  assert.equal(hidden.hasValue, true);
  assert.equal(hidden.shown, false);
  counters.pending = undefined;
  const restored = hidden.resume();
  makeVisible();
  assert.equal(await restored, true);
  assert.equal(hidden.shown, true);
  assert.equal(slot.hidden, false);
  hidden.dispose();
  console.log("PASS hiding the first held renderer import retains the completed result and re-presents it on visibility");

  let rejectNormalization;
  globalThis.fixtureNormalization = new Promise((_, reject) => {rejectNormalization=reject});
  globalThis.fixtureNormalizationSignal = null;
  const delayedNormalizer = moduleUrl(`export const normalizeResult = (value, desc, { signal }) => {
    globalThis.fixtureNormalizationSignal = signal;
    return globalThis.fixtureNormalization;
  };`);
  const normalizing = normalizeResult(delayedNormalizer, original, description);
  await until(() => globalThis.fixtureNormalizationSignal !== null);
  assert.equal(globalThis.fixtureNormalizationSignal.aborted, false);
  timers.at(-1)();
  assert.equal(globalThis.fixtureNormalizationSignal.aborted, true);
  await assert.rejects(normalizing, /timed out/);
  rejectNormalization(new Error("Late normalizer failure"));
  await tick();
  console.log("PASS asynchronous normalization deadline aborts signal, settles, and observes late rejection");
} finally {
  globalThis.setTimeout = realSetTimeout;
  globalThis.clearTimeout = realClearTimeout;
}
