import { formatError } from "./lifetime.js";

export const MAX_CANVAS_DIMENSION = 2048;
export const MAX_CANVAS_COMMANDS = 16384;
export const MAX_CANVAS_POINTS = 65536;
export const MAX_CANVAS_TEXT = 4096;

function requireByteChannel(value, label) {
  if (!Number.isInteger(value) || value < 0 || value > 255) {
    throw new Error(`Invalid canvas colour channel '${label}'`);
  }
}

function validateCanvasColor(color) {
  if (!color || typeof color !== "object") throw new Error("Invalid canvas colour");
  requireByteChannel(color.r, "r");
  requireByteChannel(color.g, "g");
  requireByteChannel(color.b, "b");
  requireByteChannel(color.a, "a");
}

function requireFinite(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`Canvas ${label} must be finite`);
  }
}

export function validateCanvasView(view) {
  if (!view || typeof view !== "object") throw new Error("Lean returned an invalid CanvasView");
  const { width, height, pixels, commands, caption } = view;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error("Canvas dimensions must be positive");
  }
  if (width > MAX_CANVAS_DIMENSION || height > MAX_CANVAS_DIMENSION) {
    throw new Error(`Canvas dimensions ${width}x${height} exceed ${MAX_CANVAS_DIMENSION}x${MAX_CANVAS_DIMENSION}`);
  }
  if (typeof caption !== "string" || caption.length > MAX_CANVAS_TEXT) {
    throw new Error(`Canvas caption must be text of at most ${MAX_CANVAS_TEXT} UTF-16 code units`);
  }
  if (!pixels || typeof pixels !== "object" || (pixels.kind !== "none" && pixels.kind !== "some")) {
    throw new Error("Canvas pixels must be an Option ByteArray");
  }
  if (pixels.kind === "some") {
    if (!(pixels.value instanceof Uint8Array)) throw new Error("Canvas pixels must be a Uint8Array");
    const expected = width * height * 4;
    if (pixels.value.byteLength !== expected) {
      throw new Error(`Canvas pixel buffer has ${pixels.value.byteLength} bytes; expected ${expected} for ${width}x${height} RGBA`);
    }
  }
  if (!Array.isArray(commands)) throw new Error("Canvas commands must be an Array");
  if (commands.length > MAX_CANVAS_COMMANDS) {
    throw new Error(`Canvas has ${commands.length} commands; limit is ${MAX_CANVAS_COMMANDS}`);
  }
  let totalPoints = 0;
  for (const cmd of commands) {
    if (!cmd || typeof cmd !== "object" || typeof cmd.kind !== "string") {
      throw new Error("Invalid canvas command");
    }
    switch (cmd.kind) {
      case "clear":
        validateCanvasColor(cmd.value);
        break;
      case "fillRect": {
        const f = cmd.fields;
        if (!f || typeof f !== "object") throw new Error("Invalid canvas fillRect command");
        requireFinite(f.x, "fillRect.x");
        requireFinite(f.y, "fillRect.y");
        requireFinite(f.width, "fillRect.width");
        requireFinite(f.height, "fillRect.height");
        validateCanvasColor(f.color);
        break;
      }
      case "strokeRect": {
        const f = cmd.fields;
        if (!f || typeof f !== "object") throw new Error("Invalid canvas strokeRect command");
        requireFinite(f.x, "strokeRect.x");
        requireFinite(f.y, "strokeRect.y");
        requireFinite(f.width, "strokeRect.width");
        requireFinite(f.height, "strokeRect.height");
        requireFinite(f.lineWidth, "strokeRect.lineWidth");
        if (f.lineWidth <= 0) throw new Error("Canvas strokeRect requires positive lineWidth");
        validateCanvasColor(f.color);
        break;
      }
      case "fillCircle": {
        const f = cmd.fields;
        if (!f || typeof f !== "object") throw new Error("Invalid canvas fillCircle command");
        requireFinite(f.cx, "fillCircle.cx");
        requireFinite(f.cy, "fillCircle.cy");
        requireFinite(f.radius, "fillCircle.radius");
        if (f.radius < 0) throw new Error("Canvas fillCircle requires non-negative radius");
        validateCanvasColor(f.color);
        break;
      }
      case "strokeCircle": {
        const f = cmd.fields;
        if (!f || typeof f !== "object") throw new Error("Invalid canvas strokeCircle command");
        requireFinite(f.cx, "strokeCircle.cx");
        requireFinite(f.cy, "strokeCircle.cy");
        requireFinite(f.radius, "strokeCircle.radius");
        requireFinite(f.lineWidth, "strokeCircle.lineWidth");
        if (f.radius < 0 || f.lineWidth <= 0) {
          throw new Error("Canvas strokeCircle requires non-negative radius and positive lineWidth");
        }
        validateCanvasColor(f.color);
        break;
      }
      case "line": {
        const f = cmd.fields;
        if (!f || typeof f !== "object") throw new Error("Invalid canvas line command");
        requireFinite(f.x1, "line.x1");
        requireFinite(f.y1, "line.y1");
        requireFinite(f.x2, "line.x2");
        requireFinite(f.y2, "line.y2");
        requireFinite(f.lineWidth, "line.lineWidth");
        if (f.lineWidth <= 0) throw new Error("Canvas line requires positive lineWidth");
        validateCanvasColor(f.color);
        break;
      }
      case "polyline": {
        const f = cmd.fields;
        if (!f || typeof f !== "object" || !Array.isArray(f.points) || typeof f.closed !== "boolean") {
          throw new Error("Invalid canvas polyline command");
        }
        requireFinite(f.lineWidth, "polyline.lineWidth");
        if (f.lineWidth <= 0) throw new Error("Canvas polyline requires positive lineWidth");
        totalPoints += f.points.length;
        if (totalPoints > MAX_CANVAS_POINTS) throw new Error(`Canvas exceeds ${MAX_CANVAS_POINTS} total path points`);
        for (const pt of f.points) {
          if (!pt || typeof pt !== "object") throw new Error("Invalid canvas point");
          requireFinite(pt.x, "point.x");
          requireFinite(pt.y, "point.y");
        }
        validateCanvasColor(f.color);
        break;
      }
      case "fillPolygon": {
        const f = cmd.fields;
        if (!f || typeof f !== "object" || !Array.isArray(f.points)) {
          throw new Error("Invalid canvas fillPolygon command");
        }
        totalPoints += f.points.length;
        if (totalPoints > MAX_CANVAS_POINTS) throw new Error(`Canvas exceeds ${MAX_CANVAS_POINTS} total path points`);
        for (const pt of f.points) {
          if (!pt || typeof pt !== "object") throw new Error("Invalid canvas point");
          requireFinite(pt.x, "point.x");
          requireFinite(pt.y, "point.y");
        }
        validateCanvasColor(f.color);
        break;
      }
      case "text": {
        const f = cmd.fields;
        if (!f || typeof f !== "object") throw new Error("Invalid canvas text command");
        requireFinite(f.x, "text.x");
        requireFinite(f.y, "text.y");
        if (typeof f.content !== "string" || typeof f.font !== "string" ||
            f.content.length > MAX_CANVAS_TEXT || f.font.length > MAX_CANVAS_TEXT) {
          throw new Error(`Canvas text exceeds ${MAX_CANVAS_TEXT} UTF-16 code units`);
        }
        validateCanvasColor(f.color);
        break;
      }
      default:
        throw new Error(`Unsupported canvas command '${cmd.kind}'`);
    }
  }
  return view;
}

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
