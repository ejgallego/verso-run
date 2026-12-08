import { ExperimentHost } from "./host.js";
import { AutomatonPlayer } from "./automaton.js";
import { ViewHost } from "./presenter.js";
import { ResultView } from "./result-view.js";
import { validateInput, scalarKind } from "./contract.js";
import { formatError } from "./lifetime.js";
const owners = new Map();
const retired = new WeakSet();
const initialized = new WeakSet();
let observing = false;
function hasElementMutation(nodes) {
  for (const node of nodes) {
    if (node.nodeType === 1) return true;
  }
  return false;
}
function reconcile(records) {
  let removed = false, added = false;
  if (records) {
    for (const record of records) {
      if (!removed && hasElementMutation(record.removedNodes)) removed = true;
      if (!added && hasElementMutation(record.addedNodes)) added = true;
      if (removed && added) break;
    }
    if (!removed && !added) return;
  } else {
    removed = added = true;
  }
  if (removed) {
    for (const [element, owner] of owners) {
      if (!element.isConnected) {
        owner.dispose();
        retired.add(element);
      }
    }
  }
  if (added) {
    // Slides discovers/rebinds its own controls. A reinserted Manual/Blog node
    // gets a fresh idle owner; connected DOM moves keep the existing one.
    for (const element of document.querySelectorAll(".lean-run:not(.lean-run-slides)")) {
      if (retired.has(element) || !initialized.has(element)) { retired.delete(element); enhance(element); }
    }
  }
}
addEventListener("pagehide", event => {
  for (const owner of owners.values()) {
    // A cached page retains its controls and listeners when Back restores it.
    if (event.persisted) owner.stop("idle");
    else owner.dispose();
  }
  if (!event.persisted) owners.clear();
});
document.addEventListener("visibilitychange", () => {
  for (const owner of owners.values()) {
    if (document.hidden) owner.pause(); else owner.resume();
  }
});
let instance = 0;
export function enhance(element) {
  // Reveal can clone the marker without cloning a placement's ownership.
  const existing = owners.get(element);
  if (!observing) {
    new MutationObserver(reconcile).observe(document.documentElement, { childList: true, subtree: true });
    observing = true;
  }
  if (!element.isConnected) { existing?.dispose(); return null; }
  if (existing) return existing;
  const lifetime = new AbortController();
  const binding = { signal: lifetime.signal };
  const description = JSON.parse(element.dataset.experiment);
  const form = element.querySelector("form");
  const input = form.querySelector("input, select, textarea");
  const resultElement = element.querySelector(".lean-run-result");
  if (!initialized.has(element)) {
    if (input.tagName === "TEXTAREA") input.value = description.initialInput;
    if (resultElement) {
      resultElement.replaceChildren();
      resultElement.hidden = true;
    }
    initialized.add(element);
  }
  const run = form.querySelector('[type="submit"]');
  const stop = form.querySelector(".lean-run-stop");
  const status = element.querySelector(".lean-run-status");
  const output = element.querySelector(".lean-run-output");
  const preview = element.querySelector(".lean-run-preview");
  const sequenceElement = element.querySelector(".lean-run-sequence");
  const automatonElement = element.querySelector(".lean-run-automaton");
  const emit = (state, result = null) => element.dispatchEvent(new CustomEvent("lean-run-result", {
    bubbles: true, detail: { state, result },
  }));
  let ready = false;
  let appliedInput = null;
  let resumeAfterStart = false;
  let presenting = Promise.resolve(true);
  const note = element.querySelector(".lean-run-input-note");
  const inputState = () => {
    if (!automatonElement) return;
    run.textContent = ready ? "Restart" : "Run";
    note.textContent = ready && input.value !== appliedInput ? "Edits apply on Restart." : "";
  };
  let player;
  const liveControls = () => {
    if (!automatonElement) return;
    const play = automatonElement.querySelector(".lean-run-play");
    const step = automatonElement.querySelector(".lean-run-step");
    if (!play || !step) return;
    play.textContent = player.playing ? "Pause" : "Play";
    play.setAttribute("aria-pressed", String(player.playing));
    play.disabled = !ready;
    step.disabled = !ready || player.playing || player.pending;
    // An error observation is not playable, but its worker still belongs to
    // this placement and must remain explicitly stoppable.
    stop.disabled = !host.worker && !busy;
    if (ready && !busy) status.textContent = player.playing ? "Playing" : "Paused";
  };
  let busy = false;
  const setState = (state, value = "") => {
    element.dataset.state = state;
    busy = ["loading", "running", "loading view", "advancing"].includes(state);
    run.disabled = busy && !(automatonElement && ready);
    stop.disabled = !busy && !(automatonElement && ready) && !(resultElement && view.hasValue);
    status.textContent = automatonElement && ready && (state === "success" || state === "advancing") ?
      (player.playing ? "Playing" : state === "advancing" ? "Advancing" : "Paused") :
      state === "idle" ? "Ready" :
      state === "success" && sequenceElement ? "Trace ready" :
      state[0].toUpperCase() + state.slice(1);
    output.textContent = value;
    inputState();
  };
  const pane = automatonElement || sequenceElement || preview;
  const displayError = error => {
    if (lifetime.signal.aborted) return;
    if (automatonElement) host.stop();
    setState("failed", `Could not display the view. Try Run again. ${formatError(error)}`);
    emit("failed");
  };
  const view = resultElement ? new ResultView(resultElement, lifetime.signal, displayError) :
    pane ? new ViewHost(pane, automatonElement ? "automaton" : sequenceElement ? "sequence" : "html", displayError) : null;
  let viewControls = null;
  const clearResult = () => {
    viewControls?.abort();
    viewControls = null;
    view?.clear();
  };
  const host = new ExperimentHost(description, (state, value = "") => {
    if (lifetime.signal.aborted) return;
    if (["idle", "stopped", "failed"].includes(state)) resumeAfterStart = false;
    if (automatonElement && state === "advancing") {
      setState(state);
      liveControls();
      return;
    }
    if (automatonElement && state === "success" && view.program) {
      presenting = view.update(value).then(shown => {
        if (!shown || lifetime.signal.aborted) return false;
        if (value.error.kind === "some") { ready = false; player.pause(); }
        setState("success");
        liveControls();
        emit("success", value);
        return true;
      });
      return;
    }
    if (automatonElement) { ready = false; player.reset(); }
    clearResult();
    if (state === "success" && view) {
      if (resultElement && view.paused) {
        void view.show(value, host.resultRendererUrl);
        setState("paused");
      } else {
        setState("loading view");
        void view.show(value, host.resultRendererUrl).then(shown => {
          if (!shown || lifetime.signal.aborted) return;
          setState("success");
          emit("success", value);
          if (automatonElement) {
            ready = value.error.kind === "none";
            viewControls = new AbortController();
            const controls = { signal: viewControls.signal };
            const generation = view.generation;
            const active = () => ready && generation === view.generation && !document.hidden;
            automatonElement.querySelector(".lean-run-play").addEventListener("click", () => {
              if (!active()) return;
              if (player.playing) player.pause(); else player.play();
            }, controls);
            automatonElement.querySelector(".lean-run-step").addEventListener("click", () => {
              if (active()) void player.step();
            }, controls);
            inputState();
            liveControls();
            if (ready && resumeAfterStart && !document.hidden) player.play();
            resumeAfterStart = false;
          }
        });
      }
    } else {
      setState(state, value);
      emit(state, state === "success" ? value : null);
    }
  });
  if (automatonElement) {
    player = new AutomatonPlayer(async () => {
      await host.advance();
      if (!await presenting) throw new DOMException("Presentation stopped", "AbortError");
    }, liveControls);
  }
  // A placement owns execution, presentation and pending playback intent.
  // Hiding it cancels automatic resumption even while Restart is loading.
  const owner = {
    signal: lifetime.signal,
    stop: state => { if (!lifetime.signal.aborted) host.stop(state); },
    dispose: (notify = true) => {
      if (lifetime.signal.aborted) return;
      lifetime.abort();
      try { host.dispose(); }
      finally {
        if (automatonElement) { ready = false; player.reset(); }
        viewControls?.abort();
        viewControls = null;
        if (resultElement) view.dispose();
        else view?.clear();
        owners.delete(element);
        delete element.dataset.enhanced;
        run.disabled = true;
        stop.disabled = true;
        if (notify) element.dispatchEvent(new Event("lean-run-dispose", { bubbles: true }));
      }
    },
    pause: () => {
      if (lifetime.signal.aborted) return;
      resumeAfterStart = false;
      player?.pause();
      if (resultElement) {
        view.pause();
        if (element.dataset.state === "loading view") setState("paused");
      }
    },
    resume: () => {
      if (!lifetime.signal.aborted && resultElement) {
        const wasShown = view.shown;
        if (view.hasValue && !view.shown) setState("loading view");
        void view.resume().then(shown => {
          if (!shown || lifetime.signal.aborted) return;
          setState("success");
          if (!wasShown) emit("success", view.value);
        });
      }
    },
  };
  setState("idle");
  if (document.hidden) owner.pause();
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (busy && !(automatonElement && ready)) return;
    try { validateInput(scalarKind(description.form), input.value); }
    catch (error) {
      host.stop("idle");
      setState("invalid input", error.message);
      return;
    }
    if (automatonElement) {
      const wasPlaying = player.playing;
      host.stop("idle");
      resumeAfterStart = wasPlaying;
      appliedInput = input.value;
    }
    host.invoke(input.value).catch(() => {}); // Host owns all state/error reporting.
  }, binding);
  stop.addEventListener("click", () => owner.stop(), binding);
  element.addEventListener("lean-run-stop", () => owner.stop(), binding);
  element.addEventListener("lean-run-dispose", () => owner.dispose(false), binding);
  input.addEventListener("input", () => {
    if (automatonElement) inputState();
    else host.stop("idle");
  }, binding);
  if (input.tagName === "TEXTAREA") input.addEventListener("keydown", event => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      form.requestSubmit();
    }
  }, binding);
  owners.set(element, owner);
  element.dataset.enhanced = "true";
  element.dataset.instance = `lean-run-${++instance}`;
  return owner;
}
