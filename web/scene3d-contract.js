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
