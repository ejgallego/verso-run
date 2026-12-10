import { enhance, busyStates } from "./renderer.js";

const deckKeys = new Set(["Escape", "PageUp", "PageDown"]);
const tabKeys = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "Enter", " "]);
function consumesKey({ target, key }) {
  if (target instanceof HTMLTextAreaElement) return key !== "Escape";
  // Text fields and selects use arrows, Home, End and Space.
  if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement) return !deckKeys.has(key);
  // A sequence's step tabs move the selection with arrows, Home and End.
  if (target.getAttribute?.("role") === "tab") return tabKeys.has(key);
  if (target instanceof HTMLCanvasElement && target.classList.contains("lean-run-scene3d-surface")) return !deckKeys.has(key);
  if (target instanceof HTMLButtonElement || target.localName === "summary") return key === "Enter" || key === " ";
  return false;
}

// States that end a Run with something to show.
const pending = new Set(["loading", "running", "loading view"]);
const resultStates = new Set(["success", "failed", "invalid input"]);

// A view can be taller than its slide, which scrolls. Once a result appears,
// scroll the slide to show the console's end, but never past the status line,
// so a reader sees the state and as much of the result as fits.
function showResult(element) {
  const slide = element.closest(".slides > section");
  if (!slide?.classList.contains("present") || Reveal.isScrollView?.()) return;
  const frame = slide.getBoundingClientRect();
  const scale = frame.height / slide.offsetHeight || 1;
  const end = element.querySelector(".lean-run-console").getBoundingClientRect().bottom;
  const start = element.querySelector(".lean-run-status").getBoundingClientRect().top;
  const below = (end - frame.bottom) / scale;
  if (below <= 0) return;
  const behavior = matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
  // A status line already above the slide's top leaves the scroll where it is.
  slide.scrollBy({ top: Math.min(below, Math.max(0, (start - frame.top) / scale)), behavior });
}

addEventListener("DOMContentLoaded", () => {
  // Stylesheets size controls from this factor so they stay readable and
  // tappable after Reveal scales the canvas down.
  const publishScale = () =>
    Reveal.getRevealElement().style.setProperty("--lean-run-scale", String(Reveal.getScale()));
  for (const name of ["ready", "resize"]) Reveal.on(name, publishScale);
  if (Reveal.isReady()) publishScale();

  const forms = new Map();
  const visible = element => {
    const slide = element.closest(".slides section");
    if (slide && !slide.classList.contains("present")) return false;
    for (let ancestor = element; ancestor; ancestor = ancestor.parentElement) {
      if (!ancestor.classList.contains("fragment")) continue;
      const shown = ancestor.classList.contains("visible");
      if (ancestor.classList.contains("fade-out") ? shown : !shown) return false;
      if (ancestor.classList.contains("fade-in-then-out") &&
          !ancestor.classList.contains("current-fragment")) return false;
    }
    return true;
  };
  const attach = element => {
    const description = JSON.parse(element.dataset.experiment);
    if (description.collapsed) {
      const source = element.querySelector(".lean-run-source");
      if (source.tagName !== "DETAILS") {
        const details = document.createElement("details");
        details.className = "lean-run-source";
        const summary = document.createElement("summary");
        summary.textContent = "View Lean implementation";
        details.append(summary, ...source.childNodes);
        source.replaceWith(details);
      }
    }
    const owner = enhance(element);
    forms.set(element, owner);
    // Reveal also uses Enter, arrows, and Space. Keep a key from the deck only
    // when the focused control consumes it, so presentation remotes, which send
    // PageUp/PageDown or arrows, still change slides after a button was clicked.
    // These guards share the placement's lifetime.
    element.addEventListener("keydown", event => {
      if (consumesKey(event)) event.stopPropagation();
    }, { signal: owner.signal });
    const watcher = new MutationObserver(records => {
      if (records.some(record => pending.has(record.oldValue)) && resultStates.has(element.dataset.state))
        requestAnimationFrame(() => { if (!owner.signal.aborted && element.isConnected) showResult(element); });
    });
    watcher.observe(element, { attributes: true, attributeFilter: ["data-state"], attributeOldValue: true });
    owner.signal.addEventListener("abort", () => watcher.disconnect());
    element.addEventListener("submit", event => {
      if (!visible(element)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    }, { capture: true, signal: owner.signal });
  };
  const stopHidden = () => {
    for (const [element, owner] of forms) {
      const shown = visible(element);
      // Unvisited placements have no session to stop. Keep their initial Ready
      // state; entering a slide must not imply an earlier Run or cancellation.
      if (!shown && element.dataset.state && !["idle", "stopped"].includes(element.dataset.state)) {
        owner.stop();
      }
      // The current slide's consoles open their programs before Run.
      owner.inView(shown);
      element.querySelector('[type="submit"]').disabled = !shown || busyStates.has(element.dataset.state);
    }
  };
  const refresh = () => {
    for (const [element, owner] of forms) {
      if (!element.isConnected || owner.signal.aborted) {
        owner.dispose();
        forms.delete(element);
      }
    }
    for (const element of document.querySelectorAll(".lean-run-slides")) {
      if (!forms.has(element)) attach(element);
    }
    stopHidden();
  };
  for (const name of ["ready", "slidechanged", "fragmentshown", "fragmenthidden"]) Reveal.on(name, stopHidden);
  new MutationObserver(refresh).observe(document.querySelector(".reveal .slides"),
    { childList: true, subtree: true });
  refresh();
});
