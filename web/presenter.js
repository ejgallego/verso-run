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

let panels = 0;

// A toolbar row: the view's controls, then one line of status about the shown
// frame. Live regions announce every write; callers write only on change.
function toolbar(doc, label, controls, position) {
  const bar = doc.createElement("div");
  bar.className = "lean-run-view-toolbar";
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", label);
  bar.append(...controls, position);
  return bar;
}

function positionOutput(doc) {
  const position = doc.createElement("output");
  position.className = "lean-run-sequence-position";
  position.setAttribute("aria-live", "polite");
  return position;
}

function mountSequenceDom(root, data, signal) {
  if (!data || typeof data !== "object" || !Array.isArray(data.steps) || data.steps.length >= MAX_FRAMES) {
    throw new Error(`A sequence presentation needs between 1 and ${MAX_FRAMES} frames`);
  }
  const frames = [data.initial, ...data.steps];
  for (const frame of frames) frameErrorText(frame);
  const doc = root.ownerDocument;
  const controls = doc.createElement("div");
  controls.className = "lean-run-sequence-controls";

  const previous = doc.createElement("button");
  previous.type = "button";
  previous.className = "lean-run-sequence-prev";
  previous.textContent = "Previous";
  const next = doc.createElement("button");
  next.type = "button";
  next.className = "lean-run-sequence-next";
  next.textContent = "Next";
  const position = positionOutput(doc);

  // The steps are tabs over one frame: a single tab stop, with arrow keys,
  // Home and End moving the selection.
  const panel = `lean-run-frame-${++panels}`;
  const strip = doc.createElement("div");
  strip.className = "lean-run-sequence-strip";
  strip.setAttribute("role", "tablist");
  strip.setAttribute("aria-label", "Steps");
  const buttons = frames.map((frame, i) => {
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "lean-run-sequence-step";
    button.setAttribute("role", "tab");
    button.setAttribute("aria-controls", panel);
    button.setAttribute("data-step", String(i));
    button.textContent = frame.label;
    strip.appendChild(button);
    return button;
  });

  const error = doc.createElement("p");
  error.className = "lean-run-sequence-error";
  error.setAttribute("role", "alert");

  const preview = buildSandboxFrame(doc, "lean-run-sequence-frame", "Selected step");
  preview.setAttribute("id", panel);
  preview.setAttribute("role", "tabpanel");
  controls.append(toolbar(doc, "Step through", [previous, next], position), strip, error, preview);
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
    for (let i = 0; i < buttons.length; ++i) {
      buttons[i].setAttribute("aria-selected", i === clamped ? "true" : "false");
      buttons[i].setAttribute("tabindex", i === clamped ? "0" : "-1");
    }
  };

  const opts = { signal };
  previous.addEventListener("click", () => { if (selected > 0) display(selected - 1); }, opts);
  next.addEventListener("click", () => { if (selected + 1 < frames.length) display(selected + 1); }, opts);
  for (let i = 0; i < buttons.length; ++i) {
    buttons[i].addEventListener("click", () => display(i), opts);
  }
  const keys = {
    ArrowLeft: () => selected - 1, ArrowUp: () => selected - 1,
    ArrowRight: () => selected + 1, ArrowDown: () => selected + 1,
    Home: () => 0, End: () => frames.length - 1,
  };
  strip.addEventListener("keydown", event => {
    const target = keys[event.key];
    if (!target || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    display(target());
    buttons[selected].focus();
  }, opts);
  display(0);
}

function mountAutomatonDom(root) {
  const doc = root.ownerDocument;
  const controls = doc.createElement("div");
  controls.className = "lean-run-automaton-controls";

  const play = doc.createElement("button");
  play.type = "button";
  play.className = "lean-run-play";
  play.textContent = "Play";
  const step = doc.createElement("button");
  step.type = "button";
  step.className = "lean-run-step";
  step.textContent = "Step";
  const position = positionOutput(doc);

  const error = doc.createElement("p");
  error.className = "lean-run-sequence-error";
  error.setAttribute("role", "alert");

  const previewWrap = doc.createElement("div");
  previewWrap.className = "lean-run-automaton-preview";
  const current = buildSandboxFrame(doc, "lean-run-automaton-frame", "Current state");
  current.setAttribute("data-preview", "current");
  current.setAttribute("aria-hidden", "false");
  const next = buildSandboxFrame(doc, "lean-run-automaton-frame", "Next state");
  next.setAttribute("data-preview", "next");
  next.setAttribute("aria-hidden", "true");
  previewWrap.append(current, next);

  controls.append(toolbar(doc, "Playback", [play, step], position), error, previewWrap);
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
    this.retained = false;
  }
  get hasValue() { return this.active; }
  get shown() { return this.active && !this.element.hidden; }
  dispose() {
    this.disposed = true;
    this.clear();
  }
  // Invalidate the shown value but keep it on screen, inert and marked busy,
  // until the next show() replaces it, so a rerun does not collapse the page.
  retain() {
    if (!this.active && !this.retained) { this.clear(); return; }
    ++this.generation;
    this.pending?.close();
    this.pending = null;
    this.listeners?.close();
    this.listeners = null;
    this.active = false;
    if (this.retained) return;
    this.retained = true;
    this.element.inert = true;
    this.element.setAttribute("aria-busy", "true");
  }
  _release() {
    if (!this.retained) return;
    this.retained = false;
    this.element.inert = false;
    this.element.removeAttribute("aria-busy");
  }
  // Without `shown`, also remove the view; show() keeps a retained sequence
  // on screen while it mounts the new one in its place.
  clear(shown = false) {
    ++this.generation;
    this.pending?.close();
    this.pending = null;
    this.listeners?.close();
    this.listeners = null;
    this.active = false;
    this._release();
    if (shown) return;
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
    current.setAttribute("title", "Next state");
    next.setAttribute("aria-hidden", "false");
    next.setAttribute("title", "Current state");
    current.setAttribute("data-preview", "next");
    next.setAttribute("data-preview", "current");
    return true;
  }
  _stageAutomatonFrame(frame) {
    frameErrorText(frame);
    const next = this.element.querySelector('[data-preview="next"]');
    if (!next) throw new Error("Missing staged automaton preview");
    next.setAttribute("srcdoc", frame.content);
  }
  async update(frame) {
    if (this.disposed || this.kind !== "automaton" || !this.active) {
      throw new Error("No live presenter to update");
    }
    if (this.pending) throw new Error("A frame is already being presented");
    return this._withDeadline("Frame loading timed out. Try Run again.", async (generation, signal) => {
      this._stageAutomatonFrame(frame);
      return this.commitFrame(frame, generation, signal);
    });
  }
  async show(data) {
    if (this.disposed) return false;
    // A retained automaton stages the new first frame behind the old board.
    const reuse = this.retained && this.kind !== "sequence";
    if (reuse) this.retain(); else this.clear(this.retained);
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
        if (!reuse) mountAutomatonDom(this.element);
        this._stageAutomatonFrame(data);
        if (!await this.commitFrame(data, generation, signal)) return false;
      }
      if (this.disposed || generation !== this.generation) return false;
      this._release();
      this.active = true;
      this.element.hidden = false;
      return true;
    });
  }
}
