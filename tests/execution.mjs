import assert from "node:assert/strict";
import { mock } from "node:test";
import { Execution } from "../web/execution.js";

// Hold worker replies and rendering independently. No DOM or React.
const execution = new Execution();

function takeResult(snapshot) {
  let result = null;
  execution.commit(snapshot, detail => { result = detail; });
  return result;
}

const workers = [];
const backend = {
  async acquireCall() { return { programRequest: {} }; },
  createWorker() {
    const worker = {
      messages: [],
      postMessage(message) {
        this.messages.push(message);
        if (message.operation === "open") this.reply("opened");
      },
      reply(state, result) {
        this.onmessage({ data: { requestId: this.messages.at(-1).requestId, state, result } });
      },
      terminate() { this.terminated = true; },
    };
    workers.push(worker);
    return worker;
  },
};
const flush = () => new Promise(resolve => setImmediate(resolve));
const bind = (kind, notify = () => {}) => execution.bind({
  declaration: "Demo.test",
  form: {
    input: { kind: "nat" },
    presentation: kind === "custom" ? { kind, resultType: "Demo.Packet" } :
      kind === "display" ? { kind, frame: "html" } : { kind },
  },
}, backend, notify);

{
  const close = bind("text");
  execution.submit("1");
  const loading = execution.current;
  assert.equal(loading.state, "loading");
  execution.submit("2");
  await flush();
  const first = workers.at(-1);
  assert.deepEqual(first.messages.map(m => m.operation), ["open", "invoke"]);
  first.reply("success", "one");
  const shown = execution.current;
  assert.equal(shown.resultInput, "1");
  assert.equal(loading.state, "loading");
  assert.equal(takeResult(loading), null);
  assert.deepEqual(takeResult(shown), { state: "success", result: "one" });
  assert.equal(takeResult(shown), null);

  // An old commit with the same state name cannot consume a later result.
  execution.submit("3");
  first.reply("success", "three");
  assert.equal(takeResult(shown), null);
  assert.deepEqual(takeResult(execution.current), { state: "success", result: "three" });
  execution.submit("-1");
  assert.equal(execution.current.state, "invalid input");
  close();
  assert.equal(first.terminated, true);
}

{
  const close = bind("automaton");
  execution.submit("1");
  await flush();
  const worker = workers.at(-1);
  const frame = { label: "Start", content: "first", error: { kind: "none" } };
  worker.reply("success", frame);
  const initial = execution.current.viewPayload.stage;
  assert.equal(execution.current.ready, false);
  execution.present(initial, () => {});
  assert.equal(execution.current.ready, true);
  execution.step(execution.current.viewPayload.stage.run);
  worker.reply("success", { ...frame, label: "Next" });
  const late = execution.current.viewPayload.stage;
  execution.submit("2");
  assert.equal(execution.current.retained, true);
  assert.equal(execution.current.viewPayload.stage, null);
  assert.equal(worker.terminated, true);
  execution.present(late, assert.fail);
  await flush();
  workers.at(-1).reply("success", frame);
  const replacement = execution.current;
  execution.present(late, assert.fail);
  execution.viewError(late.token, new Error("late paint"));
  assert.equal(execution.current, replacement);
  execution.stop();
  execution.present(replacement.viewPayload.stage, assert.fail);
  assert.equal(execution.current.state, "stopped");
  assert.equal(execution.current.viewPayload, null);
  assert.equal(takeResult(replacement), null);
  assert.deepEqual(takeResult(execution.current), { state: "stopped", result: null });
  close();
}

// A listener may request a Step as soon as Play stops. An error frame
// must disable the controls in that same notification.
{
  let run, listening = false;
  const notices = [];
  const close = bind("automaton", snapshot => {
    if (!listening || snapshot.playing) return;
    notices.push([snapshot.state, snapshot.ready]);
    execution.step(run);
  });
  execution.submit("1");
  await flush();
  const worker = workers.at(-1);
  const show = error => {
    worker.reply("success", { label: "Frame", content: "test", error });
    const { stage } = execution.current.viewPayload;
    execution.present(stage, () => {});
    return stage.run;
  };
  run = show({ kind: "none" });
  execution.togglePlay(run);
  listening = true;
  show({ kind: "some", value: "boom" });
  listening = false;
  assert.deepEqual(worker.messages.map(m => m.operation), ["open", "invoke", "advance"]);
  assert.deepEqual(notices, [["failed", false]]);
  close();
}

// A single run accepts edits across multiple presentations. The clock,
// worker and paint can each be held independently.
{
  const close = bind("display");
  mock.timers.enable({ apis: ["setTimeout"] });
  const paint = async (worker, show = true) => {
    worker.reply("success", { frame: { error: { kind: "none" } }, demand: "step" });
    const { stage } = execution.current.viewPayload;
    let swaps = 0;
    execution.present(stage, () => ++swaps);
    execution.present(stage, () => ++swaps);
    assert.equal(swaps, Number(show));
    await flush();
    return stage.run;
  };
  const start = async () => {
    execution.submit("1");
    await flush();
    const worker = workers.at(-1);
    return { worker, run: await paint(worker) };
  };
  const { worker, run } = await start();
  const edit = n => execution.retarget(run, [n]);
  const next = (operation, input) => {
    const count = worker.messages.length;
    mock.timers.tick(0);
    assert.equal(worker.messages.length, count + 1);
    assert.equal(worker.messages.at(-1).operation, operation);
    assert.deepEqual(worker.messages.at(-1).input, input);
  };
  edit(1);
  edit(2);
  execution.step(run);
  edit(3);
  next("dispatch", [2]);
  assert.equal(await paint(worker), run);
  next("advance");
  await paint(worker, false);
  execution.setPaused(true);
  edit(4);
  mock.timers.tick(1000);
  assert.equal(worker.messages.at(-1).operation, "advance");
  execution.setPaused(false);
  next("dispatch", [3]);
  edit(5);
  await paint(worker); // Show progress after one skipped frame.
  assert.equal(execution.current.behind, true);
  next("dispatch", [5]);
  await paint(worker);
  assert.equal(execution.current.behind, false);

  execution.togglePlay(run);
  await paint(worker);
  execution.setDelay(run, 500);
  mock.timers.tick(499);
  assert.equal(execution.current.state, "success");
  mock.timers.tick(1);
  assert.equal(execution.current.state, "advancing");
  edit(6);
  assert.equal(execution.current.playing, false);
  const replacement = await start();
  assert.equal(worker.terminated, true);
  assert.notEqual(replacement.run, run);
  edit(7);
  execution.setDelay(run, 100);
  execution.step(run);
  execution.togglePlay(run);
  mock.timers.tick(1000);
  assert.equal(execution.current.delay, 500);
  assert.equal(replacement.worker.messages.length, 2);
  execution.retarget(replacement.run, [8]);
  execution.stop();
  mock.timers.tick(1000);
  assert.equal(replacement.worker.terminated, true);
  assert.equal(replacement.worker.messages.length, 2);
  close();
  mock.timers.reset();
}

// Hiding and restoring the tab between paint and commit cancels auto-play.
{
  const close = bind("automaton");
  for (const input of ["1", "2"]) {
    execution.submit(input);
    await flush();
    const worker = workers.at(-1);
    worker.reply("success", { label: input, content: input, error: { kind: "none" } });
    execution.present(execution.current.viewPayload.stage, () => {});
    if (input === "1") {
      assert.equal(takeResult(execution.current).state, "success");
      execution.togglePlay(execution.current.viewPayload.stage.run);
      assert.equal(worker.messages.at(-1).operation, "advance");
    }
  }
  const worker = workers.at(-1);
  const shown = execution.current;
  execution.setPaused(true);
  execution.setPaused(false);
  assert.equal(takeResult(shown), null);
  assert.equal(takeResult(execution.current).result.label, "2");
  assert.equal(takeResult(execution.current), null);
  assert.equal(execution.current.playing, false);
  assert.equal(execution.current.state, "success");
  assert.deepEqual(worker.messages.map(m => m.operation), ["open", "invoke"]);
  close();
}

{
  const close = bind("html");
  execution.submit("1");
  await flush();
  workers.at(-1).reply("success", { srcdoc: "old" });
  const old = execution.current;
  close();
  const unbind = bind("html");
  execution.viewReady(old.viewPayload.token);
  assert.equal(execution.current.state, "idle");
  assert.equal(takeResult(execution.current), null);
  unbind();
}

{
  const close = bind("custom");
  execution.setActive(false);
  assert.equal(execution.idleSnapshot().active, false);
  const count = workers.length;
  execution.submit("1");
  assert.equal(workers.length, count);
  execution.setActive(true);
  execution.setPaused(true);
  execution.submit("2");
  await flush();
  workers.at(-1).reply("success", { text: "delayed" });
  assert.equal(execution.current.state, "paused");
  const token = execution.current.viewPayload.token;
  execution.setPaused(false);
  assert.equal(execution.current.state, "loading view");
  execution.viewReady(token, "rendered");
  const ready = execution.current;
  execution.setStoppable(true);
  assert.equal(takeResult(ready), null);
  assert.deepEqual(takeResult(execution.current), { state: "success", result: "rendered" });
  close();
}

// The worker can deliver a result and paint it in the same turn, before
// its request promise resumes. An old failure must never retire a successor.
{
  const unbind = bind("automaton");
  const frame = { label: "Ready", content: "ok", error: { kind: "none" } };
  const start = async () => {
    execution.submit("1");
    await flush();
    const w = workers.at(-1);
    w.reply("success", frame);
    const { stage } = execution.current.viewPayload;
    execution.present(stage, () => {});
    return [w, stage.run];
  };
  const [first, a] = await start();
  execution.step(a);
  first.reply("success", frame);
  execution.step(a);
  assert.equal(first.messages.length, 3, "Step during paint");
  execution.present(execution.current.viewPayload.stage, () => {});
  execution.step(a);
  assert.equal(first.messages.length, 4, "paint releases the clock synchronously");
  const [second, b] = await start();
  assert.ok(first.terminated && execution.current.ready);
  execution.step(b);
  second.reply("success", frame);
  const stopped = execution.current.viewPayload.stage;
  execution.present(stopped, () => execution.stop());
  assert.equal(execution.current.state, "stopped");
  assert.equal(takeResult(execution.current).state, "stopped");
  const [third, c] = await start();
  execution.step(c);
  third.reply("success", frame);
  execution.present(execution.current.viewPayload.stage, () => { throw Error("swap failed"); });
  assert.ok(third.terminated);
  assert.equal(execution.current.state, "failed");
  assert.match(execution.current.text, /swap failed/);
  const [last, d] = await start();
  execution.togglePlay(d);
  last.reply("failed", "worker failed");
  await flush();
  assert.equal(execution.current.state, "failed");
  assert.equal(execution.current.playing, false);
  assert.ok(last.terminated);
  unbind();
}

console.log("execution guards submissions, event commits, Stop, restart, rebind and paused views");
