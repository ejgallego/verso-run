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
const bind = kind => execution.bind({
  declaration: "Demo.test",
  form: {
    input: { kind: "nat" },
    presentation: kind === "custom" ? { kind, resultType: "Demo.Packet" } :
      kind === "display" ? { kind, frame: "html" } : { kind },
  },
}, backend, () => {});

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
  execution.viewReady(initial.token);
  assert.equal(execution.current.ready, true);
  execution.step(execution.current.viewPayload.stage.run);
  worker.reply("success", { ...frame, label: "Next" });
  const late = execution.current.viewPayload.stage;
  execution.submit("2");
  assert.equal(execution.current.retained, true);
  assert.equal(execution.current.viewPayload.stage, null);
  assert.equal(worker.terminated, true);
  assert.equal(execution.acceptStage(late), false);
  await flush();
  workers.at(-1).reply("success", frame);
  const replacement = execution.current;
  execution.viewReady(late.token);
  execution.viewError(late.token, new Error("late paint"));
  assert.equal(execution.current, replacement);
  execution.stop();
  execution.viewReady(replacement.viewPayload.stage.token);
  assert.equal(execution.current.state, "stopped");
  assert.equal(execution.current.viewPayload, null);
  assert.equal(takeResult(replacement), null);
  assert.deepEqual(takeResult(execution.current), { state: "stopped", result: null });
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
    assert.equal(execution.acceptStage(stage), show);
    if (show) execution.viewReady(stage.token);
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
    execution.viewReady(execution.current.viewPayload.stage.token);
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
console.log("execution guards submissions, event commits, Stop, restart, rebind and paused views");
