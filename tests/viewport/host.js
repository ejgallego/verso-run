import { DisplayPlayback } from "./playback.js";
import { releaseCanvas } from "./presenter.js";
import { drawCanvas } from "./canvas.js";

const canvas = document.querySelector("canvas");
const status = document.querySelector('[role="status"]');
const byId = id => document.getElementById(id);
const zoom = byId("zoom"), limit = byId("limit"), toggle = byId("toggle");
const origin = { x: 32768, y: 24576 };
let center = origin, drag, run;

function submit() {
  const viewport = { ...center, zoom: zoom.valueAsNumber };
  byId("scale").value = (2 ** viewport.zoom) + "×";
  zoom.setAttribute("aria-valuetext", byId("scale").value);
  byId("depth").value = limit.value;
  run?.player.retarget({ window: viewport, limit: limit.valueAsNumber });
}

function stop(reason) {
  run?.player.reset();
  run?.worker.terminate();
  run?.settle?.();
  run = null;
  drag = null;
  releaseCanvas(canvas);
  byId("work").textContent = "";
  status.textContent = reason;
  toggle.textContent = "Run";
}

function start() {
  const worker = new Worker("./worker.js", { type: "module" });
  const player = new DisplayPlayback(target => new Promise(resolve => {
    run.settle = resolve;
    worker.postMessage(target);
  }));
  run = { player, worker };
  worker.onerror = event => { if (run?.worker === worker) stop(event.message); };
  worker.onmessage = ({ data }) => {
    if (run?.worker !== worker) return;
    if (data.error) return stop(data.error);
    try {
      if (!player.target) {
        drawCanvas(canvas, data.frame.content);
        status.textContent = data.frame.label;
        byId("work").textContent = data.frame.content.caption;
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

// Fold every relative gesture into an absolute target before coalescing.
function pan(from, dx, dy) {
  const units = 256 / 2 ** zoom.valueAsNumber;
  const shift = (p, d, size) => Math.max(0, Math.min(256 * size, Math.round(p + d * units)));
  center = { x: shift(from.x, dx, canvas.width), y: shift(from.y, dy, canvas.height) };
  submit();
}

canvas.onpointerdown = e => {
  if (!run || !canvas.width || !e.isPrimary || e.button !== 0) return;
  canvas.setPointerCapture(e.pointerId);
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, center };
};
canvas.onpointermove = e => {
  if (drag?.id !== e.pointerId) return;
  const rect = canvas.getBoundingClientRect();
  pan(drag.center, (drag.x - e.clientX) * canvas.width / rect.width,
    (drag.y - e.clientY) * canvas.height / rect.height);
};
canvas.onlostpointercapture = () => { drag = null; };
canvas.onkeydown = e => {
  const delta = { ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, -8], ArrowDown: [0, 8] }[e.key];
  if (!run || !canvas.width || !delta || drag) return;
  e.preventDefault();
  pan(center, ...delta);
};
zoom.oninput = limit.oninput = () => { drag = null; submit(); };
byId("reset").onclick = () => {
  drag = null;
  center = origin;
  zoom.value = 0;
  limit.value = 16;
  submit();
};
toggle.onclick = () => run ? stop("Stopped") : start();
document.onvisibilitychange = () => run?.player.suspend(document.hidden);
window.onpagehide = () => stop("Stopped");
start();
