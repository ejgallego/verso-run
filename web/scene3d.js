import { Scope, formatError } from "./lifetime.js";

export const MAX_SCENE3D_DIMENSION = 2048;
export const MAX_SCENE3D_MESHES = 64;
export const MAX_SCENE3D_LINES = 256;
export const MAX_SCENE3D_POINTS = 64;
export const MAX_SCENE3D_VERTICES = 262144;
export const MAX_SCENE3D_INDICES = 786432;
const MAX_SCENE3D_TEXT = 4096;

function requireByteChannel(value, label) {
  if (!Number.isInteger(value) || value < 0 || value > 255) {
    throw new Error(`Invalid Scene3D colour channel '${label}'`);
  }
}

function validateColor(color) {
  if (!color || typeof color !== "object") throw new Error("Invalid Scene3D colour");
  requireByteChannel(color.r, "r");
  requireByteChannel(color.g, "g");
  requireByteChannel(color.b, "b");
  requireByteChannel(color.a, "a");
}

function requireFinite(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`Scene3D ${label} must be finite`);
  }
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
  validateColor(background);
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
  if (typeof caption !== "string" || caption.length > MAX_SCENE3D_TEXT) {
    throw new Error(`Scene3D caption must be text of at most ${MAX_SCENE3D_TEXT} UTF-16 code units`);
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
    validateColor(mesh.color);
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
    validateColor(line.color);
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
    validateColor(cloud.color);
    requireFinite(cloud.pointSize, "pointCloud.pointSize");
    if (cloud.pointSize < 1 || cloud.pointSize > 64) throw new Error("Scene3D pointSize must be between 1 and 64");
  }
  return view;
}

const MESH_VERTEX_SHADER = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec4 aColor;
uniform mat4 uMvp;
out vec3 vWorldPos;
out vec3 vNormal;
out vec4 vColor;
void main() {
  vWorldPos = aPos;
  vNormal = aNormal;
  vColor = aColor;
  gl_Position = uMvp * vec4(aPos, 1.0);
}`;

const MESH_FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec3 vWorldPos;
in vec3 vNormal;
in vec4 vColor;
uniform vec3 uEyePos;
out vec4 outColor;
void main() {
  vec3 n = normalize(vNormal);
  if (!gl_FrontFacing) n = -n;
  vec3 viewDir = normalize(uEyePos - vWorldPos);
  vec3 keyDir = normalize(vec3(0.55, 0.85, 0.65));
  vec3 fillDir = normalize(vec3(-0.6, -0.3, -0.5));
  float keyDiff = max(dot(n, keyDir), 0.0);
  float fillDiff = max(dot(n, fillDir), 0.0);
  float hemi = 0.5 + 0.5 * n.y;
  vec3 halfVec = normalize(keyDir + viewDir);
  float spec = pow(max(dot(n, halfVec), 0.0), 40.0) * 0.28;
  vec3 ambient = mix(vec3(0.16, 0.19, 0.24), vec3(0.32, 0.36, 0.42), hemi);
  vec3 lit = vColor.rgb * (ambient + 0.72 * keyDiff + 0.24 * fillDiff) + vec3(spec);
  outColor = vec4(clamp(lit, 0.0, 1.0), vColor.a);
}`;

const UNLIT_VERTEX_SHADER = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec4 aColor;
uniform mat4 uMvp;
uniform float uPointSize;
out vec4 vColor;
void main() {
  vColor = aColor;
  gl_Position = uMvp * vec4(aPos, 1.0);
  if (uPointSize > 0.0) gl_PointSize = uPointSize;
}`;

const UNLIT_FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec4 vColor;
uniform float uPointSize;
out vec4 outColor;
void main() {
  if (uPointSize > 0.0) {
    vec2 d = gl_PointCoord - vec2(0.5);
    float r2 = dot(d, d);
    if (r2 > 0.25) discard;
    float edge = smoothstep(0.25, 0.16, r2);
    outColor = vec4(vColor.rgb, vColor.a * edge);
  } else {
    outColor = vColor;
  }
}`;

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) || "Shader compilation failed";
    gl.deleteShader(shader);
    throw new Error(log);
  }
  return shader;
}

function createProgram(gl, vsSource, fsSource) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource);
  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) || "Program link failed";
    gl.deleteProgram(program);
    throw new Error(log);
  }
  return program;
}

export function perspectiveMat4(fovDeg, aspect, near, far) {
  const f = 1.0 / Math.tan((fovDeg * Math.PI) / 360.0);
  const nf = 1.0 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

export function lookAtMat4(eye, target, up) {
  let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
  const zLen = Math.hypot(zx, zy, zz) || 1;
  zx /= zLen; zy /= zLen; zz /= zLen;
  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  let xLen = Math.hypot(xx, xy, xz);
  if (xLen < 1e-6) {
    xx = 1; xy = 0; xz = 0; xLen = 1;
  } else {
    xx /= xLen; xy /= xLen; xz /= xLen;
  }
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;
  return new Float32Array([
    xx, yx, zx, 0,
    xy, yy, zy, 0,
    xz, yz, zz, 0,
    -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
    -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
    -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
    1,
  ]);
}

export function multiplyMat4(a, b) {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; ++col) {
    const b0 = b[col * 4], b1 = b[col * 4 + 1], b2 = b[col * 4 + 2], b3 = b[col * 4 + 3];
    out[col * 4]     = a[0] * b0 + a[4] * b1 + a[8]  * b2 + a[12] * b3;
    out[col * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9]  * b2 + a[13] * b3;
    out[col * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[col * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

function bytesToFloat32(bytes) {
  if (bytes.byteOffset % 4 === 0) {
    return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
  }
  const copy = bytes.slice();
  return new Float32Array(copy.buffer, 0, copy.byteLength / 4);
}

function bytesToUint32(bytes) {
  if (bytes.byteOffset % 4 === 0) {
    return new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
  }
  const copy = bytes.slice();
  return new Uint32Array(copy.buffer, 0, copy.byteLength / 4);
}

export function computeVertexNormals(posBytes, idxBytes) {
  const pos = bytesToFloat32(posBytes);
  const vertCount = pos.length / 3;
  const normals = new Float32Array(pos.length);
  const addTri = (i0, i1, i2) => {
    const ax = pos[i0 * 3], ay = pos[i0 * 3 + 1], az = pos[i0 * 3 + 2];
    const ux = pos[i1 * 3] - ax, uy = pos[i1 * 3 + 1] - ay, uz = pos[i1 * 3 + 2] - az;
    const vx = pos[i2 * 3] - ax, vy = pos[i2 * 3 + 1] - ay, vz = pos[i2 * 3 + 2] - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (const idx of [i0, i1, i2]) {
      normals[idx * 3] += nx;
      normals[idx * 3 + 1] += ny;
      normals[idx * 3 + 2] += nz;
    }
  };
  if (idxBytes.byteLength > 0) {
    const idx = bytesToUint32(idxBytes);
    for (let i = 0; i + 2 < idx.length; i += 3) addTri(idx[i], idx[i + 1], idx[i + 2]);
  } else {
    for (let i = 0; i + 2 < vertCount; i += 3) addTri(i, i + 1, i + 2);
  }
  for (let i = 0; i < vertCount; ++i) {
    const nx = normals[i * 3], ny = normals[i * 3 + 1], nz = normals[i * 3 + 2];
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-12) {
      normals[i * 3] = nx / len;
      normals[i * 3 + 1] = ny / len;
      normals[i * 3 + 2] = nz / len;
    } else {
      normals[i * 3 + 1] = 1;
    }
  }
  return new Uint8Array(normals.buffer);
}

function buildWireframeIndices(vertCount, idxBytes) {
  if (idxBytes.byteLength > 0) {
    const src = bytesToUint32(idxBytes);
    const out = new Uint32Array((src.length / 3) * 6);
    let k = 0;
    for (let i = 0; i + 2 < src.length; i += 3) {
      const a = src[i], b = src[i + 1], c = src[i + 2];
      out[k++] = a; out[k++] = b;
      out[k++] = b; out[k++] = c;
      out[k++] = c; out[k++] = a;
    }
    return out;
  }
  const out = new Uint32Array((vertCount / 3) * 6);
  let k = 0;
  for (let i = 0; i + 2 < vertCount; i += 3) {
    out[k++] = i; out[k++] = i + 1;
    out[k++] = i + 1; out[k++] = i + 2;
    out[k++] = i + 2; out[k++] = i;
  }
  return out;
}

export function initialOrbit(camera) {
  const dx = camera.position.x - camera.target.x;
  const dy = camera.position.y - camera.target.y;
  const dz = camera.position.z - camera.target.z;
  const radius = Math.max(Math.hypot(dx, dy, dz), 1e-3);
  const pitch = Math.asin(Math.max(-1, Math.min(1, dy / radius)));
  const yaw = Math.atan2(dx, dz);
  return {
    yaw,
    pitch: Math.max(-1.55, Math.min(1.55, pitch)),
    radius,
    target: [camera.target.x, camera.target.y, camera.target.z],
    up: [camera.up.x, camera.up.y, camera.up.z],
    fovDeg: camera.fovDeg,
    near: camera.near,
    far: camera.far,
  };
}

export function orbitEye(orbit) {
  const cp = Math.cos(orbit.pitch);
  return [
    orbit.target[0] + orbit.radius * cp * Math.sin(orbit.yaw),
    orbit.target[1] + orbit.radius * Math.sin(orbit.pitch),
    orbit.target[2] + orbit.radius * cp * Math.cos(orbit.yaw),
  ];
}

function uploadBuffer(gl, target, bytes, resources) {
  const buf = gl.createBuffer();
  gl.bindBuffer(target, buf);
  gl.bufferData(target, bytes, gl.STATIC_DRAW);
  resources.buffers.push(buf);
  return buf;
}

export function mountScene3D(canvas, raw, scope) {
  const data = validateScene3DView(raw);
  canvas.width = data.width;
  canvas.height = data.height;
  canvas.style.aspectRatio = `${data.width} / ${data.height}`;
  const gl = canvas.getContext("webgl2", { antialias: true, alpha: false, preserveDrawingBuffer: true });
  if (!gl) throw new Error("WebGL2 rendering context is unavailable");

  const resources = { gl, programs: [], buffers: [], vaos: [] };
  const cleanupGpu = () => {
    for (const vao of resources.vaos) gl.deleteVertexArray(vao);
    for (const buf of resources.buffers) gl.deleteBuffer(buf);
    for (const prog of resources.programs) gl.deleteProgram(prog);
    resources.vaos.length = 0;
    resources.buffers.length = 0;
    resources.programs.length = 0;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  };
  scope.add(cleanupGpu);

  const meshProgram = createProgram(gl, MESH_VERTEX_SHADER, MESH_FRAGMENT_SHADER);
  const unlitProgram = createProgram(gl, UNLIT_VERTEX_SHADER, UNLIT_FRAGMENT_SHADER);
  resources.programs.push(meshProgram, unlitProgram);
  const meshUniforms = {
    mvp: gl.getUniformLocation(meshProgram, "uMvp"),
    eye: gl.getUniformLocation(meshProgram, "uEyePos"),
  };
  const unlitUniforms = {
    mvp: gl.getUniformLocation(unlitProgram, "uMvp"),
    pointSize: gl.getUniformLocation(unlitProgram, "uPointSize"),
  };

  const meshDrawables = [];
  const wireframeDrawables = [];
  for (const mesh of data.meshes) {
    const vertCount = mesh.positions.byteLength / 12;
    if (vertCount === 0) continue;
    const tint = [mesh.color.r / 255, mesh.color.g / 255, mesh.color.b / 255, mesh.color.a / 255];
    if (mesh.wireframe) {
      const vao = gl.createVertexArray();
      resources.vaos.push(vao);
      gl.bindVertexArray(vao);
      uploadBuffer(gl, gl.ARRAY_BUFFER, mesh.positions, resources);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      if (mesh.colors.byteLength > 0) {
        uploadBuffer(gl, gl.ARRAY_BUFFER, mesh.colors, resources);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, 0, 0);
      } else {
        gl.disableVertexAttribArray(1);
      }
      const edges = buildWireframeIndices(vertCount, mesh.indices);
      uploadBuffer(gl, gl.ELEMENT_ARRAY_BUFFER, edges, resources);
      gl.bindVertexArray(null);
      wireframeDrawables.push({ vao, count: edges.length, hasColors: mesh.colors.byteLength > 0, tint });
      continue;
    }
    const vao = gl.createVertexArray();
    resources.vaos.push(vao);
    gl.bindVertexArray(vao);
    uploadBuffer(gl, gl.ARRAY_BUFFER, mesh.positions, resources);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    const normBytes = mesh.normals.byteLength > 0
      ? mesh.normals
      : computeVertexNormals(mesh.positions, mesh.indices);
    uploadBuffer(gl, gl.ARRAY_BUFFER, normBytes, resources);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
    if (mesh.colors.byteLength > 0) {
      uploadBuffer(gl, gl.ARRAY_BUFFER, mesh.colors, resources);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, 0, 0);
    } else {
      gl.disableVertexAttribArray(2);
    }
    let indexed = false, count = vertCount;
    if (mesh.indices.byteLength > 0) {
      uploadBuffer(gl, gl.ELEMENT_ARRAY_BUFFER, mesh.indices, resources);
      indexed = true;
      count = mesh.indices.byteLength / 4;
    }
    gl.bindVertexArray(null);
    meshDrawables.push({ vao, indexed, count, hasColors: mesh.colors.byteLength > 0, tint });
  }

  const lineDrawables = [];
  for (const line of data.lines) {
    const vertCount = line.positions.byteLength / 12;
    if (vertCount < 2) continue;
    const vao = gl.createVertexArray();
    resources.vaos.push(vao);
    gl.bindVertexArray(vao);
    uploadBuffer(gl, gl.ARRAY_BUFFER, line.positions, resources);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    if (line.colors.byteLength > 0) {
      uploadBuffer(gl, gl.ARRAY_BUFFER, line.colors, resources);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, 0, 0);
    } else {
      gl.disableVertexAttribArray(1);
    }
    gl.bindVertexArray(null);
    lineDrawables.push({
      vao,
      mode: line.closed ? gl.LINE_LOOP : gl.LINE_STRIP,
      count: vertCount,
      hasColors: line.colors.byteLength > 0,
      tint: [line.color.r / 255, line.color.g / 255, line.color.b / 255, line.color.a / 255],
    });
  }

  let axesDrawable = null;
  if (data.showAxes) {
    const axesPos = new Float32Array([
      0, 0, 0, 1.5, 0, 0,
      0, 0, 0, 0, 1.5, 0,
      0, 0, 0, 0, 0, 1.5,
    ]);
    const axesCol = new Uint8Array([
      235, 87, 87, 255,  235, 87, 87, 255,
      82, 204, 122, 255, 82, 204, 122, 255,
      86, 156, 245, 255, 86, 156, 245, 255,
    ]);
    const vao = gl.createVertexArray();
    resources.vaos.push(vao);
    gl.bindVertexArray(vao);
    uploadBuffer(gl, gl.ARRAY_BUFFER, axesPos, resources);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    uploadBuffer(gl, gl.ARRAY_BUFFER, axesCol, resources);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, 0, 0);
    gl.bindVertexArray(null);
    axesDrawable = { vao, count: 6 };
  }

  const pointDrawables = [];
  for (const cloud of data.points) {
    const vertCount = cloud.positions.byteLength / 12;
    if (vertCount === 0) continue;
    const vao = gl.createVertexArray();
    resources.vaos.push(vao);
    gl.bindVertexArray(vao);
    uploadBuffer(gl, gl.ARRAY_BUFFER, cloud.positions, resources);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    if (cloud.colors.byteLength > 0) {
      uploadBuffer(gl, gl.ARRAY_BUFFER, cloud.colors, resources);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, 0, 0);
    } else {
      gl.disableVertexAttribArray(1);
    }
    gl.bindVertexArray(null);
    pointDrawables.push({
      vao,
      count: vertCount,
      pointSize: cloud.pointSize,
      hasColors: cloud.colors.byteLength > 0,
      tint: [cloud.color.r / 255, cloud.color.g / 255, cloud.color.b / 255, cloud.color.a / 255],
    });
  }

  const home = initialOrbit(data.camera);
  const orbit = { ...home };
  const minRadius = Math.max(data.camera.near * 2.0, home.radius * 0.12);
  const maxRadius = Math.min(data.camera.far * 0.75, Math.max(home.radius * 6.0, 20.0));
  const bg = [
    data.background.r / 255,
    data.background.g / 255,
    data.background.b / 255,
    data.background.a / 255,
  ];
  const proj = perspectiveMat4(orbit.fovDeg, data.width / data.height, orbit.near, orbit.far);

  const render = () => {
    if (scope.closed) return;
    gl.viewport(0, 0, data.width, data.height);
    gl.clearColor(bg[0], bg[1], bg[2], bg[3]);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    const eye = orbitEye(orbit);
    const view = lookAtMat4(eye, orbit.target, orbit.up);
    const mvp = multiplyMat4(proj, view);

    if (meshDrawables.length > 0) {
      gl.useProgram(meshProgram);
      gl.uniformMatrix4fv(meshUniforms.mvp, false, mvp);
      gl.uniform3fv(meshUniforms.eye, eye);
      for (const item of meshDrawables) {
        gl.bindVertexArray(item.vao);
        if (!item.hasColors) gl.vertexAttrib4fv(2, item.tint);
        if (item.indexed) gl.drawElements(gl.TRIANGLES, item.count, gl.UNSIGNED_INT, 0);
        else gl.drawArrays(gl.TRIANGLES, 0, item.count);
      }
    }

    if (wireframeDrawables.length > 0 || lineDrawables.length > 0 || axesDrawable || pointDrawables.length > 0) {
      gl.useProgram(unlitProgram);
      gl.uniformMatrix4fv(unlitUniforms.mvp, false, mvp);
      gl.uniform1f(unlitUniforms.pointSize, 0.0);
      for (const item of wireframeDrawables) {
        gl.bindVertexArray(item.vao);
        if (!item.hasColors) gl.vertexAttrib4fv(1, item.tint);
        gl.drawElements(gl.LINES, item.count, gl.UNSIGNED_INT, 0);
      }
      for (const item of lineDrawables) {
        gl.bindVertexArray(item.vao);
        if (!item.hasColors) gl.vertexAttrib4fv(1, item.tint);
        gl.drawArrays(item.mode, 0, item.count);
      }
      if (axesDrawable) {
        gl.bindVertexArray(axesDrawable.vao);
        gl.drawArrays(gl.LINES, 0, axesDrawable.count);
      }
      for (const item of pointDrawables) {
        gl.uniform1f(unlitUniforms.pointSize, item.pointSize);
        gl.bindVertexArray(item.vao);
        if (!item.hasColors) gl.vertexAttrib4fv(1, item.tint);
        gl.drawArrays(gl.POINTS, 0, item.count);
      }
    }
    gl.bindVertexArray(null);
  };

  let dragging = null;
  const opts = { signal: scope.signal };
  canvas.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    dragging = { id: event.pointerId, x: event.clientX, y: event.clientY };
    canvas.setPointerCapture?.(event.pointerId);
    canvas.dataset.dragging = "true";
  }, opts);
  canvas.addEventListener("pointermove", event => {
    if (!dragging || event.pointerId !== dragging.id) return;
    const dx = event.clientX - dragging.x;
    const dy = event.clientY - dragging.y;
    dragging.x = event.clientX;
    dragging.y = event.clientY;
    orbit.yaw -= dx * 0.008;
    orbit.pitch = Math.max(-1.55, Math.min(1.55, orbit.pitch + dy * 0.008));
    render();
  }, opts);
  const endDrag = event => {
    if (!dragging || event.pointerId !== dragging.id) return;
    dragging = null;
    delete canvas.dataset.dragging;
  };
  canvas.addEventListener("pointerup", endDrag, opts);
  canvas.addEventListener("pointercancel", endDrag, opts);
  canvas.addEventListener("wheel", event => {
    event.preventDefault();
    const factor = Math.exp(event.deltaY * 0.0015);
    orbit.radius = Math.max(minRadius, Math.min(maxRadius, orbit.radius * factor));
    render();
  }, { signal: scope.signal, passive: false });
  canvas.addEventListener("dblclick", () => {
    orbit.yaw = home.yaw;
    orbit.pitch = home.pitch;
    orbit.radius = home.radius;
    render();
  }, opts);
  canvas.addEventListener("keydown", event => {
    let handled = true;
    if (event.key === "ArrowLeft") orbit.yaw += 0.12;
    else if (event.key === "ArrowRight") orbit.yaw -= 0.12;
    else if (event.key === "ArrowUp") orbit.pitch = Math.min(1.55, orbit.pitch + 0.1);
    else if (event.key === "ArrowDown") orbit.pitch = Math.max(-1.55, orbit.pitch - 0.1);
    else if (event.key === "+" || event.key === "=") orbit.radius = Math.max(minRadius, orbit.radius * 0.9);
    else if (event.key === "-" || event.key === "_") orbit.radius = Math.min(maxRadius, orbit.radius * 1.1);
    else if (event.key === "0" || event.key === "r" || event.key === "R") {
      orbit.yaw = home.yaw; orbit.pitch = home.pitch; orbit.radius = home.radius;
    } else {
      handled = false;
    }
    if (handled) {
      event.preventDefault();
      render();
    }
  }, opts);

  render();
  return { data, orbit, render };
}

export class Scene3DHost {
  constructor(element, onError) {
    this.element = element;
    this.onError = onError;
    this.canvas = null;
    this.scope = null;
    this.active = false;
  }
  get hasValue() { return this.active; }
  get shown() { return this.active && !this.element.hidden; }
  dispose() { this.clear(); }
  clear() {
    this.active = false;
    this.scope?.close();
    this.scope = null;
    if (this.canvas) {
      this.canvas.width = 0;
      this.canvas.height = 0;
      this.canvas = null;
    }
    this.element.replaceChildren();
    this.element.hidden = true;
  }
  async show(data) {
    this.clear();
    const scope = this.scope = new Scope();
    try {
      const doc = this.element.ownerDocument;
      const figure = doc.createElement("figure");
      figure.className = "lean-run-scene3d-figure";
      const canvas = doc.createElement("canvas");
      canvas.className = "lean-run-scene3d-surface";
      canvas.setAttribute("role", "img");
      canvas.tabIndex = 0;
      const mounted = mountScene3D(canvas, data, scope);
      canvas.setAttribute("aria-label", mounted.data.caption || "Interactive 3D scene");
      figure.appendChild(canvas);
      const hint = doc.createElement("p");
      hint.className = "lean-run-scene3d-hint";
      hint.textContent = "Drag to orbit · Scroll to zoom · Double-click to reset";
      figure.appendChild(hint);
      if (mounted.data.caption) {
        const caption = doc.createElement("figcaption");
        caption.className = "lean-run-scene3d-caption";
        caption.textContent = mounted.data.caption;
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
