import { singleFlight } from "./lifetime.js";

const create = "VersoLeanRun.Playback.create";
const drive = "VersoLeanRun.Playback.drive";

// A page owns one trusted program. Each placement owns its state cell and
// its stall deadline. A cancelled opening must never dispose a peer's program.
const waiting = new Set();
const shared = singleFlight((signal, open) => {
  return open(signal, () => { for (const touch of waiting) touch(); });
}, { dispose: program => program.dispose() });

globalThis.addEventListener?.("pagehide", event => { if (!event.persisted) shared.evict(); });

export function prepareController(open, signal, touch) {
  if (typeof WebAssembly === "undefined") return Promise.reject(Error("Live playback requires WebAssembly on the page"));
  if (!open) return Promise.reject(Error("Missing live playback contract"));
  if (shared.value && shared.value.status !== "active") shared.evict();
  if (touch) waiting.add(touch);
  return shared.acquire(signal, open).finally(() => waiting.delete(touch));
}

export class LivePlayer {
  constructor(runtime, send, changed, { display, delay, hidden, fail }) {
    this.runtime = runtime;
    this.send = send;
    this.changed = changed;
    this.fail = fail;
    this.cell = runtime.call(create, display, delay, hidden);
  }

  event(kind, value) {
    if (!this.cell) return false;
    const event = value === undefined ? { kind } : { kind, value };
    const { toolbar, effect, publication } = this.runtime.call(drive, this.cell, event);
    Object.assign(this, toolbar);
    if (effect.kind !== "keep") clearTimeout(this.timer);
    if (effect.kind === "arm") {
      const { stamp, ms } = effect.fields;
      this.timer = setTimeout(() => {
        try { this.event("tick", stamp); }
        catch (error) { this.fail(error); }
      }, ms);
    }
    if (publication === "refresh") this.changed();
    // Re-enter Lean after Play observers have had a chance to pause or edit.
    if (this.cell && effect.kind === "start") this.event("start");
    if (this.cell && effect.kind === "advance") this.send(null);
    if (this.cell && effect.kind === "dispatch") this.send(effect.value);
    return publication === "swap";
  }

  dispose() {
    clearTimeout(this.timer);
    this.cell = null;
  }
}
