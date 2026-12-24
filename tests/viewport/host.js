import { LivePlayer, prepareController } from "./live.js";
import { openProgram } from "./backend.js";
import { releaseCanvas } from "./presenter.js";
import { drawCanvas } from "./canvas.js";
import { attachPan } from "./pan.js";

const canvas = document.querySelector("canvas");
const status = document.querySelector('[role="status"]');
const byId = id => document.getElementById(id);
const play = byId("play"), step = byId("step"), toggle = byId("toggle");
const curve = new URLSearchParams(location.search).has("curve");
const pan = curve ? null : attachPan(canvas, () => byId("zoom").valueAsNumber, submit);
let run, plan, controller;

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
  run?.player.event("edit", pan ? pan.target(values) : values);
}

function stop(reason) {
  const old = run;
  run = null;
  old?.player.dispose();
  old?.worker.terminate();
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
  function sync() {
    if (run?.worker !== worker) return;
    const { mode, activity, canStep } = player.toolbar;
    const playback = mode === "playback";
    byId("playback").hidden = !playback;
    const ready = playback && !document.hidden;
    const playing = activity === "playing";
    const action = playing ? "Pause" : "Play";
    if (play.textContent !== action) {
      play.textContent = action;
      status.setAttribute("aria-live", playing ? "off" : "polite");
    }
    step.disabled = !ready || !canStep;
    play.disabled = !ready;
  }
  const player = new LivePlayer(controller, effect => {
    worker.postMessage(first ? { plan, target: effect.value } : effect);
    first = false;
  }, sync, { display: true, delay: 50, hidden: document.hidden, fail: error => stop(String(error)) });
  run = { player, worker, sync };
  step.onclick = () => player.event("step");
  play.onclick = () => player.event("toggle");
  worker.onerror = event => { if (run?.worker === worker) stop(event.message); };
  worker.onmessage = ({ data }) => {
    if (run?.worker !== worker) return;
    if (data.error) return stop(data.error);
    try {
      if (player.event("present", data.demand)) {
        drawCanvas(canvas, data.frame.content);
        status.textContent = data.frame.label;
        byId("work").textContent = data.frame.content.caption;
        sync();
      }
    } catch (error) { stop(String(error)); }
  };
  toggle.textContent = "Stop";
  status.textContent = "Starting Lean…";
  player.event("present", "idle");
  submit();
}

byId("reset").onclick = () => {
  pan?.reset();
  for (const { input } of inputs.values()) input.value = input.defaultValue;
  submit();
};
toggle.onclick = () => run ? stop("Stopped") : start();
document.onvisibilitychange = () => {
  run?.player.event("suspend", document.hidden);
  run?.sync();
};
window.onpagehide = () => stop("Stopped");

try {
  plan = await (await fetch(curve ? "./curve.json" : "./viewport.json")).json();
  const url = path => new URL(path, import.meta.url);
  controller = await prepareController(signal => openProgram({
    runtimeModule: url(plan.runtimeModule), runtimeManifest: url(plan.runtimeManifest),
    programPack: url(plan.playback.pack),
  }, plan.playback.expectedExports, signal));
  for (const [key, slider] of Object.entries(plan.controls)) makeSlider(key, slider);
  toggle.disabled = false;
  start();
} catch (error) { stop(String(error)); }
