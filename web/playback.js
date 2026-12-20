// An advance owns the clock until its view presents or skips a frame.
// Reset retires the view. Only its owner can complete the current advance.
export class Playback {
  constructor(advance, changed = () => {}, delay = 200) {
    this.advance = advance;
    this.changed = changed;
    this.delay = delay;
    this.playing = false;
    this.pending = false;
    this.timer = null;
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
    if (this.playing && !this.pending) this.step();
  }
  // Pause lets an in-flight transition finish. Reset retires its completion too.
  pause() {
    this.playing = false;
    this.schedule();
    this.changed();
  }
  reset() {
    this.pending = false;
    this.pause();
  }
  step() {
    if (this.pending) return;
    clearTimeout(this.timer);
    this.timer = null;
    this.pending = true;
    this.advance();
  }
  // Completion releases the timer. The presenter publishes the new
  // controls together with the frame, without a separate notification.
  finish(more = true) {
    this.pending = false;
    if (!more) this.playing = false;
    this.schedule();
  }
}
