import { DisplayPlayback } from "./playback.js";
import { releaseCanvas } from "./presenter.js";
import { drawCanvas } from "./canvas.js";
import { attachPan } from "./pan.js";

const canvas = document.querySelector("canvas");
const status = document.querySelector('[role="status"]');
const byId = id => document.getElementById(id);
const play = byId("play"), step = byId("step"), toggle = byId("toggle");
const curve = new URLSearchParams(location.search).has("curve");
const pan = curve ? null : attachPan(canvas, () => byId("zoom").valueAsNumber, submit);
let run, plan;

if (curve) {
  document.title = document.querySelector("h1").textContent = "Lissajous curve";
  const link = document.querySelector("header a");
  link.href = "./";
  link.textContent = "Mandelbrot explorer →";
  canvas.removeAttribute("tabindex");
  canvas.setAttribute("aria-label", "Two oscillations tracing a curve");
  byId("hint").textContent = "Play moves the gold point. Change either frequency to pause at the current step. Reset restores both frequencies. Choose Stop, then Run to start at step zero.";
}

// A slider edit always reads the complete record, including other pending edits.
const inputs = new Map();
function makeSlider(key, { label, min, max, value }) {
  const title = document.createElement("label");
  const input = document.createElement("input");
  const output = document.createElement("output");
  title.htmlFor = key;
  title.textContent = label;
  output.setAttribute("aria-hidden", "true");
  title.append(output);
  Object.assign(input, { id: key, type: "range", min, max, defaultValue: value });
  input.oninput = () => { pan?.cancel(); submit(); };
  inputs.set(key, { input, output });
  byId("sliders").append(title, input);
}

function submit() {
  const values = {};
  for (const [key, { input, output }] of inputs) {
    const n = input.valueAsNumber;
    values[key] = n;
    output.value = pan && key === "zoom" ? (2 ** n) + "×" : String(n);
    input.setAttribute("aria-valuetext", output.value);
  }
  run?.player.retarget(pan ? pan.target(values) : values);
}

function stop(reason) {
  const old = run;
  run = null;
  old?.player.reset();
  old?.worker.terminate();
  old?.settle?.();
  pan?.cancel();
  releaseCanvas(canvas);
  byId("work").textContent = "";
  status.setAttribute("aria-live", "polite");
  status.textContent = reason;
  toggle.textContent = "Run";
  step.onclick = play.onclick = null;
  step.disabled = play.disabled = true;
}

function start() {
  const worker = new Worker("./worker.js", { type: "module" });
  let first = true;
  let steps = 0;
  // Manual ticks are counted. The curve's ticks commute with frequency edits.
  // Never apply this policy to commands that depend on the previous target.
  function sync() {
    if (run?.worker !== worker) return;
    const ready = player.demand === "step" && !player.suspended;
    const action = player.playing ? "Pause" : "Play";
    if (play.textContent !== action) {
      play.textContent = action;
      status.setAttribute("aria-live", player.playing ? "off" : "polite");
    }
    step.disabled = !ready || player.playing;
    play.disabled = !ready || steps > 0;
    if (ready && steps && !player.pending && player.target === null) {
      --steps;
      void player.step();
    }
  }
  const player = new DisplayPlayback(target => new Promise(resolve => {
    run.settle = resolve;
    worker.postMessage(first ? { plan, target } : target);
    first = false;
  }), () => queueMicrotask(sync));
  player.setDelay(50);
  run = { player, worker, sync };
  step.onclick = () => { ++steps; sync(); };
  play.onclick = () => player.playing ? player.pause() : player.play();
  worker.onerror = event => { if (run?.worker === worker) stop(event.message); };
  worker.onmessage = ({ data }) => {
    if (run?.worker !== worker) return;
    if (data.error) return stop(data.error);
    try {
      if (!player.target) {
        drawCanvas(canvas, data.frame.content);
        status.textContent = data.frame.label;
        byId("work").textContent = data.frame.content.caption;
        byId("playback").hidden = data.demand !== "step";
        player.commit(data.demand);
      }
      run.settle();
    } catch (error) { stop(String(error)); }
  };
  toggle.textContent = "Stop";
  status.textContent = "Starting Lean…";
  player.suspend(document.hidden);
  player.commit("idle");
  submit();
}

byId("reset").onclick = () => {
  pan?.reset();
  for (const { input } of inputs.values()) input.value = input.defaultValue;
  submit();
};
toggle.onclick = () => run ? stop("Stopped") : start();
document.onvisibilitychange = () => {
  run?.player.suspend(document.hidden);
  run?.sync();
};
window.onpagehide = () => stop("Stopped");

try {
  plan = await (await fetch(curve ? "./curve.json" : "./viewport.json")).json();
  for (const [key, slider] of Object.entries(plan.controls)) makeSlider(key, slider);
  toggle.disabled = false;
  start();
} catch (error) { stop(String(error)); }
