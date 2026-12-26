// A recording waits for its selected frame before scheduling the next one.
export class Playback {
  constructor(advance, changed = () => {}, delay = 200) {
    this.advance = advance;
    this.changed = changed;
    this.delay = delay;
    this.playing = false;
    this.pending = false;
    this.timer = null;
  }
  schedule() {
    clearTimeout(this.timer);
    this.timer = this.playing && !this.pending ? setTimeout(() => this.step(), this.delay) : null;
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
  finish() {
    this.pending = false;
    this.schedule();
  }
}
