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
  schedule() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.step(), this.delay);
  }
  setDelay(ms) {
    if (!Number.isFinite(ms) || ms <= 0) throw new RangeError("Expected a positive playback delay");
    this.delay = ms;
    if (this.timer !== null) this.schedule();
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
    clearTimeout(this.timer);
    this.timer = null;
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
    if (this.playing) this.schedule();
    return succeeded;
  }
}

// Slider changes describe a target, so only the newest waiting value matters.
// A step or refinement already running owns its worker until its reply and
// staged frame settle. Playback owns the timer and generation across resets.
export class DisplayPlayback extends Playback {
  constructor(send, changed) {
    super(async () => {
      const target = this.target;
      this.target = null;
      await send(target);
      return this.demand === "step";
    }, changed);
    this.demand = null;
    this.target = null;
    this.suspended = false;
  }
  reset() {
    this.target = this.demand = null;
    super.reset();
  }
  play() {
    if (!this.suspended && this.demand === "step") super.play();
  }
  suspend(hidden) {
    this.suspended = hidden;
    if (hidden) this.pause();
    else this.pump();
  }
  commit(demand) {
    this.demand = demand;
    if (this.finished) this.target = null;
    if (demand !== "step") this.pause();
    this.pump();
  }
  get finished() { return this.demand === "done" || this.demand === "error"; }
  retarget(value) {
    if (!this.demand || this.finished) return;
    this.pause();
    this.target = value;
    this.pump();
  }
  pump() {
    if (this.pending || this.suspended || this.timer !== null) return;
    if (this.target !== null || this.demand === "refine") {
      this.timer = setTimeout(() => this.step(), 0);
    }
  }
  async step() {
    if (this.pending || this.suspended || this.finished || !this.demand) return;
    if (this.target === null && this.demand === "idle") return;
    if (await super.step()) this.pump();
  }
}
