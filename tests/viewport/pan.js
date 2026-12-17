// Only the viewport needs a gesture adapter. Flat controls already form a target.
export function attachPan(canvas, zoom, submit) {
  const origin = { x: 32768, y: 24576 };
  let center = origin, drag;

  // Fold every relative gesture into an absolute target before coalescing.
  function pan(from, dx, dy) {
    const units = 256 / 2 ** zoom();
    const shift = (p, d, size) => Math.max(0, Math.min(256 * size, Math.round(p + d * units)));
    center = { x: shift(from.x, dx, canvas.width), y: shift(from.y, dy, canvas.height) };
    submit();
  }

  canvas.onpointerdown = e => {
    if (!canvas.width || !e.isPrimary || e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, center };
  };
  canvas.onpointermove = e => {
    if (drag?.id !== e.pointerId) return;
    const rect = canvas.getBoundingClientRect();
    pan(drag.center, (drag.x - e.clientX) * canvas.width / rect.width,
      (drag.y - e.clientY) * canvas.height / rect.height);
  };
  canvas.onlostpointercapture = () => { drag = null; };
  canvas.onkeydown = e => {
    const delta = { ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, -8], ArrowDown: [0, 8] }[e.key];
    if (!canvas.width || !delta || drag) return;
    e.preventDefault();
    pan(center, ...delta);
  };
  return {
    target: ({ zoom, limit }) => ({ window: { ...center, zoom }, limit }),
    cancel: () => { drag = null; },
    reset: () => { center = origin; drag = null; },
  };
}
