import { ExperimentHost } from "./host.js";
import { siteBackend } from "./backend.js";
import { AutomatonPlayer } from "./automaton.js";
import { CanvasHost } from "./canvas.js";
import { Scene3DHost } from "./scene3d.js";
import { ViewHost } from "./presenter.js";
import { ResultView } from "./result-view.js";
import { validateInput, scalarKind } from "./contract.js";
import { formatError } from "./lifetime.js";
const owners = new Map();
const retired = new WeakSet();
const initialized = new WeakSet();
let observing = false;
// A console that stays in view this long opens its program before Run; one
// that has been out of view this long releases a program nobody ran.
const DWELL_MS = 500;
const RELEASE_MS = 15000;
let viewport = null;
const watchViewport = element => {
  viewport ??= new IntersectionObserver(entries => {
    for (const entry of entries) owners.get(entry.target)?.inView(entry.isIntersecting);
  });
  viewport.observe(element);
};
function hasElementMutation(nodes) {
  for (const node of nodes) {
    if (node.nodeType === 1) return true;
  }
  return false;
}
function reconcile(records) {
  let removed = false, added = false;
  for (const record of records) {
    if (!removed && hasElementMutation(record.removedNodes)) removed = true;
    if (!added && hasElementMutation(record.addedNodes)) added = true;
    if (removed && added) break;
  }
  if (!removed && !added) return;
  if (removed) {
    for (const [element, owner] of owners) {
      if (!element.isConnected) {
        owner.dispose();
        retired.add(element);
      }
    }
  }
  if (added) {
    // Slides and infoview placements own their own discovery/binding. A reinserted
    // Manual/Blog node gets a fresh idle owner; connected DOM moves keep the existing one.
    for (const element of document.querySelectorAll('.lean-run:not(.lean-run-slides):not([data-lean-run-context="infoview"])')) {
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
// States in which a placement is working and Run must not start another call.
export const busyStates = new Set(["loading", "running", "loading view", "advancing"]);
export function enhance(element, backend = siteBackend) {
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
  // The status line holds its text and, while a program downloads, a bar and
  // the amount. Only the text is announced: the bar changes no text and the
  // amount is hidden from assistive technology.
  const statusText = document.createTextNode(status.textContent);
  const meter = document.createElement("span");
  meter.className = "lean-run-progress";
  meter.hidden = true;
  const bar = document.createElement("progress");
  bar.setAttribute("aria-label", "Download");
  const amount = document.createElement("span");
  amount.setAttribute("aria-hidden", "true");
  meter.append(bar, amount);
  status.replaceChildren(statusText, meter);
  const writeStatus = text => { if (statusText.data !== text) statusText.data = text; };
  const output = element.querySelector(".lean-run-output");
  const preview = element.querySelector(".lean-run-preview");
  const sequenceElement = element.querySelector(".lean-run-sequence");
  const automatonElement = element.querySelector(".lean-run-automaton");
  const canvasElement = element.querySelector(".lean-run-canvas");
  const scene3dElement = element.querySelector(".lean-run-scene3d");
  const id = `lean-run-${++instance}`;
  // Live regions announce every write, even of unchanged text, and playback
  // updates these elements on each generation.
  const write = (target, text) => { if (target.textContent !== text) target.textContent = text; };
  // A message about the input belongs to the field: screen readers read it
  // with the field, and it stays beside the text it describes.
  const inputError = element.querySelector(".lean-run-input-error");
  inputError.id = `${id}-error`;
  const hint = element.querySelector(".lean-run-input-hint");
  if (hint) {
    hint.id = `${id}-hint`;
    const platform = navigator.userAgentData?.platform ?? navigator.platform;
    hint.textContent = /Mac|iPhone|iPad/.test(platform) ? "\u2318 Return runs the example" : "Ctrl+Enter runs the example";
    hint.hidden = false;
  }
  const showInputError = message => {
    write(inputError, message);
    inputError.hidden = !message;
    if (message) input.setAttribute("aria-invalid", "true"); else input.removeAttribute("aria-invalid");
    const described = [hint?.id, message && inputError.id].filter(Boolean).join(" ");
    if (described) input.setAttribute("aria-describedby", described); else input.removeAttribute("aria-describedby");
  };
  const emit = (state, result = null) => element.dispatchEvent(new CustomEvent("lean-run-result", {
    bubbles: true, detail: { state, result },
  }));
  let ready = false;
  let appliedInput = null;
  let resumeAfterStart = false;
  let presenting = Promise.resolve(true);
  const note = element.querySelector(".lean-run-input-note");
  // While a session plays its seed, Play is the main action; an edited seed
  // makes Restart the main action again.
  const inputState = () => {
    if (!automatonElement) return;
    const edited = ready && input.value !== appliedInput;
    run.textContent = ready ? "Restart" : "Run";
    write(note, edited ? "Edits apply on Restart." : "");
    const play = automatonElement.querySelector(".lean-run-play");
    const playLeads = Boolean(play) && ready && !edited;
    run.toggleAttribute("data-primary", !playLeads);
    play?.toggleAttribute("data-primary", playLeads);
  };
  // A disabled control drops keyboard focus to the page. Hand focus to the
  // control that takes over: Stop while work runs, otherwise Run. A stop can
  // come from leaving the console, so moving focus must not scroll back to it.
  const keepFocus = focused => {
    if (!focused?.disabled || !element.contains(focused)) return;
    (focused === run ? [stop] : [run, stop]).find(control => !control.disabled)?.focus({ preventScroll: true });
  };
  let player;
  const liveControls = () => {
    if (!automatonElement) return;
    const play = automatonElement.querySelector(".lean-run-play");
    const step = automatonElement.querySelector(".lean-run-step");
    if (!play || !step) return;
    const focused = document.activeElement;
    // The label names the action; a pressed state would repeat it.
    write(play, player.playing ? "Pause" : "Play");
    play.disabled = !ready;
    // The player ignores Step while a transition is pending; keeping the
    // button enabled keeps keyboard focus on it.
    step.disabled = !ready || player.playing;
    // An error observation is not playable, but its worker still belongs to
    // this placement and must remain explicitly stoppable.
    stop.disabled = !host.worker && !busy;
    // Announce the generation on Step and Pause, not on every played frame.
    automatonElement.querySelector(".lean-run-sequence-position")
      ?.setAttribute("aria-live", player.playing ? "off" : "polite");
    if (ready && !busy) writeStatus(player.playing ? "Playing" : "Paused");
    keepFocus(focused);
  };
  let busy = false;
  // How far the program has opened, while a Run waits for it.
  let progress = null;
  const megabytes = bytes => (bytes / 1e6).toFixed(1);
  const showProgress = () => {
    const shown = element.dataset.state === "loading" && progress?.phase === "download" && progress.total > 0;
    meter.hidden = !shown;
    // The status's text is its phase alone once the download is over.
    if (!shown) { write(amount, ""); return; }
    bar.max = progress.total;
    bar.value = Math.min(progress.loaded, progress.total);
    write(amount, `${megabytes(bar.value)} of ${megabytes(progress.total)} MB`);
  };
  const describe = state =>
    automatonElement && ready && (state === "success" || state === "advancing") ?
      (player.playing ? "Playing" : state === "advancing" ? "Advancing" : "Paused") :
      state === "idle" ? "Ready" :
      state === "loading" && progress?.phase === "download" ? "Downloading Lean" :
      state === "loading" && progress?.phase === "start" ? "Starting Lean" :
      state === "success" && sequenceElement ? "Trace ready" :
      state[0].toUpperCase() + state.slice(1);
  // An edit keeps a built-in view's result for comparison, marked as stale
  // until the next Run; restoring the input that produced it makes it current
  // again. Custom presenters and automata handle edits themselves.
  let resultInput = null;
  const showStatus = () => {
    const stale = !automatonElement && !resultElement && element.dataset.state === "success" &&
      resultInput !== null && input.value !== resultInput;
    element.toggleAttribute("data-stale", stale);
    writeStatus(stale ? "Edited \u2014 Run to update" : describe(element.dataset.state));
    showProgress();
  };
  const setState = (state, value = "") => {
    const focused = document.activeElement;
    element.dataset.state = state;
    if (state !== "loading") progress = null;
    busy = busyStates.has(state);
    run.disabled = busy && !(automatonElement && ready);
    stop.disabled = !busy && !(automatonElement && ready) && !(view?.stoppable);
    showStatus();
    // Invalid input is reported at the field; the result box stays empty.
    const invalid = state === "invalid input";
    showInputError(invalid ? value : "");
    write(output, invalid ? "" : value);
    inputState();
    keepFocus(focused);
  };
  const pane = automatonElement || sequenceElement || preview;
  const displayError = error => {
    if (lifetime.signal.aborted) return;
    if (automatonElement) host.stop();
    setState("failed", `Could not display the view. Try Run again. ${formatError(error)}`);
    emit("failed");
  };
  const view = resultElement ? new ResultView(resultElement, lifetime.signal, displayError) :
    canvasElement ? new CanvasHost(canvasElement, displayError) :
    scene3dElement ? new Scene3DHost(scene3dElement, displayError) :
    pane ? new ViewHost(pane, automatonElement ? "automaton" : sequenceElement ? "sequence" : "html", displayError) : null;
  let viewControls = null;
  // Run on a shown view keeps it, dimmed and inert, until the new result
  // replaces it or the run ends without one.
  let rerun = false;
  const clearResult = keep => {
    viewControls?.abort();
    viewControls = null;
    if (keep) view.retain(); else view?.clear();
  };
  const host = new ExperimentHost(description, (state, value = "", meta = null) => {
    if (lifetime.signal.aborted) return;
    if (["idle", "stopped", "failed"].includes(state)) resumeAfterStart = false;
    if (automatonElement && state === "advancing") {
      setState(state);
      liveControls();
      return;
    }
    if (automatonElement && state === "success" && view.hasValue) {
      presenting = view.update(value).then(shown => {
        if (!shown || lifetime.signal.aborted) return false;
        // A later error frame ends the session; its last state stays visible.
        if (value.error.kind === "some") { ready = false; player.pause(); }
        setState(ready ? "success" : "failed");
        liveControls();
        emit(ready ? "success" : "failed", ready ? value : null);
        return true;
      });
      return;
    }
    if (automatonElement) { ready = false; player.reset(); }
    const keep = rerun && ["idle", "loading", "running", "success"].includes(state);
    rerun = keep && state !== "success";
    clearResult(keep);
    if (state === "success" && view) {
      if (view.paused) {
        view.stash(value, meta);
        setState("paused");
      } else {
        setState("loading view");
        void view.show(value, meta).then(shown => {
          if (!shown || lifetime.signal.aborted) return;
          if (automatonElement) ready = value.error.kind === "none";
          // An error first frame means the input cannot start a session.
          const shownState = automatonElement && !ready ? "invalid input" : "success";
          setState(shownState, shownState === "invalid input" ? value.error.value ?? "" : "");
          emit(shownState, ready || !automatonElement ? value : null);
          if (automatonElement) {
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
  }, backend, value => {
    if (lifetime.signal.aborted || element.dataset.state !== "loading") return;
    progress = value;
    showStatus();
  });
  if (automatonElement) {
    player = new AutomatonPlayer(async () => {
      await host.advance();
      if (!await presenting) throw new DOMException("Presentation stopped", "AbortError");
    }, liveControls);
  }
  // A placement owns execution, presentation and pending playback intent.
  // Hiding it cancels automatic resumption even while Restart is loading.
  let viewTimer;
  const owner = {
    signal: lifetime.signal,
    // Open the program ahead of Run.
    // After a failure or a Stop only Run opens again: a failure is never
    // replayed, and a stopped download does not restart by itself.
    prepare: () => {
      if (!lifetime.signal.aborted && !["failed", "stopped"].includes(element.dataset.state)) host.prepare();
    },
    // A console that settles in view prepares; one that stays away releases a
    // prepared program it never ran. Data-saving readers prepare only on intent.
    inView: shown => {
      clearTimeout(viewTimer);
      if (lifetime.signal.aborted || (shown && navigator.connection?.saveData)) return;
      viewTimer = setTimeout(shown ? owner.prepare : () => host.release(), shown ? DWELL_MS : RELEASE_MS);
    },
    stop: state => {
      if (lifetime.signal.aborted) return;
      rerun = false;
      clearTimeout(viewTimer);
      host.stop(state);
    },
    dispose: () => {
      if (lifetime.signal.aborted) return;
      lifetime.abort();
      clearTimeout(viewTimer);
      viewport?.unobserve(element);
      try { host.dispose(); }
      finally {
        if (automatonElement) { ready = false; player.reset(); }
        viewControls?.abort();
        viewControls = null;
        view?.dispose();
        owners.delete(element);
        delete element.dataset.enhanced;
        element.removeAttribute("data-stale");
        run.textContent = "Run";
        run.setAttribute("data-primary", "");
        showInputError("");
        status.textContent = statusText.data;
        input.removeAttribute("aria-describedby");
        if (hint) hint.hidden = true;
        run.disabled = true;
        stop.disabled = true;
        if (note) note.textContent = "";
      }
    },
    pause: () => {
      if (lifetime.signal.aborted) return;
      resumeAfterStart = false;
      player?.pause();
      if (typeof view?.pause === "function") {
        view.pause();
        if (element.dataset.state === "loading view" && view.paused) setState("paused");
      }
    },
    resume: () => {
      if (lifetime.signal.aborted || typeof view?.resume !== "function") return;
      if (view.hasValue && !view.shown) setState("loading view");
      void view.resume().then(shown => {
        if (!shown || lifetime.signal.aborted) return;
        setState("success");
        emit("success", view.value);
      });
    },
  };
  setState("idle");
  if (document.hidden) owner.pause();
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (busy && !(automatonElement && ready)) return;
    try { validateInput(scalarKind(description.form), input.value); }
    catch (error) {
      host.reset();
      setState("invalid input", error.message);
      return;
    }
    rerun = typeof view?.retain === "function" && view.hasValue && element.dataset.state !== "invalid input";
    if (automatonElement) {
      const wasPlaying = player.playing;
      // Restart ends a running or advancing session; a first Run keeps the
      // worker prepared ahead of it, or joins its opening.
      if (host.session || host.pending) host.stop("idle");
      resumeAfterStart = wasPlaying;
      appliedInput = input.value;
    }
    resultInput = input.value;
    host.invoke(input.value).catch(() => {}); // Host owns all state/error reporting.
  }, binding);
  stop.addEventListener("click", () => owner.stop(), binding);
  element.addEventListener("lean-run-stop", () => owner.stop(), binding);
  element.addEventListener("lean-run-dispose", () => owner.dispose(), binding);
  input.addEventListener("input", () => {
    if (automatonElement) inputState();
    // A built-in view's success stays for comparison. Edits cancel running
    // work, clear errors, which describe the previous input, and invalidate
    // custom presenters, as their contract states.
    else if (element.dataset.state === "success" && !resultElement) showStatus();
    else { rerun = false; host.reset(); }
  }, binding);
  if (input.tagName === "TEXTAREA") input.addEventListener("keydown", event => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      form.requestSubmit();
    }
  }, binding);
  // Pointing at or focusing a console is the surest sign of a coming Run.
  // The infoview opens programs through the editor, only on Run.
  if (element.dataset.leanRunContext !== "infoview") {
    for (const type of ["pointerenter", "focusin", "touchstart"]) {
      element.addEventListener(type, owner.prepare, { ...binding, passive: true });
    }
    // Slides report their own visibility.
    if (!element.classList.contains("lean-run-slides")) watchViewport(element);
  }
  owners.set(element, owner);
  element.dataset.enhanced = "true";
  element.dataset.instance = id;
  return owner;
}
