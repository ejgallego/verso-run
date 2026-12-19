import assert from "node:assert/strict";
import { Execution } from "../web/execution.js";

// Hold worker replies and rendering independently. No DOM, clock or React.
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
    presentation: kind === "custom" ? { kind, resultType: "Demo.Packet" } : { kind },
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
  execution.step();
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

// An automatic restart must wait for the new result's observer. Both a
// pause before commit and Stop from the observer cancel the automatic step.
for (const action of ["pause", "stop"]) {
  const close = bind("automaton");
  for (const input of ["1", "2"]) {
    execution.submit(input);
    await flush();
    const worker = workers.at(-1);
    worker.reply("success", { label: input, content: input, error: { kind: "none" } });
    execution.viewReady(execution.current.viewPayload.stage.token);
    if (input === "1") {
      assert.equal(takeResult(execution.current).state, "success");
      execution.togglePlay();
      assert.equal(worker.messages.at(-1).operation, "advance");
    }
  }
  const worker = workers.at(-1);
  if (action === "pause") {
    execution.setPaused(true);
    execution.setPaused(false);
  }
  let calls = 0;
  const initial = execution.current;
  execution.commit(initial, detail => {
    ++calls;
    assert.equal(detail.result.label, "2");
    assert.equal(takeResult(initial), null);
    if (action === "stop") execution.stop();
  });
  assert.equal(calls, 1);
  assert.equal(execution.current.playing, false);
  assert.equal(execution.current.state, action === "stop" ? "stopped" : "success");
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
