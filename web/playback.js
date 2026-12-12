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
    let more = false;
    try { more = (await this.advance()) !== false; }
    catch { /* The owning view reports failures. Stop scheduling. */ }
    if (generation !== this.generation) return;
    this.pending = false;
    if (!more) this.playing = false;
    this.changed();
    if (this.playing) this.schedule();
  }
}
