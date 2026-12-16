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
  } else if (presentation.kind === "display") {
    if (presentationKeys.length !== 2 || !Object.hasOwn(presentation, "frame") ||
        !["html", "canvas"].includes(presentation.frame)) throw new Error("Unsupported Lean Run form");
    parsedPresentation = { kind: "display", frame: presentation.frame, resultType: null };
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
export function hasSession(form) {
  const kind = presentationKind(form);
  return kind === "automaton" || kind === "display";
}
export function presenterKey(form) { return parseForm(form).presentation.resultType; }
export function sameForm(a, b) {
  const left = parseForm(a), right = parseForm(b);
  return left.input.kind === right.input.kind &&
    left.input.multiline === right.input.multiline &&
    left.presentation.kind === right.presentation.kind &&
    left.presentation.frame === right.presentation.frame &&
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
export function frameErrorText(frame, content = "html") {
  if (!frame || typeof frame !== "object" || typeof frame.label !== "string" ||
      (content === "html" && typeof frame.content !== "string") || !frame.error || typeof frame.error !== "object") {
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
export function formatPublishedResult(form, result, validateCanvas) {
  const { input, presentation } = parseForm(form);
  if (presentation.kind === "text") return formatResult(input.kind, result);
  if (presentation.kind === "custom") throw new Error("Custom results must be normalized by their presenter");
  if (presentation.kind === "canvas" || presentation.kind === "scene3d") {
    throw new Error(`${presentation.kind} results must be validated by their view module`);
  }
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
  if (presentation.frame === "canvas") {
    if (!validateCanvas) throw new Error("Canvas frames must be validated by their view module");
    validateCanvas(result.frame?.content);
    // The canvas contract bounds pixels and drawing commands independently.
    validateValueBudget({ ...result, frame: { ...result.frame, content: null } });
  } else {
    validateValueBudget(result, MAX_OUTPUT + PREVIEW_SHELL_BUDGET);
  }
  if (presentation.kind === "html") {
    if (typeof result.srcdoc !== "string") throw new Error("Lean returned an invalid HTML preview");
  } else if (presentation.kind === "automaton") {
    frameErrorText(result);
  } else if (presentation.kind === "display") {
    const { frame, demand, controls } = result;
    frameErrorText(frame, presentation.frame);
    if (!["idle", "step", "refine", "done", "error"].includes(demand) ||
        (frame.error.kind === "some") !== (demand === "error")) {
      throw new Error("Lean returned an invalid display demand");
    }
    if (!Array.isArray(controls) || !controls.length) throw new Error("Missing display controls");
    for (const [i, control] of controls.entries()) {
      if (!control || typeof control.label !== "string" || !control.label.trim() ||
          ![control.min, control.value, control.max].every(isUInt32) ||
          control.min >= control.max || control.value < control.min || control.value > control.max) {
        throw new Error(`Lean returned an invalid label or range for slider ${i + 1}`);
      }
    }
  }
  return result;
}

const isUInt32 = n => Number.isInteger(n) && n >= 0 && n <= 0xffffffff;

// The host checks the wire type. Only the worker owns the session's ranges.
export function validateTarget(values, controls) {
  if (!Array.isArray(values) || !values.length || (controls && values.length !== controls.length)) {
    throw new Error("Expected one value per slider");
  }
  for (const [i, n] of values.entries()) {
    if (!isUInt32(n) || (controls && (n < controls[i].min || n > controls[i].max))) {
      throw new Error("Slider value outside range");
    }
  }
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
