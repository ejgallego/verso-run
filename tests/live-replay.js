// Drive the published Lean controller. Hold the worker reply and
// final surface swap independently, with no React scheduler or wall clock.
const check = (ok, msg) => { if (!ok) throw Error(msg); };
async function flush() {
  // Drain the host and shared opening promise chains.
  for (let i = 0; i < 24; ++i) await Promise.resolve();
}

function fixture(Constructor, kind, openPlayback, notify = () => {}) {
  let worker, staged, visibleDemand;
  const commands = [];
  const e = new Constructor();
  const backend = {
    async acquireCall() { return { programRequest: {}, openPlayback }; },
    createWorker() {
      return worker = {
        postMessage({ requestId, operation, input }) {
          if (operation === "open") return this.onmessage({ data: { requestId, state: "opened" } });
          check(!this.stopped && !this.pending && !staged, "overlap or retired send");
          this.pending = requestId;
          commands.push([operation, input]);
        },
        reply(demand) {
          const requestId = this.pending;
          this.pending = null;
          const frame = { error: demand === "error" ? { kind: "some", value: "test" } : { kind: "none" } };
          const result = kind === "display" ? { frame, demand } : frame;
          this.onmessage({ data: { requestId, state: "success", result } });
        },
        terminate() { this.stopped = true; }
      };
    },
  };
  const close = e.bind({ declaration: "Test.live", form: {
    input: { kind: "nat" }, presentation: kind === "display" ? { kind, frame: "html" } : { kind }
  } }, backend, notify);
  function stage(demand) {
    check(worker.pending, "unsolicited reply");
    worker.reply(demand);
    staged = e.current.viewPayload.stage;
    return staged;
  }
  function paint() {
    const frame = staged;
    staged = null;
    let visible = false, shownMode;
    e.present(frame, mode => {
      visible = true;
      visibleDemand = frame.demand;
      shownMode = mode;
    });
    if (visible) check(shownMode === expectedMode(kind, visibleDemand), "swapped controls disagree with frame");
    e.commit(e.current, () => {});
    return visible;
  }
  async function start() {
    staged = null;
    e.submit("1");
    await flush();
    const { run } = stage("step");
    check(paint(), "rejected initial frame");
    return run;
  }
  return { e, close, stage, paint, start, commands, get worker() { return worker; },
    get staged() { return staged; }, get visibleDemand() { return visibleDemand; } };
}

function expectedMode(kind, demand) {
  if (kind === "automaton" || demand === "step") return "playback";
  return demand === "done" || demand === "error" ? "finished" : "adjust";
}

async function replay(Execution, kind, seed, timers, openPlayback, stats) {
  const f = fixture(Execution, kind, openPlayback, snapshot => {
    if (snapshot.activity === "playing") {
      check(snapshot.ready && !snapshot.paused, "playing without a visible session");
      check(f.visibleDemand === "step", "playing without a proposed step");
    }
    if (snapshot.state === "failed") check(!snapshot.ready, "controls survived failure");
  });
  function random(n) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed * n / 2**32);
  }
  try {
    let run = await f.start();
    for (let i = 0; i < 120; ++i) {
      const choice = random(20), value = random(50);
      const demand = ["step", "step", "step", "idle", "refine", "done", "error"][random(7)];
      let paint = null;
      if (choice === 0 || !f.e.current.ready || f.visibleDemand === "done") {
        if (value % 2) f.e.stop();
        run = await f.start();
      } else if (choice < 5 && kind === "display") f.e.control(run, "edit", [value, i]);
      else if (choice < 7) f.e.control(run, "step");
      else if (choice < 9) f.e.control(run, "toggle");
      else if (choice === 9) f.e.control(run, "delay", (value + 1) * 10);
      else if (choice === 10) f.e.setPaused(!f.e.current.paused);
      else if (f.staged) paint = f.paint();
      else if (f.worker.pending) f.stage(demand);
      else if (timers.size) {
        const fire = timers.keys().next().value;
        timers.delete(fire);
        fire();
      }
      await flush();
      check(timers.size <= 1 && !(timers.size && (f.worker.pending || f.staged)), "timer during work");
      check(!f.e.current.paused || !timers.size, "timer while hidden");
      const { ready, paused, activity, mode, canStep } = f.e.current;
      const playing = activity === "playing";
      const { visibleDemand } = f;
      if (ready) check(mode === expectedMode(kind, visibleDemand), "controls left the visible frame");
      const busyAutomaton = kind === "automaton" && Boolean(f.worker.pending || f.staged);
      check(canStep === (ready && !paused && !playing && visibleDemand === "step" && !busyAutomaton),
        "Step availability disagrees with the visible session");
      for (const [op] of f.commands.splice(0)) {
        if (op === "dispatch") ++stats.dispatches;
        if (op === "advance") ++stats.steps;
      }
      if (paint === false) ++stats.skips;
      ++stats.cases;
    }
  } finally {
    f.close();
    check(timers.size === 0, "timer after close");
  }
}

export async function exercise(lean) {
  const { Execution } = await import(lean + "execution.js");
  const { prepareController } = await import(lean + "live.js");
  const { siteBackend } = await import(lean + "backend.js");
  const description = JSON.parse(document.querySelector(".lean-run").dataset.experiment);
  const { openPlayback } = await siteBackend.acquireCall(description);
  const program = await prepareController(openPlayback);
  const saved = [window.setTimeout, window.clearTimeout];
  const timers = new Map();
  window.setTimeout = (run, ms) => { timers.set(run, ms); return run; };
  window.clearTimeout = run => timers.delete(run);
  const stats = { cases: 0, steps: 0, dispatches: 0, skips: 0 };
  try {
    for (const kind of ["display", "automaton"]) {
      for (let seed = 1; seed <= 100; ++seed)
        await replay(Execution, kind, seed, timers, openPlayback, stats);
    }
    // Deliberately act between announcing Play and reserving the worker.
    for (const action of ["toggle", "suspend", "edit"]) {
      const f = fixture(Execution, "display", openPlayback, s => {
        if (s.activity !== "playing") return;
        if (action === "suspend") f.e.setPaused(true);
        else f.e.control(s.viewPayload.stage.run, action, action === "edit" ? [9] : undefined);
      });
      try {
        f.e.control(await f.start(), "toggle");
        check(f.commands.length === 1 && f.e.current.activity !== "playing", "stale advance after " + action);
        if (action === "edit") {
          const [fire] = timers.keys();
          timers.delete(fire);
          fire();
          check(JSON.stringify(f.commands[1]) === '["dispatch",[9]]', "lost interrupting edit");
        }
      } finally { f.close(); }
    }
  } finally { [window.setTimeout, window.clearTimeout] = saved; }
  check(program.status === "active" && stats.skips && stats.steps && stats.dispatches, "incomplete replay");

  // Stop must be available even if the UI program has already died.
  const f = fixture(Execution, "automaton", openPlayback, s => { if (s.activity === "playing") f.e.stop(); });
  try {
    f.e.control(await f.start(), "toggle");
    check(f.worker.stopped && !f.worker.pending, "Stop from Play listener");
    const run = await f.start();
    f.e.control(run, "step");
    const held = f.stage("step");
    program.dispose();
    let swapped = false;
    f.e.present(held, () => { swapped = true; });
    check(!swapped && f.worker.stopped && f.e.current.state === "failed", "failed controller during paint");
    const fresh = await prepareController(openPlayback);
    check(fresh !== program, "retry reused a dead program");
    await f.start();
    fresh.dispose();
    f.e.stop();
    check(f.worker.stopped && f.e.current.state === "stopped", "Stop depended on the controller");
  } finally { f.close(); }
  return stats;
}
