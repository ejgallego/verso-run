import { createControllerOwner, prepareController } from "../web/live.js";
import { openPlayback } from "./playback-runtime.mjs";
import { editorBackend } from "../web/cast/backend.js";
import { singleFlight } from "../web/lifetime.js";
import assert from "node:assert/strict";

const stringForm = { input: { kind: "string", multiline: false }, presentation: { kind: "text" } };
const automatonForm = { input: { kind: "string", multiline: false }, presentation: { kind: "automaton" } };
const customForm = { input: { kind: "string", multiline: false }, presentation: { kind: "custom", resultType: "Fixture.Packet" } };
const description = { program: "Test", declaration: "Test.echo", callable: "Test.echo", form: stringForm };
const signature = { args: [{ native: {type: {tag: "string"}}, value: {tag: "string"} }],
  result: { native: {type: {tag: "string"}}, value: {tag: "string"} }, effect: "pure" };
const plan = { runtimeModule: "runtime.js", runtimeManifest: "runtime.json",
  playback: { pack: "playback.virres", expectedExports: { "VersoLeanRun.Playback.create": {}, "VersoLeanRun.Playback.drive": {} } },
  programs: { Test: { "Test.echo": { pack: "program.virres", expectedExport: signature } } } };
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
const checks = [];
const tick = () => new Promise(resolve => realSetTimeout(resolve, 0));
async function promptly(promise) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = realSetTimeout(() => reject(new Error("Invocation remained pending")), 250);
    })]);
  } finally { realClearTimeout(timer); }
}
const outcome = promise => promise.then(value => ({ value }), error => ({ error }));
let caseId = 0;
async function fixture({ honorAbort = true, holdWorker = false, experiment = description, onProgress } = {}) {
  const requests = [], workers = [];
  globalThis.fetch = (url, { signal } = {}) => new Promise((resolve, reject) => {
    requests.push({ signal, reject,
      reply: (body = plan, status = 200) => resolve({ ok: status === 200, status,
        json: async () => body }),
      badJson: () => resolve({ ok: true, json: async () => { throw new SyntaxError("bad JSON"); } }) });
    if (honorAbort) signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
  globalThis.Worker = class {
    constructor() { workers.push(this); }
    postMessage(data) {
      (this.messages ??= []).push(data);
      if (!holdWorker) queueMicrotask(() => this.onmessage({ data: data.operation === "open"
        ? { requestId: data.requestId, state: "opened" }
        : { requestId: data.requestId, state: "success", result: data.input } }));
    }
    terminate() { this.terminated = true; }
  };
  const { ExperimentHost } = await import(`../web/host.js?lifecycle=${++caseId}`);
  const { createSiteBackend } = await import(`../web/backend.js?lifecycle=${caseId}`);
  const backend = createSiteBackend();
  return { requests, workers, host: onState => new ExperimentHost(experiment, onState, backend, onProgress) };
}
async function test(name, run) { await run(); checks.push(name); console.log("PASS", name); }

await test("An expired shared load releases all waiters and cannot retire a retry", async () => {
  for (const lateFailure of [false, true]) {
    const loads = [], disposed = [];
    let expire;
    const cache = singleFlight(signal => new Promise((resolve, reject) =>
      loads.push({ signal, resolve, reject })), {
      timeoutMs: 15000, timeoutMessage: "Playback timeout", dispose: value => disposed.push(value),
    });
    let first, peer;
    try {
      globalThis.setTimeout = callback => { expire = callback; return 0; };
      first = cache.acquire();
      peer = cache.acquire();
    } finally { globalThis.setTimeout = realSetTimeout; }
    assert.equal(loads.length, 1);
    let retry;
    loads[0].signal.addEventListener("abort", () => { retry = cache.acquire(); });
    expire();
    await Promise.all([first, peer].map(call => assert.rejects(promptly(call), /Playback timeout/)));
    assert.equal(loads.length, 2);
    loads[1].resolve("fresh");
    assert.equal(await promptly(retry), "fresh");
    if (lateFailure) loads[0].reject(new Error("late error"));
    else loads[0].resolve("stale");
    await tick();
    assert.equal(await cache.acquire(), "fresh");
    cache.evict();
    assert.deepEqual(disposed, lateFailure ? ["fresh"] : ["stale", "fresh"]);
  }
});

await test("Cast preparation survives one cancellation and retires when the last caller stops", async () => {
  const calls = [];
  const preparation = singleFlight(signal => new Promise(resolve => calls.push({ signal, resolve })));
  const reply = { uri: "file:///test", version: 1, callable: description.callable,
    packageBase64: "AQ==", expectedExport: signature };
  const page = { ...reply, signal: new AbortController().signal, session: { call: async () => reply } };
  const backend = editorBackend(page, { preparation, expectedRuntimeContentId: "build-id" });
  const first = new AbortController(), peer = new AbortController();
  const a = backend.acquireCall(description, first.signal);
  const b = backend.acquireCall(description, peer.signal);
  await tick();
  assert.equal(calls.length, 1);
  first.abort();
  await assert.rejects(a, { name: "AbortError" });
  assert.equal(calls[0].signal.aborted, false);
  peer.abort();
  await assert.rejects(b, { name: "AbortError" });
  assert.equal(calls[0].signal.aborted, true);
  const retry = backend.acquireCall(description, page.signal);
  await tick();
  assert.equal(calls.length, 2);
  calls[1].resolve({ share: () => "new module" });
  const result = await retry;
  assert.equal(result.programRequest.expectedRuntimeContentId, "build-id");
  assert.equal(result.programRequest.preparedRuntime, "new module");
  calls[0].resolve({ share: () => "stale module" });
  await tick();
  assert.equal((await backend.acquireCall(description, page.signal)).programRequest.preparedRuntime, "new module");
  assert.equal(calls.length, 2);
});

await test("The last editor placement retires its controller without affecting peers or another session", async () => {
  const a = createControllerOwner(), b = createControllerOwner();
  const leave = a.retain(), leavePeer = a.retain(), leaveOther = b.retain();
  const acquire = owner => prepareController(openPlayback, undefined, undefined, owner);
  const [first, peer, other] = await Promise.all([acquire(a), acquire(a), acquire(b)]);
  assert.equal(first, peer);
  assert.notEqual(first, other);
  leave();
  assert.equal(peer.status, "active");
  leavePeer();
  assert.equal(peer.status, "disposed");
  assert.equal(other.status, "active");
  const remount = a.retain();
  assert.equal((await acquire(a)).status, "active");
  remount();
  leaveOther();
  assert.equal(other.status, "disposed");
});

await test("A last-waiter abort at controller settlement leaves a single live program after retry", async () => {
  for (let offset = 0; offset < 6; ++offset) {
    const first = await openPlayback();
    const abort = new AbortController();
    const attempt = outcome(prepareController(async () => first, abort.signal));
    for (let i = 0; i < offset; ++i) await Promise.resolve();
    abort.abort();
    await attempt;
    const retry = await prepareController(openPlayback);
    assert.equal(retry.status, "active");
    if (retry !== first) assert.equal(first.status, "disposed");
    retry.dispose();
  }
});

await test("Controller progress renews each waiting host's deadline until it stops", async () => {
  const { ExperimentHost, STALL_MS } = await import("../web/host.js");
  const timers = new Set();
  let progress;
  const backend = {
    async acquireCall() {
      return { openPlayback: (signal, report) => new Promise((_, reject) => {
        progress = report;
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      }) };
    },
    createWorker() {
      return { postMessage({ requestId }) { this.onmessage({ data: { requestId, state: "opened" } }); },
        terminate() {} };
    },
  };
  const host = () => new ExperimentHost({ ...description, form: automatonForm }, undefined, backend);
  const a = host(), b = host();
  globalThis.setTimeout = (fn, ms) => { assert.equal(ms, STALL_MS); timers.add(fn); return fn; };
  globalThis.clearTimeout = fn => timers.delete(fn);
  try {
    a.prepare(); b.prepare();
    await tick();
    const original = [...timers];
    assert.equal(original.length, 2);
    progress();
    assert.ok(original.every(fn => !timers.has(fn)));
    assert.equal(timers.size, 2);
    a.stop();
    progress();
    assert.equal(timers.size, 1);
    b.stop();
    progress();
    assert.equal(timers.size, 0);
  } finally {
    a.dispose(); b.dispose();
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
  }
});

await assert.rejects(prepareController(undefined), /Missing live playback contract/);
await prepareController(openPlayback);

await test("A warmed controller cannot supply a missing publication contract", async () => {
  const { requests, host } = await fixture({ experiment: { ...description, form: automatonForm } });
  const h = host(), result = outcome(h.invoke("seed"));
  requests[0].reply({ ...plan, playback: undefined });
  assert.match((await promptly(result)).error.message, /Missing live playback contract/);
  h.dispose();
});

await test("A host keeps its own checked placement even if the caller changes the source", async () => {
  const source = structuredClone(description);
  const { host, requests, workers } = await fixture({ experiment: source });
  const h = host();
  source.form.input.kind = "bool";
  source.form.presentation.kind = "html";
  source.callable = "replacement";
  const result = h.invoke("hello");
  assert.equal(requests.length, 1);
  requests[0].reply();
  assert.equal(await result, "hello");
  for (const message of workers[0].messages) assert.deepEqual(message.description, description);
  h.dispose();
  source.form.extra = true;
  assert.throws(() => host(), /Unsupported Lean Run form/);
});

await test("Stop settles before publication responds; retry starts fresh; late success creates no stale worker", async () => {
  const { requests, workers, host } = await fixture({ honorAbort: false });
  const h = host(), first = outcome(h.invoke("first"));
  h.stop();
  assert.equal((await promptly(first)).error.name, "AbortError");
  assert.equal(workers.length, 0);
  assert.equal(requests[0].signal.aborted, true);
  // Do not release the first response before checking prompt cancellation and retry.
  const retry = h.invoke("retry");
  assert.equal(requests.length, 2);
  requests[1].reply();
  assert.equal(await promptly(retry), "retry");
  requests[0].reply();
  await tick();
  assert.equal(workers.length, 1);
  assert.equal(await h.invoke("cached"), "cached");
  assert.equal(requests.length, 2);
  h.dispose();
});

await test("Stopping one simultaneous placement preserves the other's shared acquisition", async () => {
  const { requests, workers, host } = await fixture();
  const a = host(), b = host();
  const first = outcome(a.invoke("first")), second = b.invoke("second");
  assert.equal(requests.length, 1);
  a.stop();
  assert.equal((await promptly(first)).error.name, "AbortError");
  assert.equal(requests[0].signal.aborted, false);
  assert.equal(workers.length, 0);
  requests[0].reply();
  assert.equal(await promptly(second), "second");
  assert.equal(await a.invoke("retry"), "retry");
  assert.equal(workers.length, 2);
  assert.equal(requests.length, 1);
  a.dispose(); b.dispose();
});

await test("Cancelling all waiters releases acquisition; late failure cannot evict a newer cached plan", async () => {
  const { requests, host } = await fixture({ honorAbort: false });
  const a = host(), b = host();
  const first = outcome(a.invoke("first")), second = outcome(b.invoke("second"));
  a.stop(); b.stop();
  for (const result of await Promise.all([promptly(first), promptly(second)])) {
    assert.equal(result.error.name, "AbortError");
  }
  assert.equal(requests[0].signal.aborted, true);
  const retry = a.invoke("retry"); requests[1].reply();
  assert.equal(await promptly(retry), "retry");
  requests[0].reject(new Error("abandoned fetch failed late"));
  await tick();
  assert.equal(await b.invoke("cached"), "cached");
  assert.equal(requests.length, 2);
  a.dispose(); b.dispose();
});

await test("Stopping from preparation progress retires the joining call before a replacement opens", async () => {
  let h;
  const { requests, workers, host } = await fixture({ holdWorker: true, onProgress: () => h.stop() });
  h = host();
  h.prepare();
  requests[0].reply();
  await tick();
  const old = workers[0];
  const requestId = old.messages[0].requestId;
  old.onmessage({ data: { requestId, state: "progress", phase: "download" } });
  const stopped = outcome(h.invoke("join"));
  const retry = h.invoke("retry");
  assert.equal((await promptly(stopped)).error.name, "AbortError");
  await tick();
  assert.ok(old.terminated);
  old.onmessage({ data: { requestId, state: "opened" } });
  old.onerror({ message: "late failure", preventDefault: assert.fail });
  const current = workers[1];
  current.onmessage({ data: { requestId: current.messages[0].requestId, state: "opened" } });
  await tick();
  assert.equal(current.messages[1].input, "retry");
  current.onmessage({ data: { requestId: current.messages[1].requestId, state: "success", result: "ok" } });
  assert.equal(await promptly(retry), "ok");
  h.dispose();
});

await test("Disposal promptly rejects loading and prevents further invocation", async () => {
  const { requests, workers, host } = await fixture();
  const h = host(), pending = outcome(h.invoke("disposed"));
  h.dispose();
  assert.equal((await promptly(pending)).error.name, "AbortError");
  assert.equal(requests[0].signal.aborted, true);
  assert.equal(workers.length, 0);
  await assert.rejects(h.invoke("later"), /disposed/);
  await tick();
});

await test("Reentrant stop inside onState('loading') skips acquisition and spawns no worker", async () => {
  const { requests, workers, host } = await fixture();
  let h;
  h = host(state => { if (state === "loading") h.stop(); });
  const pending = outcome(h.invoke("reentrant"));
  assert.equal((await promptly(pending)).error.name, "AbortError");
  await tick();
  assert.equal(requests.length, 0);
  assert.equal(workers.length, 0);
  h.dispose();
});

for (const failure of ["HTTP", "JSON"]) await test(`${failure} failure settles without a worker or automatic replay; explicit retry reacquires`, async () => {
  const { requests, workers, host } = await fixture();
  const h = host(), pending = outcome(h.invoke("bad"));
  if (failure === "HTTP") requests[0].reply(null, 503); else requests[0].badJson();
  assert.match((await promptly(pending)).error.message, failure === "HTTP" ? /HTTP 503/ : /bad JSON/);
  await tick();
  assert.equal(workers.length, 0);
  assert.equal(requests.length, 1);
  const retry = h.invoke("recovered"); requests[1].reply();
  assert.equal(await promptly(retry), "recovered");
  h.dispose();
});

await test("An opening fails only after a stall: progress restarts the deadline; explicit retry recovers", async () => {
  const timers = new Map(); let nextTimer = 0;
  globalThis.setTimeout = (callback, delay) => { timers.set(++nextTimer, { callback, delay }); return nextTimer; };
  globalThis.clearTimeout = id => timers.delete(id);
  const fire = () => { const [id, { callback }] = [...timers][0]; timers.delete(id); callback(); };
  try {
    const progress = [];
    const { requests, workers, host } = await fixture({ holdWorker: true, onProgress: value => progress.push(value) });
    const { STALL_MS } = await import(`../web/host.js?lifecycle=${caseId}`);
    const h = host(), first = outcome(h.invoke("first"));
    assert.equal(timers.size, 1);
    assert.equal([...timers.values()][0].delay, STALL_MS);
    requests[0].reply(); await tick();
    const worker = workers[0], open = worker.messages[0];
    assert.equal(open.operation, "open");
    assert.ok(open.programRequest);
    // Each report restarts the deadline and reaches the waiting call.
    worker.onmessage({ data: { requestId: open.requestId, state: "progress", phase: "download", loaded: 10, total: 40 } });
    assert.equal(timers.size, 1);
    assert.deepEqual(progress.at(-1), { phase: "download", loaded: 10, total: 40 });
    fire();
    assert.match((await promptly(first)).error.message, /nothing arrived for 30 seconds.*Run to retry/);
    assert.equal(worker.terminated, true);
    assert.equal(timers.size, 0);
    const retry = h.invoke("recovered");
    await tick();
    assert.equal(requests.length, 1, "the plan stays cached");
    const reopened = workers[1];
    reopened.onmessage({ data: { requestId: reopened.messages[0].requestId, state: "opened" } });
    await tick();
    assert.equal(reopened.messages[1].operation, "invoke");
    assert.equal(reopened.messages[1].programRequest, undefined);
    reopened.onmessage({ data: { requestId: reopened.messages[1].requestId, state: "success", result: "recovered" } });
    assert.equal(await promptly(retry), "recovered");
    assert.equal(timers.size, 0);
    h.dispose();
  } finally {
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
  }
});

await test("Prepare opens ahead of Run; Run reuses the open program; a Run that joins an opening sees its progress", async () => {
  const states = [], progress = [];
  const { requests, workers, host } = await fixture({ onProgress: value => progress.push(value) });
  const h = host(state => states.push(state));
  h.prepare(); h.prepare();
  assert.equal(requests.length, 1);
  assert.deepEqual(states, [], "preparing is not a visible state");
  requests[0].reply(); await tick(); await tick();
  assert.equal(workers.length, 1);
  assert.deepEqual(workers[0].messages.map(m => m.operation), ["open"]);
  assert.equal(await promptly(h.invoke("first")), "first");
  assert.deepEqual(workers[0].messages.map(m => m.operation), ["open", "invoke"]);
  h.dispose();

  const held = await fixture({ holdWorker: true, onProgress: value => progress.push(value) });
  const j = held.host();
  j.prepare(); held.requests[0].reply(); await tick();
  const worker = held.workers[0], open = worker.messages[0];
  worker.onmessage({ data: { requestId: open.requestId, state: "progress", phase: "download", loaded: 5, total: 50 } });
  assert.equal(progress.length, 0, "progress without a waiting Run is kept, not shown");
  const run = j.invoke("joined"); await tick();
  assert.deepEqual(progress.at(-1), { phase: "download", loaded: 5, total: 50 });
  worker.onmessage({ data: { requestId: open.requestId, state: "opened" } }); await tick();
  const call = worker.messages.at(-1);
  assert.equal(call.operation, "invoke");
  worker.onmessage({ data: { requestId: call.requestId, state: "success", result: "joined" } });
  assert.equal(await promptly(run), "joined");
  assert.equal(held.workers.length, 1);
  j.dispose();
});

await test("A failed preparation stays silent and is not retried in the background; the next Run opens again and reports its own failure", async () => {
  const states = [];
  const { requests, workers, host } = await fixture({ holdWorker: true });
  const h = host(state => states.push(state));
  h.prepare(); requests[0].reply(); await tick();
  workers[0].onmessage({ data: { requestId: workers[0].messages[0].requestId, state: "failed", error: "offline" } });
  assert.equal(workers[0].terminated, true);
  assert.deepEqual(states, []);
  // Only Run retries a failed opening.
  h.prepare(); await tick();
  assert.equal(workers.length, 1);
  const run = outcome(h.invoke("again")); await tick();
  assert.equal(workers.length, 2);
  workers[1].onmessage({ data: { requestId: workers[1].messages[0].requestId, state: "failed", error: "still offline" } });
  assert.match((await promptly(run)).error.message, /still offline/);
  assert.deepEqual(states, ["loading", "failed"]);
  h.dispose();
});

await test("Release drops a prepared program nobody ran, but keeps one a Run used; reset keeps an idle program", async () => {
  const { requests, workers, host } = await fixture();
  const states = [], h = host(state => states.push(state));
  h.prepare(); requests[0].reply(); await tick(); await tick();
  h.release();
  assert.equal(workers[0].terminated, true);
  assert.equal(await promptly(h.invoke("first")), "first");
  assert.equal(workers.length, 2);
  h.release(); h.reset();
  assert.equal(workers[1].terminated, undefined);
  assert.equal(states.at(-1), "idle");
  assert.equal(await promptly(h.invoke("second")), "second");
  assert.equal(workers.length, 2);
  h.dispose();
});

await test("Automaton advance reuses the worker; Stop settles held work and ignores late frames; restart owns a fresh session", async () => {
  const { requests, workers, host } = await fixture({ holdWorker: true,
    experiment: {...description, form: automatonForm} });
  const states = [], h = host((state, value) => states.push([state, value]));
  const reply = (worker, result) => worker.onmessage({data: {
    requestId: worker.messages.at(-1).requestId, state: "success", result }});
  const opened = worker => worker.onmessage({data: { requestId: worker.messages.at(-1).requestId, state: "opened" }});
  const initial = h.invoke("seed"); requests[0].reply(); await tick();
  opened(workers[0]); await tick();
  reply(workers[0], "initial"); assert.equal(await initial, "initial");
  const held = outcome(h.advance()); await tick();
  assert.equal(workers[0].messages.at(-1).operation, "advance");
  await assert.rejects(h.advance(), /already running/);
  h.stop(); assert.equal((await promptly(held)).error.name, "AbortError");
  assert.equal(workers[0].terminated, true);
  reply(workers[0], "late"); assert.equal(states.at(-1)[0], "stopped");
  const restarted = h.invoke("new seed"); await tick();
  assert.equal(workers.length, 2);
  opened(workers[1]); await tick();
  reply(workers[1], "new initial"); assert.equal(await restarted, "new initial");
  const next = h.advance(); await tick(); reply(workers[1], "next");
  assert.equal(await next, "next"); assert.equal(workers.length, 2);
  // A new seed needs a fresh session, and so a fresh worker.
  const reseeded = h.invoke("third seed"); await tick();
  assert.equal(workers[1].terminated, true);
  assert.equal(workers.length, 3);
  opened(workers[2]); await tick(); reply(workers[2], "third");
  assert.equal(await reseeded, "third");
  h.dispose();
});

await test("An automaton's first Run uses its prepared worker", async () => {
  const { requests, workers, host } = await fixture({ experiment: {...description, form: automatonForm} });
  const h = host();
  h.prepare(); requests[0].reply(); await tick(); await tick();
  assert.equal(await promptly(h.invoke("seed")), "seed");
  assert.equal(workers.length, 1);
  assert.equal(workers[0].terminated, undefined);
  h.dispose();
});
await test("Custom result registration supplies renderer and optional worker modules via callback meta; missing or malformed registration creates no worker", async () => {
  const experiment = {...description, form: customForm};
  const first = await fixture({experiment});
  let receivedMeta = null;
  const h = first.host((state, _value, meta) => { if (state === "success") receivedMeta = meta; }), pending = h.invoke("input");
  first.requests[0].reply({...plan, resultPresenters:{"Fixture.Packet":{
    workerModule:"lean-run/packet/normalize.js", rendererModule:"lean-run/packet/render.js"}}});
  assert.equal(await promptly(pending), "input");
  assert.match(first.workers[0].messages[0].programRequest.resultModule, /lean-run\/packet\/normalize.js$/);
  assert.match(receivedMeta?.rendererUrl ?? "", /lean-run\/packet\/render.js$/);
  assert.deepEqual(first.workers[0].messages[0].programRequest.expectedExport, signature);
  h.dispose();
  // Optional workerModule omitted: succeeds with no resultModule and delivers rendererUrl in callback meta.
  const rendererOnly = await fixture({experiment});
  let roMeta = null;
  const hRo = rendererOnly.host((state, _value, meta) => { if (state === "success") roMeta = meta; });
  const roPending = hRo.invoke("input");
  rendererOnly.requests[0].reply({...plan, resultPresenters:{"Fixture.Packet":{
    rendererModule:"lean-run/packet/render.js"}}});
  assert.equal(await promptly(roPending), "input");
  assert.equal(rendererOnly.workers[0].messages[0].programRequest.resultModule, undefined);
  assert.match(roMeta?.rendererUrl ?? "", /lean-run\/packet\/render.js$/);
  hRo.dispose();
  const missing = await fixture({experiment});
  const no = missing.host(), failed = outcome(no.invoke("input"));
  missing.requests[0].reply();
  assert.match((await promptly(failed)).error.message, /No registered result presenter/);
  assert.equal(missing.workers.length, 0);
  no.dispose();
  for (const malformed of [
    null,
    {},
    { workerModule: "lean-run/packet/normalize.js" },
    { workerModule: "", rendererModule: "lean-run/packet/render.js" },
    { workerModule: 42, rendererModule: "lean-run/packet/render.js" },
    { workerModule: "lean-run/packet/normalize.js", rendererModule: 42 },
  ]) {
    const bad = await fixture({experiment});
    const hostBad = bad.host(), badOutcome = outcome(hostBad.invoke("input"));
    bad.requests[0].reply({...plan, resultPresenters: {"Fixture.Packet": malformed}});
    assert.match((await promptly(badOutcome)).error.message, /Malformed result presenter/);
    assert.equal(bad.workers.length, 0);
    hostBad.dispose();
  }
});
const displayForm = { input: { kind: "nat" }, presentation: { kind: "display", frame: "html" } };
const displayFixture = options => fixture({ ...options, experiment: { ...description, form: displayForm } });
const lastRequest = worker => worker.messages.at(-1).requestId;
const operations = worker => worker.messages.map(m => m.operation);
const openedFor = worker => worker.onmessage({ data: { requestId: lastRequest(worker), state: "opened" } });
const replyTo = (worker, result, requestId = lastRequest(worker)) =>
  worker.onmessage({ data: { requestId, state: "success", result } });
// Held fixtures only: fetch the plan, open the worker, and seed the first session.
async function seedDisplay({ requests, workers }, h, seed = "7") {
  const initial = h.invoke(seed); requests[0].reply(); await tick();
  const worker = workers.at(-1);
  openedFor(worker); await tick();
  replyTo(worker, `seeded ${seed}`);
  assert.equal(await promptly(initial), `seeded ${seed}`);
  return worker;
}
await test("A display session runs one operation at a time; a rejected overlap leaves it intact", async () => {
  const fx = await displayFixture({ holdWorker: true });
  const states = [], h = fx.host(state => states.push(state));
  const worker = await seedDisplay(fx, h);
  states.length = 0;
  const held = h.dispatch([10]); await tick();
  const posted = worker.messages.length;
  await assert.rejects(h.dispatch([11]), /already running/);
  await assert.rejects(h.advance(), /already running/);
  await assert.rejects(h.invoke("8"), /already running/);
  assert.equal(worker.messages.length, posted, "overlaps post nothing");
  assert.equal(worker.terminated, undefined, "an overlap does not retire the session");
  replyTo(worker, "after 10"); assert.equal(await promptly(held), "after 10");
  const next = h.advance(); await tick();
  assert.equal(worker.messages.at(-1).operation, "advance");
  replyTo(worker, "advanced"); assert.equal(await promptly(next), "advanced");
  assert.deepEqual(states, ["advancing", "success", "advancing", "success"]);
  assert.equal(fx.workers.length, 1);
  h.dispose();
});

await test("Stop retires a display session synchronously; its late frames change nothing", async () => {
  const fx = await displayFixture({ holdWorker: true });
  const states = [], h = fx.host((state, value) => states.push([state, value]));
  const worker = await seedDisplay(fx, h);
  const held = outcome(h.dispatch([10])); await tick();
  const call = worker.messages.at(-1);
  assert.equal(call.operation, "dispatch");
  h.stop();
  // Checked before any await: Stop does not wait for the worker.
  assert.equal(worker.terminated, true);
  assert.equal(states.at(-1)[0], "stopped");
  assert.equal((await promptly(held)).error.name, "AbortError");
  const seen = states.length, posted = worker.messages.length;
  for (const state of ["running", "success", "failed"]) {
    worker.onmessage({ data: { requestId: call.requestId, state, result: "late", error: "late" } });
  }
  await tick();
  assert.equal(states.length, seen, "late frames reach no state");
  await assert.rejects(h.dispatch([11]), /session/);
  await assert.rejects(h.advance(), /session/);
  assert.equal(worker.messages.length, posted, "nothing is posted to a retired worker");
  assert.equal(fx.workers.length, 1);
  h.dispose();
});

await test("Display hosts share a plan but not a session; stopping one leaves the other running", async () => {
  const { requests, workers, host } = await displayFixture();
  const a = host(), b = host();
  const first = a.invoke("1"), second = b.invoke("2");
  assert.equal(requests.length, 1); requests[0].reply();
  assert.equal(await promptly(first), "1");
  assert.equal(await promptly(second), "2");
  assert.equal(workers.length, 2);
  const owner = seed => workers.find(w => w.messages.some(m => m.operation === "invoke" && m.input === seed));
  const wa = owner("1"), wb = owner("2");
  assert.notEqual(wa, wb);
  assert.deepEqual(await promptly(a.dispatch([10])), [10]);
  assert.equal(operations(wb).includes("dispatch"), false);
  a.stop();
  assert.equal(wa.terminated, true);
  assert.equal(wb.terminated, undefined);
  assert.deepEqual(await promptly(b.dispatch([20])), [20]);
  await promptly(b.advance());
  assert.deepEqual(operations(wb), ["open", "invoke", "dispatch", "advance"]);
  await assert.rejects(a.dispatch([11]), /session/);
  a.dispose(); b.dispose();
});

await test("Reset after an invalid restart retires the idle display worker", async () => {
  const fx = await displayFixture({ holdWorker: true });
  const h = fx.host(), worker = await seedDisplay(fx, h);
  h.reset();
  assert.equal(worker.terminated, true);
  assert.equal(h.session, false);
  h.dispose();
});

await test("Display frames identify the accepted target and reject out-of-range events before dispatch", async () => {
  const { workerHandler } = await import("../web/worker-core.js");
  const frame = { label: "Row", content: "", error: { kind: "none" } };
  let initial = { frame, demand: "idle" };
  const calls = [], posted = [];
  globalThis.postMessage = message => posted.push(structuredClone(message));
  try {
    const handler = workerHandler(async () => ({
      call: () => ({
        controls: [{ label: "Row", min: 2, max: 10, value: 6 },
          { label: "Column", min: 0, max: 20, value: 1 }],
        session: {
          initial,
          dispatch(value) { calls.push(value); return { frame, demand: "refine" }; },
          advance: () => ({ frame, demand: "done" }),
        },
      }),
      dispose() {},
    }));
    const send = async (operation, input) => {
      await handler({ data: { requestId: posted.length, operation, input, programRequest: {},
        description: { ...description, form: displayForm } } });
      return posted.at(-1);
    };
    const values = result => result.controls.map(c => c.value);
    const start = async () => assert.deepEqual(values((await send("invoke", "6")).result), [6, 1]);
    await start();
    assert.deepEqual(values((await send("dispatch", [9, 15])).result), [9, 15]);
    const final = (await send("advance")).result;
    assert.deepEqual(posted.filter(m => m.state !== "progress").map(m => m.state),
      ["running", "success", "success", "success"], "only invoke needs a worker start notification");
    assert.equal(final.demand, "done");
    assert.deepEqual(values(final), [9, 15]);
    // A valid request after a terminal observation must not change its
    // accepted target or call the model again.
    assert.match((await send("dispatch", [8, 3])).error, /finished/);
    initial = { frame: { ...frame, error: { kind: "some", value: "invalid" } }, demand: "error" };
    await start();
    assert.match((await send("advance")).error, /finished/);
    initial = { frame, demand: "idle" };
    for (const bad of [[1, 15], [2, 21], [4, 1.5], [2, "3"], [3, ,], [3], [3, 5, 6], "3"]) {
      // Each rejected packet retires its session.
      await start();
      assert.match((await send("dispatch", bad)).error, /outside range|one value per slider/);
    }
    assert.deepEqual(calls, [[9, 15]]);
  } finally { delete globalThis.postMessage; }
});

await test("Every thrown value settles the worker request once, even if diagnostics throw", async () => {
  const { workerHandler } = await import("../web/worker-core.js");
  const ordinary = Object.assign(new Error("not loaded", { cause: new Error("missing") }), { phase: "integrity" });
  const posted = [];
  globalThis.postMessage = message => posted.push(structuredClone(message));
  try {
    for (const value of [ordinary, null, undefined, false, 0, "", Symbol("raw"), Object.create(null),
      { get message() { throw null; } }, { get cause() { throw 0; } }, { get phase() { throw undefined; } }]) {
      let disposed = 0;
      const handler = workerHandler(async () => ({
        call() { throw value; },
        dispose() { ++disposed; throw Object.create(null); },
      }));
      const requestId = posted.length + 1;
      await handler({ data: { operation: "invoke", description, input: "x", requestId, programRequest: {} } });
      const replies = posted.filter(m => m.requestId === requestId && m.state === "failed");
      assert.equal(disposed, 1);
      assert.equal(replies.length, 1);
      assert.equal(replies[0].phase, value === ordinary ? "integrity" : null);
      assert.match(replies[0].error, /Could not run Test.echo/);
      assert.match(replies[0].error, /Cleanup: Unprintable error/);
      if (value === ordinary) assert.match(replies[0].error, /not loaded: missing/);
    }
  } finally { delete globalThis.postMessage; }
});

await test("The worker validates open and each subsequent command before calling Lean", async () => {
  const { workerHandler } = await import("../web/worker-core.js");
  const posted = [];
  globalThis.postMessage = message => posted.push(message);
  try {
    let opens = 0;
    const handle = workerHandler(async () => {
      ++opens;
      return { call: assert.fail, dispose() {} };
    });
    const send = async (operation, description) => {
      await handle({ data: { operation, description, requestId: posted.length, programRequest: {}, input: "x" } });
      return posted.at(-1);
    };
    const bad = { ...description, form: { ...stringForm, extra: true } };
    assert.match((await send("open", bad)).error, /Unsupported Lean Run form/);
    assert.equal(opens, 0);
    for (const [operation, change, error] of [
      ["advance", bad, /Unsupported Lean Run form/],
      ["dispatch", { form: { ...displayForm, presentation: { kind: "display", frame: "canvas" } } }, /identity changed/],
      ["invoke", { form: { ...stringForm, input: { kind: "string", multiline: true } } }, /identity changed/],
      ["invoke", { callable: "other" }, /identity changed/],
      ["invoke", { declaration: "other" }, /identity changed/],
    ]) {
      const original = operation === "dispatch" ? { ...description, form: displayForm } : description;
      assert.equal((await send("open", original)).state, "opened");
      assert.match((await send(operation, { ...original, ...change })).error, error);
    }
  } finally { delete globalThis.postMessage; }
});

await test("The worker opens its program on `open`, reports progress, and serves calls without another request", async () => {
  const posted = [];
  globalThis.postMessage = message => posted.push(message);
  const { workerHandler } = await import(`../web/worker-core.js?lifecycle=${++caseId}`);
  let opened = 0;
  const handler = workerHandler(async (request, _description, _signal, report) => {
    ++opened;
    report("download", 3, 4);
    return { call: (_callable, input) => input, dispose() {} };
  });
  await handler({ data: { operation: "open", requestId: 1, description, programRequest: {} } });
  assert.deepEqual(posted.map(m => [m.requestId, m.state, m.phase]),
    [[1, "progress", "open"], [1, "progress", "download"], [1, "opened", undefined]]);
  await handler({ data: { operation: "invoke", requestId: 2, description, input: "hi" } });
  assert.deepEqual(posted.slice(-2).map(m => m.state), ["running", "success"]);
  assert.equal(posted.at(-1).result, "hi");
  await handler({ data: { operation: "open", requestId: 3, description, programRequest: {} } });
  assert.equal(posted.at(-1).state, "failed");
  assert.equal(opened, 1);
  delete globalThis.postMessage;
});

await test("The site worker passes the pack URL and forwards VIR progress without replacing fetch", async () => {
  const runtimeModule = "data:text/javascript," + encodeURIComponent(`export async function createProgram(options) {
    options.onProgress({ phase: "program-pack", loaded: 2, total: 3 });
    options.onProgress({ phase: "runtime-manifest", loaded: 1, total: 1 });
    options.onProgress({ phase: "runtime-payloads", loaded: 4, total: 12 });
    options.onProgress({ phase: "program-pack", loaded: 3, total: 3 });
    options.onProgress({ phase: "runtime-payloads", loaded: 12, total: 12 });
    options.onProgress({ phase: "compile" });
    return options;
  }`);
  const { openSiteProgram } = await import(`../web/backend.js?lifecycle=${++caseId}`);
  const reports = [];
  const plain = globalThis.fetch;
  const controller = new AbortController();
  const options = await openSiteProgram({ runtimeModule, runtimeManifest: "https://site/runtime.json",
    programPack: "https://site/program.virres", expectedExport: signature }, description, controller.signal,
    (phase, loaded, total) => {
      assert.equal(globalThis.fetch, plain);
      reports.push([phase, loaded, total]);
    });
  assert.equal(options.runtimeManifestUrl.href, "https://site/runtime.json");
  assert.equal(options.programPackUrl.href, "https://site/program.virres");
  assert.equal(options.signal, controller.signal);
  assert.deepEqual(options.expectedExports, { "Test.echo": signature });
  assert.deepEqual(reports, [["download", undefined, undefined], ["download", undefined, undefined],
    ["download", 4, 12], ["download", 4, 12], ["download", 12, 12], ["start", undefined, undefined]]);
});
console.log(JSON.stringify({ checks, count: checks.length }));
