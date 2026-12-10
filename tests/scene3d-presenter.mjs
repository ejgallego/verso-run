import assert from "node:assert/strict";
import { validateScene3DView, formatPublishedResult } from "../web/contract.js";
import {
  Scene3DHost,
  perspectiveMat4,
  lookAtMat4,
  multiplyMat4,
  computeVertexNormals,
  initialOrbit,
  orbitEye,
} from "../web/scene3d.js";
import { workerHandler } from "../web/worker-core.js";

const packF32 = vals => new Uint8Array(new Float32Array(vals).buffer);
const packU32 = vals => new Uint8Array(new Uint32Array(vals).buffer);

const validScene = () => ({
  width: 320,
  height: 200,
  background: { r: 18, g: 24, b: 34, a: 255 },
  camera: {
    position: { x: 0, y: 2, z: 4 },
    target: { x: 0, y: 0, z: 0 },
    up: { x: 0, y: 1, z: 0 },
    fovDeg: 45,
    near: 0.1,
    far: 100,
  },
  meshes: [{
    positions: packF32([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    normals: new Uint8Array(0),
    colors: new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255]),
    indices: packU32([0, 1, 2]),
    color: { r: 70, g: 130, b: 180, a: 255 },
    wireframe: false,
  }],
  lines: [{
    positions: packF32([0, 0, 0, 1, 1, 1]),
    colors: new Uint8Array(0),
    color: { r: 255, g: 255, b: 255, a: 255 },
    closed: false,
  }],
  points: [{
    positions: packF32([0, 0, 0, 0, 1, 0]),
    colors: new Uint8Array(0),
    color: { r: 230, g: 120, b: 40, a: 255 },
    pointSize: 5,
  }],
  showAxes: true,
  caption: "Test 3D scene",
});

// 1. Contract validation checks.
assert.equal(validateScene3DView(validScene()).width, 320);
const form = { input: { kind: "nat" }, presentation: { kind: "scene3d" } };
assert.equal(formatPublishedResult(form, validScene()).caption, "Test 3D scene");
assert.throws(() => validateScene3DView({ ...validScene(), width: 0 }), /positive/);
assert.throws(() => validateScene3DView({ ...validScene(), width: 4096 }), /exceed/);
assert.throws(() => validateScene3DView({ ...validScene(), camera: { ...validScene().camera, fovDeg: 180 } }), /fovDeg/);
assert.throws(() => validateScene3DView({ ...validScene(), camera: { ...validScene().camera, near: 10, far: 5 } }), /near < far/);
assert.throws(() => {
  const s = validScene();
  s.meshes[0].positions = new Uint8Array(10);
  validateScene3DView(s);
}, /aligned to 12/);
assert.throws(() => {
  const s = validScene();
  s.meshes[0].indices = packU32([0, 1, 99]);
  validateScene3DView(s);
}, /out of range/);
assert.throws(() => {
  const s = validScene();
  s.meshes[0].indices = new Uint8Array(0);
  s.meshes[0].positions = packF32([0, 0, 0, 1, 0, 0]);
  s.meshes[0].colors = new Uint8Array(0);
  validateScene3DView(s);
}, /multiple of 3/);
assert.throws(() => {
  const s = validScene();
  s.points[0].pointSize = 100;
  validateScene3DView(s);
}, /pointSize/);

// 2. Pure 3D math and auto-normal computation.
const pMat = perspectiveMat4(45, 1.5, 0.1, 100);
const vMat = lookAtMat4([0, 0, 4], [0, 0, 0], [0, 1, 0]);
const mvp = multiplyMat4(pMat, vMat);
assert.equal(mvp.length, 16);
assert.ok(mvp.every(Number.isFinite));

const orbit = initialOrbit(validScene().camera);
const eye = orbitEye(orbit);
assert.ok(Math.abs(eye[0] - 0) < 1e-6);
assert.ok(Math.abs(eye[1] - 2) < 1e-6);
assert.ok(Math.abs(eye[2] - 4) < 1e-6);

const normalsBytes = computeVertexNormals(packF32([0, 0, 0, 1, 0, 0, 0, 1, 0]), packU32([0, 1, 2]));
const normals = new Float32Array(normalsBytes.buffer);
assert.equal(normals.length, 9);
for (let i = 0; i < 3; ++i) {
  assert.ok(Math.abs(normals[i * 3 + 2] - 1) < 1e-6, `expected +Z normal, got ${normals[i * 3 + 2]}`);
}

// 3. Scene3DHost WebGL2 rendering, interactive orbit/reset, and RAII cleanup.
function makeMockGl() {
  let nextId = 0;
  const stats = {
    buffersCreated: 0, buffersDeleted: 0,
    vaosCreated: 0, vaosDeleted: 0,
    programsCreated: 0, programsDeleted: 0,
    draws: 0, lostContext: 0,
  };
  const gl = {
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
    ARRAY_BUFFER: 5, ELEMENT_ARRAY_BUFFER: 6, STATIC_DRAW: 7,
    FLOAT: 8, UNSIGNED_BYTE: 9, UNSIGNED_INT: 10,
    COLOR_BUFFER_BIT: 11, DEPTH_BUFFER_BIT: 12, DEPTH_TEST: 13, BLEND: 14,
    SRC_ALPHA: 15, ONE_MINUS_SRC_ALPHA: 16,
    TRIANGLES: 17, LINES: 18, LINE_STRIP: 19, LINE_LOOP: 20, POINTS: 21,
    createShader: () => ({ id: ++nextId }),
    shaderSource() {},
    compileShader() {},
    getShaderParameter: () => true,
    deleteShader() {},
    createProgram: () => { ++stats.programsCreated; return { id: ++nextId }; },
    attachShader() {},
    linkProgram() {},
    getProgramParameter: () => true,
    deleteProgram() { ++stats.programsDeleted; },
    getUniformLocation: (_, name) => name,
    createVertexArray: () => { ++stats.vaosCreated; return { id: ++nextId }; },
    bindVertexArray() {},
    deleteVertexArray() { ++stats.vaosDeleted; },
    createBuffer: () => { ++stats.buffersCreated; return { id: ++nextId }; },
    bindBuffer() {},
    bufferData() {},
    deleteBuffer() { ++stats.buffersDeleted; },
    enableVertexAttribArray() {},
    disableVertexAttribArray() {},
    vertexAttribPointer() {},
    vertexAttrib4fv() {},
    viewport() {},
    clearColor() {},
    clear() {},
    enable() {},
    blendFunc() {},
    useProgram() {},
    uniformMatrix4fv() {},
    uniform3fv() {},
    uniform1f() {},
    drawElements() { ++stats.draws; },
    drawArrays() { ++stats.draws; },
    getExtension(name) {
      if (name === "WEBGL_lose_context") return { loseContext() { ++stats.lostContext; } };
      return null;
    },
  };
  return { gl, stats };
}

{
  const { gl, stats } = makeMockGl();
  const makeNode = tag => Object.assign(new EventTarget(), {
    tag, className: "", textContent: "", width: 0, height: 0, tabIndex: -1,
    style: {}, dataset: {}, attrs: new Map(), children: [],
    setAttribute(k, v) { this.attrs.set(k, v); },
    appendChild(child) { this.children.push(child); return child; },
    getContext(kind) { return kind === "webgl2" ? gl : null; },
  });
  const container = {
    ownerDocument: { createElement: makeNode },
    hidden: true,
    children: [],
    appendChild(child) { this.children.push(child); return child; },
    replaceChildren() { this.children.length = 0; },
  };
  const errors = [];
  const host = new Scene3DHost(container, err => errors.push(err.message));
  assert.equal(await host.show(validScene()), true);
  assert.equal(host.hasValue, true);
  assert.equal(host.shown, true);
  assert.equal(errors.length, 0);
  const drawsAfterMount = stats.draws;
  assert.ok(drawsAfterMount >= 4, `expected mesh+line+axes+points draws, got ${drawsAfterMount}`);

  // Pointer drag and keyboard orbit trigger re-renders; clear() aborts listeners & deletes GPU resources.
  const canvas = container.children[0].children[0];
  canvas.dispatchEvent(Object.assign(new Event("pointerdown"), { button: 0, pointerId: 1, clientX: 50, clientY: 50 }));
  canvas.dispatchEvent(Object.assign(new Event("pointermove"), { pointerId: 1, clientX: 80, clientY: 60 }));
  canvas.dispatchEvent(Object.assign(new Event("pointerup"), { pointerId: 1 }));
  assert.ok(stats.draws > drawsAfterMount);
  const drawsBeforeClear = stats.draws;
  host.dispose();
  assert.equal(host.hasValue, false);
  assert.equal(container.hidden, true);
  assert.equal(canvas.width, 0);
  assert.equal(stats.buffersDeleted, stats.buffersCreated);
  assert.equal(stats.vaosDeleted, stats.vaosCreated);
  assert.equal(stats.programsDeleted, stats.programsCreated);
  assert.equal(stats.lostContext, 1);
  // Retired listeners do nothing after dispose.
  canvas.dispatchEvent(Object.assign(new Event("keydown"), { key: "ArrowLeft" }));
  assert.equal(stats.draws, drawsBeforeClear);
}

// 4. Worker zero-copy ArrayBuffer transfer (including shared subview safety).
{
  const posted = [];
  globalThis.postMessage = (msg, transfer) => posted.push({ msg, transfer });
  const sharedBuf = new ArrayBuffer(24);
  const scene = validScene();
  scene.lines[0].positions = new Uint8Array(sharedBuf, 0, 24);
  scene.points[0].positions = new Uint8Array(sharedBuf, 0, 24);
  const handler = workerHandler(async () => ({
    call: () => scene,
    dispose() {},
  }));
  await handler({
    data: {
      operation: "invoke",
      requestId: 1,
      input: "16",
      programRequest: {},
      description: { program: "P", declaration: "D", callable: "D", form },
    },
  });
  const success = posted.find(p => p.msg.state === "success");
  assert.ok(success, "expected success message");
  assert.ok(success.transfer.length >= 5, `expected zero-copy transfers, got ${success.transfer.length}`);
  assert.equal(new Set(success.transfer).size, success.transfer.length, "transfer list must not duplicate buffers");
}

console.log("PASS scene3d validation, 3D math/normals, WebGL2 Scene3DHost RAII cleanup, and zero-copy worker transfer");
