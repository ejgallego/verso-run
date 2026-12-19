import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseDescription, parseForm, sameForm, decodeInput, formatPublishedResult } from "../web/contract.js";
import { validateCanvasView } from "../web/canvas.js";
import { validateScene3DView } from "../web/scene3d.js";

// Consume Lean's emitted structured forms and compiler contracts, rather than
// duplicating the admitted form list in JavaScript.
const forms = JSON.parse(readFileSync(process.argv[2], "utf8"));
const scalars = {
  String: { kind: "string", input: "<b>& λ\ntext", decoded: "<b>& λ\ntext", result: "<b>& λ\ntext" },
  Nat: { kind: "nat", input: "9007199254740993", decoded: "9007199254740993", result: 9007199254740993n },
  Bool: { kind: "bool", input: "false", decoded: false, result: false },
  UInt64: { kind: "uint64", input: "18446744073709551615", decoded: 18446744073709551615n, result: 18446744073709551615n },
};
assert.ok(forms.length > 0);
assert.equal(new Set(forms.map(({ form }) => JSON.stringify(form))).size, forms.length);
const covered = new Set();
for (const { form: wire, expectedExport } of forms) {
  const { form } = parseDescription(JSON.stringify({ form: wire }));
  assert.deepEqual(form, wire);
  assert.ok([form, form.input, form.presentation].every(Object.isFrozen));
  assert.deepEqual(parseForm(structuredClone(form)), wire);
  const presentation = form.presentation.kind;
  assert.equal(sameForm(form, { presentation: form.presentation, input: form.input }), true);
  assert.equal(expectedExport.effect, ["display", "automaton"].includes(presentation) ? "runtime" : "pure");
  assert.equal(expectedExport.args.length, 1);
  const descriptor = expectedExport.args[0];
  const type = descriptor.native.metadata?.declaration ??
    ({string:"String", nat:"Nat", unsigned:"UInt64"}[descriptor.native.type.tag]);
  assert.ok(Object.hasOwn(scalars, type), `unsupported input ABI: ${type}`);
  const { kind, input, decoded, result } = scalars[type];
  assert.equal(form.input.kind, kind, `input wire projection for ${JSON.stringify(form)}`);
  assert.equal(decodeInput(form.input.kind, input), decoded);
  if (presentation === "automaton") {
    assert.equal(expectedExport.result.value.tag, "record");
    assert.equal(expectedExport.result.native.metadata.declaration, "VersoLeanRun.AutomatonSession");
    const frame = { label: "Generation 129", content: "<!doctype html><p>Frame</p>", error: {kind:"none"} };
    assert.equal(formatPublishedResult(form, frame), frame);
  } else if (presentation === "display") {
    assert.equal(expectedExport.result.native.metadata.declaration, "VersoLeanRun.DisplayView");
    const field = (record, name) => record.fields.find(f => f.key === name).value;
    const session = field(expectedExport.result.value, "session");
    const initial = field(session, "initial");
    assert.deepEqual(field(initial, "demand"), { tag: "enum", cases: ["idle", "step", "refine", "done", "error"] });
    for (const callback of ["dispatch", "advance"]) {
      assert.deepEqual(field(session, callback).result, initial);
    }
    const pixels = form.presentation.frame === "canvas";
    const control = { label: "Row", min: 0, value: 5, max: 10 };
    const canvas = { width: 128, height: 128, pixels: { kind: "some", value: new Uint8Array(65536) },
      commands: [], caption: "Sample" };
    const frame = { label: "Row 5", content: pixels ? canvas : "<p>10</p>", error: { kind: "none" } };
    const result = { controls: [control], frame, demand: "idle" };
    const format = value => formatPublishedResult(form, value, validateCanvasView);
    assert.equal(format(result), result);
    assert.throws(() => format({ frame, demand: "idle" }), /controls/);
    assert.throws(() => format({ ...result, controls: undefined }), /structured value/);
    for (const controls of [null, [], control]) {
      assert.throws(() => format({ ...result, controls }), /controls/);
    }
    assert.equal(sameForm(form, { ...form, presentation: { kind: "display", frame: pixels ? "html" : "canvas" } }), false);
    if (pixels) assert.throws(() => formatPublishedResult(form, result), /view module/);
    assert.throws(() => format({ ...result, frame: { ...frame, content: pixels ? "" : canvas } }));
    assert.throws(() => format({ ...result, demand: "error" }), /demand/);
    assert.throws(() => format({ ...result, demand: "invalid" }), /demand/);
    for (const bad of [{ min: 10 }, { max: 4 }, { value: -1 }, { label: "" }, { label: " \t\n\u00a0\u3000" }, { value: 1.1 }]) {
      assert.throws(() => format({ ...result, controls: [control, { ...control, ...bad }] }), /range/);
    }
  } else if (presentation === "sequence") {
    assert.equal(expectedExport.result.value.tag, "record");
    assert.equal(expectedExport.result.native.metadata.declaration, "VersoLeanRun.Sequence");
    const payload = {initial: { label: input, content: "<!doctype html><p>Frame</p>", error:{kind:"none"}}, steps: []};
    assert.equal(formatPublishedResult(form, payload), payload);
  } else if (presentation === "html") {
    assert.equal(expectedExport.result.native.metadata.declaration, "VersoLeanRun.Preview.RenderedHtml");
    const html = {srcdoc: `<!doctype html>${input}`};
    assert.equal(formatPublishedResult(form, html), html);
  } else if (presentation === "canvas") {
    assert.equal(expectedExport.result.value.tag, "record");
    assert.equal(expectedExport.result.native.metadata.declaration, "VersoLeanRun.CanvasView");
    const view = {
      width: 2, height: 2,
      pixels: { kind: "some", value: new Uint8Array(16) },
      commands: [{ kind: "clear", value: { r: 255, g: 255, b: 255, a: 255 } }],
      caption: input,
    };
    assert.equal(validateCanvasView(view), view);
    assert.throws(() => formatPublishedResult(form, view), /view module/);
  } else if (presentation === "scene3d") {
    assert.equal(expectedExport.result.value.tag, "record");
    assert.equal(expectedExport.result.native.metadata.declaration, "VersoLeanRun.Scene3DView");
    const view = {
      width: 64, height: 64,
      background: { r: 18, g: 24, b: 34, a: 255 },
      camera: { position: { x: 0, y: 1, z: 3 }, target: { x: 0, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 }, fovDeg: 45, near: 0.1, far: 100 },
      meshes: [], lines: [], points: [], showAxes: true, caption: input,
    };
    assert.equal(validateScene3DView(view), view);
    assert.throws(() => formatPublishedResult(form, view), /view module/);
  } else {
    assert.equal(presentation, "text");
    assert.deepEqual(expectedExport.result, descriptor);
    const output = scalars[type];
    assert.ok(output, `unsupported result ABI for ${JSON.stringify(form)}`);
    assert.equal(formatPublishedResult(form, output.result), output.input);
    if (form.input.kind !== "string") assert.equal(formatPublishedResult(form, result), input);
  }
  covered.add(type);
}
assert.deepEqual(covered, new Set(Object.keys(scalars)));
for (const unsupported of [
  { input: { kind: "nat" }, presentation: { kind: "display" } },
  { input: { kind: "nat" }, presentation: { kind: "display", frame: "scene3d" } },
  undefined, null, {}, "string", "natHtml", "multilineString", "natSvg", "multilineBool", "String",
  { input: "nat", presenter: "Fixture.Packet" },
  { input: { kind: "nat", multiline: true }, presentation: { kind: "text" } },
  { input: { kind: "string" }, presentation: { kind: "text" } },
  { input: { kind: "nat" }, presentation: { kind: "custom", resultType: "" } },
]) {
  assert.throws(() => parseForm(unsupported), /Unsupported Lean Run form/);
}
console.log(`Native-to-browser wire projection passed for ${forms.length} forms`);
