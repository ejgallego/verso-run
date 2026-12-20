import { validateInput } from "./contract.js";
import { ExperimentHost } from "./host.js";
import { formatError, Scope } from "./lifetime.js";
import { LivePlayer } from "./live.js";

export const busyStates = new Set(["loading", "running", "loading view", "advancing"]);

const emptyView = { viewPayload: null, retained: false, ready: false, playing: false, customStoppable: false,
  demand: null, behind: false };
const idle = { ...emptyView, state: "idle", text: "", progress: null, resultInput: null,
  hasSession: false, delay: 200 };

export function canSubmit({ state, active, ready }) {
  return active && (!busyStates.has(state) || ready);
}

// A placement observes one snapshot at a time. Commands always read the
// newest one, even when the renderer has not committed it yet.
export class Execution {
  #token = 0;
  #player;
  #pending = null;
  #notify;
  #host;
  #kind;
  #scalar;
  #restart = false;

  constructor(paused = false) {
    this.current = Object.freeze({ ...idle, active: true, paused });
  }

  idleSnapshot() {
    const { active, paused } = this.current;
    return Object.freeze({ ...idle, active, paused });
  }

  bind(description, backend, notify) {
    const scope = new Scope();
    this.#notify = notify;
    this.#kind = description.form.presentation.kind;
    this.#scalar = description.form.input.kind;
    this.#restart = false;
    if (backend) {
      const host = this.#host = new ExperimentHost(description, (...args) => {
        if (!scope.closed) this.#receive(...args);
      }, backend, progress => {
        if (!scope.closed && this.current.state === "loading") this.#update({ progress });
      });
      scope.add(() => host.dispose());
    }
    scope.add(() => {
      this.#retire();
      this.#pending = this.#notify = this.#host = null;
      this.#update(idle);
    });
    this.#transition("idle", idle);
    return () => scope.close();
  }

  get #display() { return this.#kind === "display"; }
  get #live() { return this.#display || this.#kind === "automaton"; }

  #update(patch, transition = false) {
    this.current = Object.freeze({
      ...this.current, ...patch,
      delay: this.#player?.delay ?? patch.delay ?? this.current.delay,
      demand: this.#display && (patch.ready ?? this.current.ready) ? this.#player?.demand ?? null : null,
      behind: Boolean(this.#player?.behind),
      playing: this.#player?.playing ?? patch.playing ?? this.current.playing,
      hasSession: Boolean(this.#host?.session),
    });
    this.#notify?.(this.current, transition);
  }

  // A transition replaces any uncommitted event. Progress and playback
  // updates can still be folded into the same render.
  #transition(state, patch = {}, result) {
    this.#pending = result === undefined ? null : { state, result };
    const progress = state === "loading" ? this.current.progress : null;
    this.#update({ state, text: "", progress, ...patch }, true);
  }

  commit(snapshot, emit) {
    if (snapshot !== this.current || !this.#pending) return;
    const detail = this.#pending;
    this.#pending = null;
    emit(detail);
    // A listener can replace or stop the placement during result delivery.
    if (snapshot === this.current && snapshot.ready && snapshot.viewPayload.stage.isInitial)
      this.#drive("published");
  }

  #retire() {
    ++this.#token;
    this.#dropPlayer();
  }

  #dropPlayer() {
    this.#player?.dispose();
    this.#player = null;
  }

  #liveFrame(value, isInitial) {
    const token = ++this.#token;
    // Bind controls to the initial frame, not to each changing snapshot.
    const run = isInitial ? token : this.current.viewPayload.stage.run;
    const stage = this.#display
      ? { data: value.frame, controls: value.controls, demand: value.demand, token, run, isInitial }
      : { data: value, demand: value.error.kind === "none" ? "step" : "error", token, run, isInitial };
    return { stage };
  }

  #receive(state, value = "", meta = null) {
    if (this.#live && state === "advancing") return this.#transition(state);
    if (this.#live && state === "success" && this.current.ready) {
      return this.#update({ viewPayload: this.#liveFrame(value, false) });
    }
    const keep = this.#restart && ["idle", "loading", "running", "success"].includes(state);
    this.#restart = keep && state !== "success";
    if (!keep) this.#retire();
    else ++this.#token;
    const view = { ...emptyView };
    if (keep) {
      // Cancel a staged advance while retaining the last visible board.
      view.retained = true;
      view.viewPayload = this.#live ? { stage: null } : this.current.viewPayload;
    }
    if (state === "success" && this.#kind !== "text") {
      view.viewPayload = this.#live ? this.#liveFrame(value, true)
        : { data: value, meta, token: this.#token };
      const paused = this.#kind === "custom" && this.current.paused;
      this.#transition(paused ? "paused" : "loading view", view);
    } else {
      this.#transition(state, { ...view, text: value }, state === "success" ? value : null);
    }
  }

  submit(input) {
    if (!this.#host || !canSubmit(this.current)) return;
    try {
      validateInput(this.#scalar, input);
    } catch (error) {
      this.#host.reset();
      this.#transition("invalid input", { text: error.message }, null);
      return;
    }
    const { viewPayload, state } = this.current;
    this.#restart = (this.#live || this.#kind === "html" || this.#kind === "sequence") &&
      Boolean(viewPayload) && state !== "invalid input";
    if (this.#live && (this.#host.session || this.#host.pending)) {
      if (this.#player && this.#player.runtime.status !== "active") this.#retire();
      if (this.#restart && this.#player) {
        this.#drive("restart");
        if (!this.#restart) return;
      }
      this.#host.stop("idle");
    }
    this.#update({ resultInput: input });
    this.#host.invoke(input).catch(() => {});
  }

  edit() {
    if (this.#live) return;
    if (this.current.state === "success" && this.#kind !== "custom") return true;
    this.#restart = false;
    this.#host?.reset();
  }

  // Host.receive clears the pending worker request before staging its result.
  // A surface ready to swap is the only remaining completion for that command.
  present(stage, swap) {
    if (stage.token !== this.#token || stage !== this.current.viewPayload?.stage) return;
    ++this.#token;
    if (!this.#drive("present", stage.demand) || stage !== this.current.viewPayload?.stage) return;
    try { swap(); }
    catch (error) {
      if (stage === this.current.viewPayload?.stage) this.viewError(undefined, error);
      return;
    }
    if (stage !== this.current.viewPayload?.stage) return;
    const { data, isInitial } = stage;
    const ready = data.error.kind === "none";
    const state = ready ? "success" : isInitial ? "invalid input" : "failed";
    const text = state === "invalid input" ? data.error.value : "";
    this.#transition(state, { retained: false, ready, text }, ready ? data : null);
  }

  viewReady(token, customValue) {
    if (token !== this.#token) return;
    const payload = this.current.viewPayload;
    // An error in a later trace frame remains inspectable.
    const invalid = this.#kind === "sequence" && !payload.data.steps.length && payload.data.initial.error.kind === "some";
    this.#transition(invalid ? "invalid input" : "success", { retained: false },
      invalid ? null : customValue ?? payload.data ?? null);
  }

  viewError(token, error) {
    if (token !== undefined && token !== this.#token) return;
    ++this.#token;
    if (this.#live) this.stop();
    const text = `Could not display the view. Try Run again. ${formatError(error)}`;
    this.#transition("failed", { ...emptyView, text }, null);
  }

  setPaused(paused) {
    if (paused === this.current.paused) return;
    // A restart keeps the old board. Losing its player must not invalidate
    // the replacement frame, which will inherit the current visibility.
    if (this.#player && this.current.retained && this.#player.runtime.status !== "active") this.#dropPlayer();
    if (this.#player) this.#drive("suspend", paused);
    if (this.#kind === "custom" && this.current.viewPayload &&
        this.current.state === (paused ? "loading view" : "paused")) {
      this.#transition(paused ? "paused" : "loading view", { paused });
    } else this.#update({ paused });
  }

  pausedStash(token) {
    if (token === this.#token) this.#transition("paused");
  }

  setActive(active) {
    if (active !== this.current.active) this.#update({ active });
  }
  setPlaying(playing) {
    if (playing !== this.current.playing) this.#update({ playing });
  }
  setStoppable(customStoppable) {
    if (customStoppable !== this.current.customStoppable) this.#update({ customStoppable });
  }

  control(run, kind, value) {
    if (!["toggle", "step", "edit", "delay"].includes(kind)) return;
    const { active, ready, paused, viewPayload } = this.current;
    if (this.#live && active && ready && !paused && viewPayload.stage.run === run) this.#drive(kind, value);
  }

  #drive(kind, value) {
    try {
      const runtime = this.#host.controller;
      if (this.#player && kind === "present" && this.#player.runtime !== runtime) this.#dropPlayer();
      const player = this.#player ??= new LivePlayer(runtime, target => {
        // A Play notification can synchronously stop or replace the run.
        if (player !== this.#player || !this.current.ready) return;
        const run = this.current.viewPayload.stage.run;
        const request = target === null ? this.#host.advance() : this.#host.dispatch(target);
        request.catch(error => {
          if (player === this.#player && run === this.current.viewPayload?.stage?.run) this.viewError(undefined, error);
        });
      }, () => {
        if (player === this.#player) this.#update({});
      }, {
        display: this.#display, delay: this.current.delay, hidden: this.current.paused,
        fail: error => { if (player === this.#player) this.viewError(undefined, error); },
      });
      return player.event(kind, value);
    } catch (error) {
      this.viewError(undefined, error);
    }
  }

  prepare() {
    if (!["failed", "stopped"].includes(this.current.state)) this.#host?.prepare();
  }
  release() { this.#host?.release(); }
  stop(state = "stopped") {
    this.#restart = false;
    this.#host?.stop(state);
  }
}
