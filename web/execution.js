import { validateInput } from "./contract.js";
import { ExperimentHost } from "./host.js";
import { formatError, Scope } from "./lifetime.js";
import { Playback, DisplayPlayback } from "./playback.js";
import { Presentation } from "./presenter.js";

export const busyStates = new Set(["loading", "running", "loading view", "advancing"]);

const emptyView = { viewPayload: null, retained: false, ready: false, playing: false, customStoppable: false };
const idle = { ...emptyView, state: "idle", text: "", progress: null, resultInput: null,
  hasSession: false, demand: null, behind: false };

export function canSubmit({ state, active, ready }) {
  return active && (!busyStates.has(state) || ready);
}

// A placement observes one snapshot at a time. Commands always read the
// newest one, even when the renderer has not committed it yet.
export class Execution {
  #presentation = new Presentation();
  #pending = null;
  #notify;
  #host;
  #player;
  #kind;
  #scalar;
  #restart = false;
  #resume = false;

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
    this.#restart = this.#resume = false;
    if (backend) {
      const host = this.#host = new ExperimentHost(description, (...args) => {
        if (!scope.closed) this.#receive(...args);
      }, backend, progress => {
        if (!scope.closed && this.current.state === "loading") this.#update({ progress });
      });
      scope.add(() => host.dispose());
      if (this.#live) {
        const Player = this.#display ? DisplayPlayback : Playback;
        const player = this.#player = new Player(target => this.#presentation.advance(() =>
          this.#display && target !== null ? host.dispatch(target) : host.advance()
        ), () => {
          if (!scope.closed) this.setPlaying(player.playing);
        });
        if (this.#display) player.suspend(this.current.paused);
        scope.add(() => player.reset());
      }
    }
    scope.add(() => {
      this.#presentation.reset();
      this.#pending = this.#notify = this.#host = this.#player = null;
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
      hasSession: Boolean(this.#host?.session),
      delay: this.#player?.delay,
      demand: this.#player?.demand ?? null,
      behind: Boolean(this.#player?.behind),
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
    const resume = this.#resume && detail.state === "success";
    if (resume) this.#resume = false;
    emit(detail);
    // Play immediately starts an advance. A listener may have stopped,
    // suspended or replaced this run while observing the initial frame.
    if (resume && snapshot === this.current) this.#player.play();
  }

  #liveFrame(value, isInitial) {
    const token = this.#presentation.token;
    // Bind controls to the initial frame, not to each changing snapshot.
    const run = isInitial ? token : this.current.viewPayload.stage.run;
    const stage = this.#display
      ? { data: value.frame, controls: value.controls, demand: value.demand, token, run, isInitial }
      : { data: value, token, run, isInitial };
    return { stage };
  }

  #receive(state, value = "", meta = null) {
    if (this.#live && state === "advancing") return this.#transition(state);
    if (this.#live && state === "success" && this.current.ready) {
      return this.#update({ viewPayload: this.#liveFrame(value, false) });
    }
    if (["idle", "stopped", "failed"].includes(state)) this.#resume = false;
    this.#player?.reset();
    const keep = this.#restart && ["idle", "loading", "running", "success"].includes(state);
    this.#restart = keep && state !== "success";
    if (!keep || state === "idle" || state === "success") this.#presentation.reset();
    const view = { ...emptyView };
    if (keep) {
      // Cancel a staged advance while retaining the last visible board.
      view.retained = true;
      view.viewPayload = this.#live ? { stage: null } : this.current.viewPayload;
    }
    if (state === "success" && this.#kind !== "text") {
      view.viewPayload = this.#live ? this.#liveFrame(value, true)
        : { data: value, meta, token: this.#presentation.token };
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
    if (this.#live) {
      const playing = this.#player.playing;
      if (this.#host.session || this.#host.pending) this.#host.stop("idle");
      this.#resume = playing;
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

  acceptStage(stage) {
    if (stage.token !== this.#presentation.token) return false;
    if (!this.#display || this.#player.acceptFrame(stage.demand)) return true;
    this.#presentation.finish(stage.token, "skipped");
    return false;
  }

  viewReady(token, customValue) {
    if (token !== this.#presentation.token) return;
    const payload = this.current.viewPayload;
    if (this.#live) {
      this.#presentation.finish(token, "shown");
      const { data, demand, isInitial } = payload.stage;
      if (this.#display) this.#player.commit(demand);
      const ready = data.error.kind === "none";
      this.#resume &&= isInitial && ready && !this.current.paused && (!this.#display || demand === "step");
      if (!ready) this.#player.pause();
      const state = ready ? "success" : isInitial ? "invalid input" : "failed";
      const text = state === "invalid input" ? data.error.value : "";
      this.#transition(state, { retained: false, ready, text }, ready ? data : null);
      return;
    }
    // An error in a later trace frame remains inspectable.
    const invalid = this.#kind === "sequence" && !payload.data.steps.length && payload.data.initial.error.kind === "some";
    this.#transition(invalid ? "invalid input" : "success", { retained: false },
      invalid ? null : customValue ?? payload.data ?? null);
  }

  viewError(token, error) {
    if (token !== undefined && token !== this.#presentation.token) return;
    this.#presentation.reset(error);
    if (this.#live) this.stop();
    const text = `Could not display the view. Try Run again. ${formatError(error)}`;
    this.#transition("failed", { ...emptyView, text }, null);
  }

  setPaused(paused) {
    if (paused === this.current.paused) return;
    if (paused) this.#resume = false;
    if (this.#display) this.#player?.suspend(paused);
    else if (paused) this.#player?.pause();
    if (this.#kind === "custom" && this.current.viewPayload &&
        this.current.state === (paused ? "loading view" : "paused")) {
      this.#transition(paused ? "paused" : "loading view", { paused });
    } else this.#update({ paused });
  }

  pausedStash(token) {
    if (token === this.#presentation.token) this.#transition("paused");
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

  #canControl(run) {
    const { active, ready, paused, viewPayload } = this.current;
    return active && ready && !paused && viewPayload.stage.run === run;
  }

  retarget(run, target) {
    if (this.#display && this.#canControl(run)) this.#player.retarget(target);
  }

  setDelay(run, ms) {
    if (!this.#canControl(run)) return;
    this.#player.setDelay(ms);
    this.#update({});
  }

  step(run) {
    if (!this.#canControl(run)) return;
    if (this.#display) this.#player.requestStep();
    else void this.#player.step();
  }

  togglePlay(run) {
    if (!this.#canControl(run)) return;
    if (this.#player.playing) this.#player.pause();
    else this.#player.play();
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
