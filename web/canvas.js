import { formatError } from "./lifetime.js";
import { validateCanvasView } from "./canvas-contract.js";
export {
  MAX_CANVAS_DIMENSION,
  MAX_CANVAS_COMMANDS,
  MAX_CANVAS_POINTS,
  MAX_CANVAS_TEXT,
  validateCanvasView,
} from "./canvas-contract.js";

function rgbaString(color) {
  return `rgba(${color.r}, ${color.g}, ${color.b}, ${color.a / 255})`;
}

export function drawCanvas(canvas, raw) {
  const data = validateCanvasView(raw);
  canvas.width = data.width;
  canvas.height = data.height;
  canvas.style.aspectRatio = `${data.width} / ${data.height}`;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas rendering context is unavailable");
  ctx.save();
  try {
    ctx.clearRect(0, 0, data.width, data.height);
    if (data.pixels.kind === "some") {
      const bytes = data.pixels.value;
      const clamped = new Uint8ClampedArray(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      ctx.putImageData(new ImageData(clamped, data.width, data.height), 0, 0);
    }
    for (const cmd of data.commands) {
      switch (cmd.kind) {
        case "clear":
          ctx.fillStyle = rgbaString(cmd.value);
          ctx.fillRect(0, 0, data.width, data.height);
          break;
        case "fillRect": {
          const f = cmd.fields;
          ctx.fillStyle = rgbaString(f.color);
          ctx.fillRect(f.x, f.y, f.width, f.height);
          break;
        }
        case "strokeRect": {
          const f = cmd.fields;
          ctx.strokeStyle = rgbaString(f.color);
          ctx.lineWidth = f.lineWidth;
          ctx.strokeRect(f.x, f.y, f.width, f.height);
          break;
        }
        case "fillCircle": {
          const f = cmd.fields;
          ctx.beginPath();
          ctx.arc(f.cx, f.cy, f.radius, 0, Math.PI * 2);
          ctx.fillStyle = rgbaString(f.color);
          ctx.fill();
          break;
        }
        case "strokeCircle": {
          const f = cmd.fields;
          ctx.beginPath();
          ctx.arc(f.cx, f.cy, f.radius, 0, Math.PI * 2);
          ctx.strokeStyle = rgbaString(f.color);
          ctx.lineWidth = f.lineWidth;
          ctx.stroke();
          break;
        }
        case "line": {
          const f = cmd.fields;
          ctx.beginPath();
          ctx.moveTo(f.x1, f.y1);
          ctx.lineTo(f.x2, f.y2);
          ctx.strokeStyle = rgbaString(f.color);
          ctx.lineWidth = f.lineWidth;
          ctx.stroke();
          break;
        }
        case "polyline": {
          const f = cmd.fields;
          if (f.points.length >= 2) {
            ctx.beginPath();
            ctx.moveTo(f.points[0].x, f.points[0].y);
            for (let i = 1; i < f.points.length; ++i) {
              ctx.lineTo(f.points[i].x, f.points[i].y);
            }
            if (f.closed) ctx.closePath();
            ctx.strokeStyle = rgbaString(f.color);
            ctx.lineWidth = f.lineWidth;
            ctx.stroke();
          }
          break;
        }
        case "fillPolygon": {
          const f = cmd.fields;
          if (f.points.length >= 3) {
            ctx.beginPath();
            ctx.moveTo(f.points[0].x, f.points[0].y);
            for (let i = 1; i < f.points.length; ++i) {
              ctx.lineTo(f.points[i].x, f.points[i].y);
            }
            ctx.closePath();
            ctx.fillStyle = rgbaString(f.color);
            ctx.fill();
          }
          break;
        }
        case "text": {
          const f = cmd.fields;
          ctx.font = f.font;
          ctx.fillStyle = rgbaString(f.color);
          ctx.fillText(f.content, f.x, f.y);
          break;
        }
      }
    }
  } finally {
    ctx.restore();
  }
  return data;
}

export class CanvasHost {
  constructor(element, onError) {
    this.element = element;
    this.onError = onError;
    this.canvas = null;
    this.active = false;
  }
  get hasValue() { return this.active; }
  get shown() { return this.active && !this.element.hidden; }
  dispose() { this.clear(); }
  clear() {
    this.active = false;
    if (this.canvas) {
      // Zero canvas dimensions to release its GPU backing store immediately.
      this.canvas.width = 0;
      this.canvas.height = 0;
      this.canvas = null;
    }
    this.element.replaceChildren();
    this.element.hidden = true;
  }
  async show(data) {
    this.clear();
    try {
      const doc = this.element.ownerDocument;
      const figure = doc.createElement("figure");
      figure.className = "lean-run-canvas-figure";
      const canvas = doc.createElement("canvas");
      canvas.className = "lean-run-canvas-surface";
      canvas.setAttribute("role", "img");
      const validated = drawCanvas(canvas, data);
      canvas.setAttribute("aria-label", validated.caption || "Canvas result");
      figure.appendChild(canvas);
      if (validated.caption) {
        const caption = doc.createElement("figcaption");
        caption.className = "lean-run-canvas-caption";
        caption.textContent = validated.caption;
        figure.appendChild(caption);
      }
      this.canvas = canvas;
      this.element.appendChild(figure);
      this.element.hidden = false;
      this.active = true;
      return true;
    } catch (error) {
      this.clear();
      this.onError(new Error(formatError(error)));
      return false;
    }
  }
}
