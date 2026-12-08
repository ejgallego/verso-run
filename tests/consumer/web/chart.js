// Minimal static { show, clear } renderer with no workerModule and no pause/dispose hooks.
export function mount(slot) {
  const root = document.createElement("div");
  root.className = "chart-view";
  slot.append(root);
  return {
    show(value) {
      root.dataset.measuredWidth = String(Math.round(slot.getBoundingClientRect().width));
      root.textContent = `${value.title}: ${Array.from(value.bars).join(",")}`;
    },
    clear() {
      delete root.dataset.measuredWidth;
      root.textContent = "";
    },
  };
}
