// Structured wire forms match Lean's typed InputKind / PresentationKind model.
function isPlainObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
export function parseForm(form) {
  if (!isPlainObject(form)) throw new Error("Unsupported Lean Run form");
  const keys = Object.keys(form);
  if (keys.length !== 2 || !Object.hasOwn(form, "input") || !Object.hasOwn(form, "presentation")) {
    throw new Error("Unsupported Lean Run form");
  }
  const { input, presentation } = form;
  if (!isPlainObject(input) || !Object.hasOwn(input, "kind")) {
    throw new Error("Unsupported Lean Run form");
  }
  const inputKeys = Object.keys(input);
  let parsedInput;
  if (input.kind === "string") {
    if (inputKeys.length !== 2 || !Object.hasOwn(input, "multiline") || typeof input.multiline !== "boolean") {
      throw new Error("Unsupported Lean Run form");
    }
    parsedInput = { kind: "string", multiline: input.multiline };
  } else if (["nat", "bool", "uint64"].includes(input.kind)) {
    if (inputKeys.length !== 1) throw new Error("Unsupported Lean Run form");
    parsedInput = { kind: input.kind, multiline: false };
  } else {
    throw new Error("Unsupported Lean Run form");
  }
  if (!isPlainObject(presentation) || !Object.hasOwn(presentation, "kind")) {
    throw new Error("Unsupported Lean Run form");
  }
  const presentationKeys = Object.keys(presentation);
  let parsedPresentation;
  if (["text", "html", "sequence", "automaton", "canvas", "scene3d"].includes(presentation.kind)) {
    if (presentationKeys.length !== 1) throw new Error("Unsupported Lean Run form");
    parsedPresentation = { kind: presentation.kind, resultType: null };
  } else if (presentation.kind === "custom") {
    if (presentationKeys.length !== 2 || !Object.hasOwn(presentation, "resultType") ||
        typeof presentation.resultType !== "string" || !presentation.resultType.length) {
      throw new Error("Unsupported Lean Run form");
    }
    parsedPresentation = { kind: "custom", resultType: presentation.resultType };
  } else {
    throw new Error("Unsupported Lean Run form");
  }
  return { input: parsedInput, presentation: parsedPresentation };
}
export function scalarKind(form) { return parseForm(form).input.kind; }
export function presentationKind(form) { return parseForm(form).presentation.kind; }
export function presenterKey(form) { return parseForm(form).presentation.resultType; }
export function sameForm(a, b) {
  const left = parseForm(a), right = parseForm(b);
  return left.input.kind === right.input.kind &&
    left.input.multiline === right.input.multiline &&
    left.presentation.kind === right.presentation.kind &&
    left.presentation.resultType === right.presentation.resultType;
}
// Concrete scalar form policy, shared by the host and its worker.
export const MAX_STRING = 4096;
export const MAX_NAT_DIGITS = 256;
export const MAX_OUTPUT = 65536;
export const MAX_UINT64 = (1n << 64n) - 1n;
export const MAX_FRAMES = 128;
// Exact UTF-16 length of `VersoLeanRun.Preview.document ""` (verified against
// Lean in tests/preview-policy.py) so CSP shell boilerplate does not eat the
// author's MAX_OUTPUT content budget across multi-frame sequences.
export const PREVIEW_SHELL_BUDGET = 287;
// VIR's compiler contract validates the types. The bridge only bounds the
// structured value it transfers; it does not decode or render HTML itself.
export const MAX_VALUE_NODES = 16384;
export const MAX_VALUE_DEPTH = 128;
export const MAX_CANVAS_DIMENSION = 2048;
export const MAX_CANVAS_COMMANDS = 16384;
export const MAX_CANVAS_POINTS = 65536;
export const MAX_CANVAS_TEXT = 4096;
export const MAX_SCENE3D_DIMENSION = 2048;
export const MAX_SCENE3D_MESHES = 64;
export const MAX_SCENE3D_LINES = 256;
export const MAX_SCENE3D_POINTS = 64;
export const MAX_SCENE3D_VERTICES = 262144;
export const MAX_SCENE3D_INDICES = 786432;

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
function validateVec3(vec, label) {
  if (!vec || typeof vec !== "object") throw new Error(`Invalid Scene3D ${label}`);
  requireFinite(vec.x, `${label}.x`);
  requireFinite(vec.y, `${label}.y`);
  requireFinite(vec.z, `${label}.z`);
}
export function validateScene3DView(view) {
  if (!view || typeof view !== "object") throw new Error("Lean returned an invalid Scene3DView");
  const { width, height, background, camera, meshes, lines, points, showAxes, caption } = view;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error("Scene3D dimensions must be positive");
  }
  if (width > MAX_SCENE3D_DIMENSION || height > MAX_SCENE3D_DIMENSION) {
    throw new Error(`Scene3D dimensions ${width}x${height} exceed ${MAX_SCENE3D_DIMENSION}x${MAX_SCENE3D_DIMENSION}`);
  }
  validateCanvasColor(background);
  if (!camera || typeof camera !== "object") throw new Error("Invalid Scene3D camera");
  validateVec3(camera.position, "camera.position");
  validateVec3(camera.target, "camera.target");
  validateVec3(camera.up, "camera.up");
  requireFinite(camera.fovDeg, "camera.fovDeg");
  if (camera.fovDeg <= 0 || camera.fovDeg >= 180) throw new Error("Scene3D camera fovDeg must be between 0 and 180");
  requireFinite(camera.near, "camera.near");
  requireFinite(camera.far, "camera.far");
  if (camera.near <= 0 || camera.far <= camera.near) throw new Error("Scene3D camera requires 0 < near < far");
  if (typeof showAxes !== "boolean") throw new Error("Scene3D showAxes must be a Bool");
  if (typeof caption !== "string" || caption.length > MAX_CANVAS_TEXT) {
    throw new Error(`Scene3D caption must be text of at most ${MAX_CANVAS_TEXT} UTF-16 code units`);
  }
  if (!Array.isArray(meshes) || meshes.length > MAX_SCENE3D_MESHES) {
    throw new Error(`Scene3D meshes must be an Array of at most ${MAX_SCENE3D_MESHES} items`);
  }
  if (!Array.isArray(lines) || lines.length > MAX_SCENE3D_LINES) {
    throw new Error(`Scene3D lines must be an Array of at most ${MAX_SCENE3D_LINES} items`);
  }
  if (!Array.isArray(points) || points.length > MAX_SCENE3D_POINTS) {
    throw new Error(`Scene3D points must be an Array of at most ${MAX_SCENE3D_POINTS} items`);
  }
  let totalVerts = 0, totalIndices = 0;
  for (const mesh of meshes) {
    if (!mesh || typeof mesh !== "object") throw new Error("Invalid Scene3D mesh");
    if (!(mesh.positions instanceof Uint8Array) || mesh.positions.byteLength % 12 !== 0) {
      throw new Error("Scene3D mesh positions must be a Uint8Array aligned to 12 bytes");
    }
    const vertCount = mesh.positions.byteLength / 12;
    totalVerts += vertCount;
    if (totalVerts > MAX_SCENE3D_VERTICES) throw new Error(`Scene3D exceeds ${MAX_SCENE3D_VERTICES} total vertices`);
    if (!(mesh.normals instanceof Uint8Array) ||
        (mesh.normals.byteLength !== 0 && mesh.normals.byteLength !== mesh.positions.byteLength)) {
      throw new Error("Scene3D mesh normals must be empty or match positions byte length");
    }
    if (!(mesh.colors instanceof Uint8Array) ||
        (mesh.colors.byteLength !== 0 && mesh.colors.byteLength !== vertCount * 4)) {
      throw new Error("Scene3D mesh colors must be empty or 4 RGBA bytes per vertex");
    }
    if (!(mesh.indices instanceof Uint8Array)) throw new Error("Scene3D mesh indices must be a Uint8Array");
    if (mesh.indices.byteLength > 0) {
      if (mesh.indices.byteLength % 12 !== 0) {
        throw new Error("Scene3D mesh indices must be a multiple of 12 bytes (UInt32 triangle triples)");
      }
      const idxCount = mesh.indices.byteLength / 4;
      totalIndices += idxCount;
      if (totalIndices > MAX_SCENE3D_INDICES) throw new Error(`Scene3D exceeds ${MAX_SCENE3D_INDICES} total indices`);
      const view32 = new DataView(mesh.indices.buffer, mesh.indices.byteOffset, mesh.indices.byteLength);
      for (let i = 0; i < idxCount; ++i) {
        if (view32.getUint32(i * 4, true) >= vertCount) {
          throw new Error("Scene3D mesh index out of range");
        }
      }
    } else if (vertCount % 3 !== 0) {
      throw new Error("Scene3D non-indexed mesh vertex count must be a multiple of 3");
    }
    validateCanvasColor(mesh.color);
    if (typeof mesh.wireframe !== "boolean") throw new Error("Scene3D mesh wireframe must be a Bool");
  }
  for (const line of lines) {
    if (!line || typeof line !== "object") throw new Error("Invalid Scene3D polyline");
    if (!(line.positions instanceof Uint8Array) || line.positions.byteLength % 12 !== 0) {
      throw new Error("Scene3D polyline positions must be a Uint8Array aligned to 12 bytes");
    }
    const vertCount = line.positions.byteLength / 12;
    totalVerts += vertCount;
    if (totalVerts > MAX_SCENE3D_VERTICES) throw new Error(`Scene3D exceeds ${MAX_SCENE3D_VERTICES} total vertices`);
    if (!(line.colors instanceof Uint8Array) ||
        (line.colors.byteLength !== 0 && line.colors.byteLength !== vertCount * 4)) {
      throw new Error("Scene3D polyline colors must be empty or 4 RGBA bytes per vertex");
    }
    validateCanvasColor(line.color);
    if (typeof line.closed !== "boolean") throw new Error("Scene3D polyline closed must be a Bool");
  }
  for (const cloud of points) {
    if (!cloud || typeof cloud !== "object") throw new Error("Invalid Scene3D point cloud");
    if (!(cloud.positions instanceof Uint8Array) || cloud.positions.byteLength % 12 !== 0) {
      throw new Error("Scene3D point cloud positions must be a Uint8Array aligned to 12 bytes");
    }
    const vertCount = cloud.positions.byteLength / 12;
    totalVerts += vertCount;
    if (totalVerts > MAX_SCENE3D_VERTICES) throw new Error(`Scene3D exceeds ${MAX_SCENE3D_VERTICES} total vertices`);
    if (!(cloud.colors instanceof Uint8Array) ||
        (cloud.colors.byteLength !== 0 && cloud.colors.byteLength !== vertCount * 4)) {
      throw new Error("Scene3D point cloud colors must be empty or 4 RGBA bytes per point");
    }
    validateCanvasColor(cloud.color);
    requireFinite(cloud.pointSize, "pointCloud.pointSize");
    if (cloud.pointSize < 1 || cloud.pointSize > 64) throw new Error("Scene3D pointSize must be between 1 and 64");
  }
  return view;
}
export function frameErrorText(frame) {
  if (!frame || typeof frame !== "object" || typeof frame.label !== "string" ||
      typeof frame.content !== "string" || !frame.error || typeof frame.error !== "object") {
    throw new Error("Lean returned an invalid rendered frame");
  }
  if (frame.error.kind === "none") return "";
  if (frame.error.kind === "some" && typeof frame.error.value === "string") return frame.error.value;
  throw new Error("Lean returned an invalid frame error");
}
export function validateValueBudget(value, maxChars = MAX_OUTPUT) {
  const pending = [[value, 0]];
  let size = 0, nodes = 0;
  while (pending.length) {
    const [value, depth] = pending.pop();
    if (++nodes > MAX_VALUE_NODES || depth > MAX_VALUE_DEPTH) throw new Error("Result exceeds its structured-value limit");
    if (typeof value === "string") size += value.length;
    else if (value !== null && typeof value === "object") {
      const children = Array.isArray(value) ? value : Object.values(value);
      // Every queued value must still be visited. Reserve its place before
      // adding children, and check arrays without copying their contents.
      if (children.length > MAX_VALUE_NODES - nodes - pending.length) throw new Error("Result exceeds its structured-value limit");
      for (const child of children) pending.push([child, depth + 1]);
    } else if (value !== null && !["boolean", "number", "bigint"].includes(typeof value)) {
      throw new Error("Lean returned an invalid structured value");
    }
    if (size > maxChars) throw new Error(`Result exceeds ${maxChars} UTF-16 code units`);
  }
}
export function formatPublishedResult(form, result) {
  const { input, presentation } = parseForm(form);
  if (presentation.kind === "text") return formatResult(input.kind, result);
  if (presentation.kind === "custom") throw new Error("Custom results must be normalized by their presenter");
  if (presentation.kind === "canvas") return validateCanvasView(result);
  if (presentation.kind === "scene3d") return validateScene3DView(result);
  if (!result || typeof result !== "object") throw new Error("Lean returned an invalid rendered result");
  if (presentation.kind === "sequence") {
    if (!Array.isArray(result.steps) || result.steps.length >= MAX_FRAMES) {
      throw new Error("Lean returned an invalid sequence presentation");
    }
    const frameCount = result.steps.length + 1;
    validateValueBudget(result, MAX_OUTPUT + frameCount * PREVIEW_SHELL_BUDGET);
    frameErrorText(result.initial);
    for (const step of result.steps) frameErrorText(step);
    return result;
  }
  validateValueBudget(result, MAX_OUTPUT + PREVIEW_SHELL_BUDGET);
  if (presentation.kind === "html") {
    if (typeof result.srcdoc !== "string") throw new Error("Lean returned an invalid HTML preview");
  } else if (presentation.kind === "automaton") {
    frameErrorText(result);
  }
  return result;
}
export function validateInput(shape, value) {
  if (typeof value !== "string") throw new Error("Input must be text");
  if (shape === "string") {
    if (value.length > MAX_STRING) throw new Error(`Use at most ${MAX_STRING} UTF-16 code units`);
  } else if (shape === "nat" || shape === "uint64") {
    const uint64 = `Enter an unsigned 64-bit integer from 0 to ${MAX_UINT64}`;
    if (!/^[0-9]+$/.test(value)) {
      throw new Error(shape === "uint64" ? uint64 : "Enter a non-negative decimal natural number");
    }
    if (value.length > MAX_NAT_DIGITS) throw new Error(`Use at most ${MAX_NAT_DIGITS} decimal digits`);
    if (shape === "uint64" && BigInt(value) > MAX_UINT64) throw new Error(uint64);
  } else if (shape === "bool") {
    if (value !== "true" && value !== "false") throw new Error("Choose true or false");
  } else throw new Error("Unsupported Lean Run interface");
  // Decimal text is VIR's exact Nat boundary representation. Never convert to Number.
  return value;
}
export function decodeInput(shape, value) {
  validateInput(shape, value);
  if (shape === "bool") return value === "true";
  if (shape === "uint64") return BigInt(value);
  return value;
}
export function formatResult(shape, result) {
  if (!["string", "nat", "bool", "uint64"].includes(shape)) throw new Error("Unsupported Lean Run interface");
  if (shape === "string" && typeof result !== "string") throw new Error("Lean returned an invalid String");
  if (shape === "nat" && !(typeof result === "bigint" && result >= 0n)) {
    throw new Error("Lean returned an invalid exact Nat");
  }
  if (shape === "bool" && typeof result !== "boolean") throw new Error("Lean returned an invalid Bool");
  if (shape === "uint64" && !(typeof result === "bigint" && result >= 0n && result <= MAX_UINT64)) {
    throw new Error("Lean returned an invalid exact UInt64");
  }
  const text = String(result);
  if (text.length > MAX_OUTPUT) throw new Error(`Result exceeds ${MAX_OUTPUT} UTF-16 code units`);
  return text;
}
