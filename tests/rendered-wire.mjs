import assert from "node:assert/strict";
import { scalarKind, presentationKind, presenterKey, sameForm, formatPublishedResult,
  validateValueBudget, MAX_FRAMES, MAX_OUTPUT, PREVIEW_SHELL_BUDGET, MAX_VALUE_DEPTH, MAX_VALUE_NODES } from "../web/contract.js";

const stringInput = { kind: "string", multiline: false };
const htmlForm = { input: stringInput, presentation: { kind: "html" } };
const sequenceForm = { input: stringInput, presentation: { kind: "sequence" } };
const automatonForm = { input: stringInput, presentation: { kind: "automaton" } };
const uint64SequenceForm = { input: { kind: "uint64" }, presentation: { kind: "sequence" } };
const natHtmlForm = { input: { kind: "nat" }, presentation: { kind: "html" } };
const boolHtmlForm = { input: { kind: "bool" }, presentation: { kind: "html" } };
const customForm = { input: { kind: "nat" }, presentation: { kind: "custom", resultType: "Fixture.Packet" } };

const html = {srcdoc:"<!doctype html>世界 🌍"};
const frame = {label:"Start", content:"<!doctype html>世界 🌍", error:{kind:"none"}};
const sequence = {initial:frame, steps:[]};
for (const [form, value] of [[htmlForm, html], [sequenceForm, sequence], [automatonForm, frame]]) {
  assert.equal(formatPublishedResult(form, value), value);
  assert.deepEqual(structuredClone(value), value);
  assert.throws(() => formatPublishedResult(form, null), /invalid rendered result/);
  assert.throws(() => formatPublishedResult(form, "markup"), /invalid rendered result/);
}
assert.equal(formatPublishedResult(uint64SequenceForm, sequence), sequence);
assert.equal(scalarKind(natHtmlForm), "nat");
assert.equal(scalarKind(boolHtmlForm), "bool");
assert.equal(presentationKind(boolHtmlForm), "html");
assert.equal(presenterKey(boolHtmlForm), null);
assert.equal(presenterKey(customForm), "Fixture.Packet");
assert.throws(() => formatPublishedResult(customForm, {}), /normalized by their presenter/);
assert.equal(sameForm(htmlForm, { presentation: { kind: "html" }, input: { multiline: false, kind: "string" } }), true);
assert.equal(sameForm(htmlForm, { input: { kind: "string", multiline: true }, presentation: { kind: "html" } }), false);
for (const form of [
  "string", "html", "natHtml", "multilineString", "toString", "__proto__", "natSvg", "multilineBool",
  null, {}, [],
  { input: { kind: "nat", multiline: true }, presentation: { kind: "text" } },
  { input: { kind: "string" }, presentation: { kind: "text" } },
  { input: { kind: "nat" }, presentation: { kind: "html", resultType: "Fixture.Packet" } },
  { input: { kind: "nat" }, presentation: { kind: "custom", resultType: "" } },
  { input: "nat", presenter: "Fixture.Packet" },
]) {
  assert.throws(() => scalarKind(form), /Unsupported Lean Run form/);
  assert.throws(() => presentationKind(form), /Unsupported Lean Run form/);
}
assert.throws(() => formatPublishedResult(sequenceForm, {initial:frame, steps:Array(MAX_FRAMES).fill(frame)}), /invalid sequence/);
const automatonBudget = MAX_OUTPUT + PREVIEW_SHELL_BUDGET;
const limit = {label:"", content:"x".repeat(automatonBudget - 4), error:{kind:"none"}};
assert.equal(formatPublishedResult(automatonForm, limit), limit);
assert.throws(() => formatPublishedResult(automatonForm, {...limit, error:{kind:"some", value:"x"}}), /exceeds/);
assert.throws(() => formatPublishedResult(automatonForm, {...limit, label:"x"}), /exceeds/);
// A 128-frame sequence retains the full MAX_OUTPUT content budget on top of its per-frame CSP shell.
const denseFrame = {label:"", content:"x".repeat(PREVIEW_SHELL_BUDGET + 300), error:{kind:"none"}};
const denseSequence = {initial:denseFrame, steps:Array(MAX_FRAMES - 1).fill(denseFrame)};
assert.equal(formatPublishedResult(sequenceForm, denseSequence), denseSequence);
const overBudgetFrame = {label:"", content:"x".repeat(PREVIEW_SHELL_BUDGET + 600), error:{kind:"none"}};
assert.throws(() => formatPublishedResult(sequenceForm, {initial:overBudgetFrame, steps:Array(MAX_FRAMES - 1).fill(overBudgetFrame)}), /exceeds/);
// Shape validation rejects malformed built-in view payloads at the worker boundary.
assert.throws(() => formatPublishedResult(htmlForm, {}), /invalid HTML preview/);
assert.throws(() => formatPublishedResult(htmlForm, {srcdoc: 42}), /invalid HTML preview/);
assert.throws(() => formatPublishedResult(automatonForm, {label: "x", content: 123, error: {kind:"none"}}), /invalid rendered frame/);
assert.throws(() => formatPublishedResult(automatonForm, {label: "x", content: "", error: {kind:"some", value: 1}}), /invalid frame error/);
assert.throws(() => formatPublishedResult(sequenceForm, {initial: null, steps: []}), /invalid rendered frame/);
assert.throws(() => formatPublishedResult(sequenceForm, {initial: frame, steps: [{label: "bad"}]}), /invalid rendered frame/);
// Bounds apply to the complete value, independently of constructor encodings.
assert.throws(() => validateValueBudget({values:Array(MAX_VALUE_NODES).fill(null)}), /structured-value limit/);
const fullBudget = Array(MAX_VALUE_NODES - 1).fill(null);
validateValueBudget(fullBudget);
// A deep branch must not keep expanding while broad sibling lists wait.
// The inner getter would run if the walker ignored those queued siblings.
let reachedInner = false;
let broadAndDeep = {get value() { reachedInner = true; return null; }};
for (let i = 0; i < 10; ++i) broadAndDeep = [...Array(3000).fill(null), broadAndDeep];
assert.throws(() => validateValueBudget(broadAndDeep), /structured-value limit/);
assert.equal(reachedInner, false);
// Reject an oversized array before reading its elements.
const oversized = Array(MAX_VALUE_NODES).fill(null);
Object.defineProperty(oversized, 0, {enumerable: true, get() { throw new Error("Array elements were read before checking its size"); }});
assert.throws(() => validateValueBudget(oversized), /structured-value limit/);
let deep = {};
for (let i=0; i<MAX_VALUE_DEPTH+1; ++i) deep={child:deep};
assert.throws(() => validateValueBudget(deep), /structured-value limit/);
const cyclic = {}; cyclic.child=cyclic;
assert.throws(() => validateValueBudget(cyclic), /structured-value limit/);
assert.throws(() => formatPublishedResult(automatonForm, {...frame, content:undefined}), /invalid structured value/);
console.log("Typed values survive clone unchanged; scalar policies, shapes, and transfer budgets passed");
