import * as React from "./vendor/preact.js";
import { createRunUi, busyStates } from "./ui.js";
import { siteBackend } from "./backend.js";

export { busyStates };

const { RunConsole } = createRunUi(React);

const owners = new Map();
const retired = new WeakSet();
const initialized = new WeakSet();
const draftValues = new WeakMap();
let observing = false;
let viewport = null;
let instance = 0;

const watchViewport = element => {
  viewport ??= new IntersectionObserver(entries => {
    for (const entry of entries) owners.get(entry.target)?.inView(entry.isIntersecting);
  });
  viewport.observe(element);
};

function hasElementMutation(nodes) {
  for (const node of nodes) {
    if (node.nodeType === 1) return true;
  }
  return false;
}

function reconcile(records) {
  let removed = false, added = false;
  for (const record of records) {
    if (!removed && hasElementMutation(record.removedNodes)) removed = true;
    if (!added && hasElementMutation(record.addedNodes)) added = true;
    if (removed && added) break;
  }
  if (!removed && !added) return;
  if (removed) {
    for (const [element, owner] of owners) {
      if (!element.isConnected) {
        owner.dispose();
        retired.add(element);
      }
    }
  }
  if (added) {
    // Slides and infoview placements own their own discovery/binding. A reinserted
    // Manual/Blog node gets a fresh idle owner; connected DOM moves keep the existing one.
    for (const element of document.querySelectorAll('.lean-run:not(.lean-run-slides):not([data-lean-run-context="infoview"])')) {
      if (retired.has(element) || !initialized.has(element)) {
        retired.delete(element);
        enhance(element);
      }
    }
  }
}

addEventListener("pagehide", event => {
  for (const owner of owners.values()) {
    // A cached page retains its controls and listeners when Back restores it.
    if (event.persisted) owner.stop("idle");
    else owner.dispose();
  }
  if (!event.persisted) owners.clear();
});

document.addEventListener("visibilitychange", () => {
  for (const owner of owners.values()) {
    if (document.hidden) owner.pause(); else owner.resume();
  }
});

export function enhance(element, backend = siteBackend) {
  // Reveal can clone the marker without cloning a placement's ownership.
  const existing = owners.get(element);
  if (!observing) {
    new MutationObserver(reconcile).observe(document.documentElement, { childList: true, subtree: true });
    observing = true;
  }
  if (!element.isConnected) { existing?.dispose(); return null; }
  if (existing) return existing;

  const lifetime = new AbortController();
  const binding = { signal: lifetime.signal };
  const description = JSON.parse(element.dataset.experiment);
  const savedDraft = draftValues.get(element);
  if (savedDraft !== undefined) {
    draftValues.delete(element);
    description.initialInput = savedDraft;
  }
  const id = `lean-run-${++instance}`;
  initialized.add(element);

  // Mount the shared declarative <RunConsole> into a clean mount container,
  // replacing the server-rendered fallback console while preserving .lean-run-source.
  const existingMount = element.querySelector(".lean-run-mount");
  const serverConsole = element.querySelector(".lean-run-console");
  const fallbackHtml = serverConsole ? serverConsole.outerHTML : "";
  const mount = document.createElement("div");
  mount.className = "lean-run-mount";
  if (existingMount) existingMount.replaceWith(mount);
  else if (serverConsole) serverConsole.replaceWith(mount);
  else element.appendChild(mount);

  const controllerRef = { current: null };
  React.render(React.createElement(RunConsole, {
    description,
    backend,
    context: "site",
    hostElement: element,
    instanceId: id,
    controllerRef,
  }), mount);

  const owner = {
    signal: lifetime.signal,
    prepare: () => { if (!lifetime.signal.aborted) controllerRef.current?.prepare(); },
    inView: shown => { if (!lifetime.signal.aborted) controllerRef.current?.inView(shown); },
    stop: state => { if (!lifetime.signal.aborted) controllerRef.current?.stop(state); },
    pause: () => { if (!lifetime.signal.aborted) controllerRef.current?.pause(); },
    resume: () => { if (!lifetime.signal.aborted) controllerRef.current?.resume(); },
    dispose: () => {
      if (lifetime.signal.aborted) return;
      lifetime.abort();
      viewport?.unobserve(element);
      const liveControl = mount.querySelector("input, textarea, select");
      const draft = liveControl ? liveControl.value : null;
      if (draft !== null) draftValues.set(element, draft);
      React.render(null, mount);
      if (fallbackHtml) {
        const temp = document.createElement("div");
        temp.innerHTML = fallbackHtml;
        if (temp.firstElementChild) {
          if (draft !== null) {
            const restored = temp.firstElementChild.querySelector("input, textarea, select");
            if (restored) restored.value = draft;
          }
          mount.replaceWith(temp.firstElementChild);
        } else {
          mount.remove();
        }
      } else {
        mount.remove();
      }
      delete element.dataset.enhanced;
      delete element.dataset.state;
      element.removeAttribute("data-stale");
      owners.delete(element);
    },
  };

  element.addEventListener("lean-run-stop", () => owner.stop(), binding);
  element.addEventListener("lean-run-dispose", () => owner.dispose(), binding);
  // Slides report their own visibility.
  if (!element.classList.contains("lean-run-slides")) watchViewport(element);
  owners.set(element, owner);
  return owner;
}
