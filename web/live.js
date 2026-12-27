import { singleFlight } from "./lifetime.js";
import { playbackCreate, playbackDrive } from "./contract.js";

// A published page has one controller. Editor placements share one only
// within a widget configuration and RPC session. Each waiter has its own timer.
export function createControllerOwner() {
  const waiting = new Set();
  const shared = singleFlight((signal, open) =>
    open(signal, () => { for (const touch of waiting) touch(); }),
    { dispose: program => program.dispose() });
  let mounts = 0;
  return {
    waiting, shared,
    retain() {
      ++mounts;
      return () => { if (--mounts === 0) shared.evict(); };
    },
  };
}

const site = createControllerOwner();
globalThis.addEventListener?.("pagehide", event => { if (!event.persisted) site.shared.evict(); });

export function prepareController(open, signal, touch, owner = site) {
  const { waiting, shared } = owner;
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
    this.cell = runtime.call(playbackCreate, display, delay, hidden);
  }

  event(kind, value) {
    if (!this.cell) return false;
    const event = value === undefined ? { kind } : { kind, value };
    const { toolbar, effect, publication } = this.runtime.call(playbackDrive, this.cell, event);
    this.toolbar = Object.freeze(toolbar);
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
    if (this.cell && (effect.kind === "advance" || effect.kind === "dispatch")) this.send(effect);
    return publication === "swap";
  }

  dispose() {
    clearTimeout(this.timer);
    this.cell = null;
  }
}
