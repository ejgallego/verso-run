import { Scope, formatError } from "./lifetime.js";
import { MAX_FRAMES, frameErrorText } from "./contract.js";

// The Lean worker owns HTML serialization, escaping, and the CSP preview shell
// (`VersoLeanRun.Preview.document`). This thin native presenter owns only the
// DOM controls, sandboxed iframe mounting, paint backpressure, and RAII cleanup.
function waitForPreview(frame, signal) {
  return new Promise((resolve, reject) => {
    let paint, hasLoaded = false, finished = false;
    const finish = (failed, reason) => {
      if (finished) return;
      finished = true;
      cancelAnimationFrame(paint);
      frame.removeEventListener("load", loaded);
      signal.removeEventListener("abort", aborted);
      document.removeEventListener("visibilitychange", visibility);
      if (failed) reject(reason); else resolve();
    };
    const aborted = () => finish(true, signal.reason);
    // A loaded document will paint on return to the tab. Do not wait for RAF
    // while hidden, but never commit a document whose load is still pending.
    const visibility = () => { if (hasLoaded && document.hidden) finish(false); };
    const loaded = () => {
      hasLoaded = true;
      if (document.hidden) finish(false);
      else paint = requestAnimationFrame(() => {
        paint = requestAnimationFrame(() => finish(false));
      });
    };
    frame.addEventListener("load", loaded, { once: true });
    signal.addEventListener("abort", aborted, { once: true });
    document.addEventListener("visibilitychange", visibility);
    if (signal.aborted) aborted();
  });
}

function buildSandboxFrame(doc, className, title) {
  const frame = doc.createElement("iframe");
  frame.className = className;
  frame.setAttribute("title", title);
  frame.setAttribute("sandbox", "");
  frame.setAttribute("referrerpolicy", "no-referrer");
  return frame;
}

function mountSequenceDom(root, data, signal) {
  if (!data || typeof data !== "object" || !Array.isArray(data.steps) || data.steps.length >= MAX_FRAMES) {
    throw new Error("A sequence presentation needs between 1 and 128 frames");
  }
  const frames = [data.initial, ...data.steps];
  for (const frame of frames) frameErrorText(frame);
  const doc = root.ownerDocument;
  const controls = doc.createElement("div");
  controls.className = "lean-run-sequence-controls";

  const strip = doc.createElement("div");
  strip.className = "lean-run-sequence-strip";
  strip.setAttribute("aria-label", "Sequence steps");
  const buttons = frames.map((frame, i) => {
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "lean-run-sequence-step";
    button.setAttribute("data-step", String(i));
    button.textContent = frame.label;
    strip.appendChild(button);
    return button;
  });

  const nav = doc.createElement("div");
  nav.className = "lean-run-sequence-navigation";
  const previous = doc.createElement("button");
  previous.type = "button";
  previous.className = "lean-run-sequence-prev";
  previous.setAttribute("aria-label", "Previous step");
  previous.textContent = "Previous";

  const rangeLabel = doc.createElement("label");
  rangeLabel.textContent = "Step";
  const range = doc.createElement("input");
  range.type = "range";
  range.className = "lean-run-sequence-range";
  range.min = "0";
  range.max = String(frames.length - 1);
  range.value = "0";
  rangeLabel.appendChild(range);

  const next = doc.createElement("button");
  next.type = "button";
  next.className = "lean-run-sequence-next";
  next.setAttribute("aria-label", "Next step");
  next.textContent = "Next";

  nav.append(previous, rangeLabel, next);

  const position = doc.createElement("p");
  position.className = "lean-run-sequence-position";
  position.setAttribute("role", "status");
  position.setAttribute("aria-live", "polite");

  const error = doc.createElement("p");
  error.className = "lean-run-sequence-error";
  error.setAttribute("role", "alert");

  const preview = buildSandboxFrame(doc, "lean-run-sequence-frame", "Sequence state");
  controls.append(strip, nav, position, error, preview);
  root.replaceChildren(controls);

  let selected = -1;
  const display = index => {
    if (signal.aborted) return;
    const clamped = Math.max(0, Math.min(index, frames.length - 1));
    if (clamped === selected) return;
    selected = clamped;
    const frame = frames[clamped];
    position.textContent = `Step ${clamped + 1} of ${frames.length}: ${frame.label}`;
    error.textContent = frameErrorText(frame);
    preview.setAttribute("srcdoc", frame.content);
    previous.setAttribute("aria-disabled", clamped === 0 ? "true" : "false");
    next.setAttribute("aria-disabled", clamped + 1 === frames.length ? "true" : "false");
    range.value = String(clamped);
    for (let i = 0; i < buttons.length; ++i) {
      buttons[i].setAttribute("aria-pressed", i === clamped ? "true" : "false");
    }
  };

  const opts = { signal };
  previous.addEventListener("click", () => { if (selected > 0) display(selected - 1); }, opts);
  next.addEventListener("click", () => { if (selected + 1 < frames.length) display(selected + 1); }, opts);
  range.addEventListener("input", () => {
    const parsed = Number.parseInt(range.value, 10);
    if (Number.isInteger(parsed)) display(parsed);
  }, opts);
  for (let i = 0; i < buttons.length; ++i) {
    buttons[i].addEventListener("click", () => display(i), opts);
  }
  display(0);
}

function ensureAutomatonDom(root) {
  if (root.querySelector(".lean-run-automaton-controls")) return;
  const doc = root.ownerDocument;
  const controls = doc.createElement("div");
  controls.className = "lean-run-automaton-controls";

  const nav = doc.createElement("div");
  nav.className = "lean-run-sequence-navigation";
  const play = doc.createElement("button");
  play.type = "button";
  play.className = "lean-run-play";
  play.textContent = "Play";
  const step = doc.createElement("button");
  step.type = "button";
  step.className = "lean-run-step";
  step.textContent = "Step";
  nav.append(play, step);

  const position = doc.createElement("p");
  position.className = "lean-run-sequence-position";
  position.setAttribute("role", "status");

  const error = doc.createElement("p");
  error.className = "lean-run-sequence-error";
  error.setAttribute("role", "alert");

  const previewWrap = doc.createElement("div");
  previewWrap.className = "lean-run-automaton-preview";
  const current = buildSandboxFrame(doc, "lean-run-sequence-frame", "Automaton state");
  current.setAttribute("data-preview", "current");
  current.setAttribute("aria-hidden", "false");
  const next = buildSandboxFrame(doc, "lean-run-sequence-frame", "Next automaton state");
  next.setAttribute("data-preview", "next");
  next.setAttribute("aria-hidden", "true");
  previewWrap.append(current, next);

  controls.append(nav, position, error, previewWrap);
  root.replaceChildren(controls);
}

export class ViewHost {
  constructor(element, kind, onError) {
    if (!["html", "sequence", "automaton"].includes(kind)) throw new Error("Unsupported Lean view");
    this.element = element;
    this.kind = kind;
    this.onError = onError;
    this.generation = 0;
    this.active = false;
    this.disposed = false;
    this.listeners = null;
    this.pending = null;
  }
  get hasValue() { return this.active; }
  get shown() { return this.active && !this.element.hidden; }
  dispose() {
    this.disposed = true;
    this.clear();
  }
  clear() {
    ++this.generation;
    this.pending?.close();
    this.pending = null;
    this.listeners?.close();
    this.listeners = null;
    this.active = false;
    this.element.replaceChildren();
    if (this.kind === "html") this.element.removeAttribute("srcdoc");
    this.element.hidden = true;
  }
  async _withDeadline(timeoutMessage, work) {
    const generation = this.generation;
    const scope = this.pending = new Scope();
    const timer = setTimeout(() => scope.close(new Error(timeoutMessage)), 15000);
    scope.add(() => clearTimeout(timer));
    try {
      const ok = await work(generation, scope.signal);
      return ok && !this.disposed && generation === this.generation;
    } catch (error) {
      if (this.disposed || generation !== this.generation) return false;
      const failure = scope.signal.aborted ? scope.signal.reason : error;
      this.clear();
      this.onError(new Error(formatError(failure)));
      return false;
    } finally {
      scope.close();
      if (this.pending === scope) this.pending = null;
    }
  }
  async commitFrame(frame, generation, signal) {
    const next = this.element.querySelector('[data-preview="next"]');
    if (!next) throw new Error("Missing staged automaton preview");
    await waitForPreview(next, signal);
    if (this.disposed || generation !== this.generation) return false;
    const current = this.element.querySelector('[data-preview="current"]');
    const position = this.element.querySelector(".lean-run-sequence-position");
    const error = this.element.querySelector(".lean-run-sequence-error");
    if (!current || !position || !error) throw new Error("Missing automaton preview controls");
    position.textContent = frame.label;
    error.textContent = frameErrorText(frame);
    current.setAttribute("aria-hidden", "true");
    current.setAttribute("title", "Next automaton state");
    next.setAttribute("aria-hidden", "false");
    next.setAttribute("title", "Automaton state");
    current.setAttribute("data-preview", "next");
    next.setAttribute("data-preview", "current");
    return true;
  }
  async update(frame) {
    if (this.disposed || this.kind !== "automaton" || !this.active) {
      throw new Error("No live presenter to update");
    }
    if (this.pending) throw new Error("A frame is already being presented");
    return this._withDeadline("Frame loading timed out. Try Run again.", async (generation, signal) => {
      frameErrorText(frame);
      const next = this.element.querySelector('[data-preview="next"]');
      if (!next) throw new Error("Missing staged automaton preview");
      next.setAttribute("srcdoc", frame.content);
      return this.commitFrame(frame, generation, signal);
    });
  }
  async show(data) {
    if (this.disposed) return false;
    this.clear();
    if (this.kind === "sequence") {
      try {
        this.listeners = new Scope();
        mountSequenceDom(this.element, data, this.listeners.signal);
        this.active = true;
        this.element.hidden = false;
        return true;
      } catch (error) {
        this.clear();
        this.onError(new Error(formatError(error)));
        return false;
      }
    }
    return this._withDeadline("View loading timed out. Try Run again.", async (generation, signal) => {
      if (this.kind === "html") {
        if (!data || typeof data !== "object" || typeof data.srcdoc !== "string") {
          throw new Error("Invalid Lean HTML preview payload");
        }
        this.element.hidden = false;
        this.element.setAttribute("srcdoc", data.srcdoc);
        await waitForPreview(this.element, signal);
      } else {
        frameErrorText(data);
        ensureAutomatonDom(this.element);
        const next = this.element.querySelector('[data-preview="next"]');
        if (!next) throw new Error("Missing staged automaton preview");
        next.setAttribute("srcdoc", data.content);
        if (!await this.commitFrame(data, generation, signal)) return false;
      }
      if (this.disposed || generation !== this.generation) return false;
      this.active = true;
      this.element.hidden = false;
      return true;
    });
  }
}
