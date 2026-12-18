// A placement owns its clock. An advance settles after presentation and can
// return false to finish a recording. Live advances also wait for their worker.
export class Playback {
  constructor(advance, changed = () => {}, delay = 200) {
    this.advance = advance;
    this.changed = changed;
    this.delay = delay;
    this.playing = false;
    this.pending = false;
    this.timer = null;
    this.generation = 0;
  }
  // A null delay parks the timer. Zero drains work after the current task.
  get nextDelay() { return this.playing ? this.delay : null; }
  schedule() {
    clearTimeout(this.timer);
    const delay = this.pending ? null : this.nextDelay;
    this.timer = delay === null ? null : setTimeout(() => this.step(), delay);
  }
  setDelay(ms) {
    if (!Number.isFinite(ms) || ms <= 0) throw new RangeError("Expected a positive playback delay");
    this.delay = ms;
    if (this.timer !== null && this.nextDelay !== 0) this.schedule();
  }
  play() {
    if (this.playing) return;
    this.playing = true;
    this.changed();
    if (!this.pending) void this.step();
  }
  // Pause lets an in-flight transition finish. Reset retires its completion too.
  pause() {
    this.playing = false;
    this.schedule();
    this.changed();
  }
  reset() {
    ++this.generation;
    this.pending = false;
    this.pause();
  }
  async step() {
    if (this.pending) return;
    clearTimeout(this.timer);
    this.timer = null;
    const generation = this.generation;
    this.pending = true;
    this.changed();
    let more = false, succeeded = false;
    try {
      more = (await this.advance()) !== false;
      succeeded = true;
    }
    catch { /* The owning view reports failures. Stop scheduling. */ }
    if (generation !== this.generation) return;
    this.pending = false;
    if (!more) this.playing = false;
    this.changed();
    if (succeeded) this.schedule();
    return succeeded;
  }
}

// Queue complete targets and explicit Step requests. Only adjacent
// targets can replace one another. Each Step observes the preceding target.
// A step or refinement already running owns its worker until its reply and
// staged frame settle. Playback owns the timer and generation across resets.
const STEP = Symbol("step");

export class DisplayPlayback extends Playback {
  constructor(send, changed) {
    super(async () => {
      const request = this.waiting.shift() ?? STEP;
      await send(request === STEP ? null : request);
      return this.demand === "step";
    }, changed);
    this.demand = null;
    this.waiting = [];
    this.behind = false;
    this.suspended = false;
  }
  // Pause affects only the automatic clock. Explicit work and refinements
  // drain at the next opportunity, even if Play was toggled mid-request.
  get nextDelay() {
    if (this.suspended || this.finished || !this.demand) return null;
    if (this.waiting.length || this.demand === "refine") return 0;
    return this.demand === "step" ? super.nextDelay : null;
  }
  reset() {
    this.waiting.length = 0;
    this.behind = false;
    this.demand = null;
    super.reset();
  }
  play() {
    if (!this.suspended && this.demand === "step") super.play();
  }
  suspend(hidden) {
    this.suspended = hidden;
    if (hidden) this.pause();
    else this.schedule();
  }
  commit(demand) {
    this.demand = demand;
    if (this.finished) this.waiting.length = 0;
    if (demand !== "step") {
      // No proposed step remains for this target. Never turn a click into
      // an automatic refinement or move it past the next target change.
      while (this.waiting[0] === STEP) this.waiting.shift();
      this.pause();
    }
  }
  get finished() { return this.demand === "done" || this.demand === "error"; }
  // A single replacement can skip a frame. During a continuous drag,
  // show each completed frame after that first skip until we catch up.
  // Decide once per staged frame, after the host checks its run token.
  acceptFrame(demand) {
    const superseded = this.waiting.length > 0 && this.waiting[0] !== STEP &&
      demand !== "done" && demand !== "error";
    const show = !superseded || this.behind;
    this.behind = superseded;
    return show;
  }
  requestStep() {
    if (this.demand !== "step" || this.playing || this.suspended) return;
    this.waiting.push(STEP);
    if (this.timer === null) this.schedule();
  }
  retarget(value) {
    if (!this.demand || this.finished) return;
    if (this.waiting.length && this.waiting.at(-1) !== STEP) this.waiting.pop();
    this.waiting.push(value);
    this.pause();
  }
  async step() {
    if (this.suspended || this.finished || !this.demand) return;
    if (!this.waiting.length && this.demand === "idle") return;
    return super.step();
  }
}
