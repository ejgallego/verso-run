/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/
module
public import VersoLeanRun.Canvas

/-!
# 3D Scene View

A {lit}`Scene3DView` renders interactive 3D meshes, polylines, and point clouds
directly in a WebGL2 canvas with built-in mouse/keyboard orbit, zoom, and reset.
Geometry buffers are packed into little-endian {lit}`ByteArray` payloads so they
transfer from the dedicated Lean worker with zero copy directly to WebGL2 buffers.
-/
public section

namespace VersoLeanRun

/-- A 3D vector or point in right-handed world space (`+Y` up). -/
structure Vec3 where
  x : Float
  y : Float
  z : Float
  deriving BEq, Repr, Inhabited

namespace Vec3

@[inline] def add (a b : Vec3) : Vec3 := ⟨a.x + b.x, a.y + b.y, a.z + b.z⟩
@[inline] def sub (a b : Vec3) : Vec3 := ⟨a.x - b.x, a.y - b.y, a.z - b.z⟩
@[inline] def scale (s : Float) (v : Vec3) : Vec3 := ⟨s * v.x, s * v.y, s * v.z⟩
@[inline] def dot (a b : Vec3) : Float := a.x * b.x + a.y * b.y + a.z * b.z
@[inline] def cross (a b : Vec3) : Vec3 :=
  ⟨a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x⟩
@[inline] def length (v : Vec3) : Float := Float.sqrt (dot v v)

def normalize (v : Vec3) : Vec3 :=
  let len := v.length
  if len > 1e-12 then scale (1.0 / len) v else ⟨0.0, 1.0, 0.0⟩

end Vec3

/-- Perspective camera parameters for the initial 3D view. Readers can orbit,
zoom, and reset the view interactively without rerunning Lean. -/
structure Camera3D where
  position : Vec3 := ⟨0.0, 1.8, 4.2⟩
  target : Vec3 := ⟨0.0, 0.0, 0.0⟩
  up : Vec3 := ⟨0.0, 1.0, 0.0⟩
  fovDeg : Float := 45.0
  near : Float := 0.1
  far : Float := 100.0
  deriving BEq, Repr, Inhabited

/-- A triangle mesh with packed little-endian `Float32` vertex buffers (`positions`,
optional `normals`), optional per-vertex RGBA `colors`, and optional little-endian
`UInt32` triangle `indices`. -/
structure Mesh3D where
  /-- Packed little-endian `Float32` triples `[x, y, z, ...]` (12 bytes per vertex). -/
  positions : ByteArray
  /-- Optional packed little-endian `Float32` normals matching `positions`. Empty computes normals in the browser. -/
  normals : ByteArray := ByteArray.empty
  /-- Optional packed RGBA `UInt8` colours (4 bytes per vertex). Empty uses `color`. -/
  colors : ByteArray := ByteArray.empty
  /-- Optional packed little-endian `UInt32` triangle indices (3 indices per triangle). Empty draws `positions` sequentially. -/
  indices : ByteArray := ByteArray.empty
  /-- Uniform fallback colour when `colors` is empty. -/
  color : CanvasColor := CanvasColor.rgb 70 130 180
  /-- Render triangle edges instead of filled shaded triangles. -/
  wireframe : Bool := false
  deriving BEq, Inhabited

/-- A 3D polyline curve with packed little-endian `Float32` vertices. -/
structure Polyline3D where
  /-- Packed little-endian `Float32` triples `[x, y, z, ...]` (12 bytes per vertex). -/
  positions : ByteArray
  /-- Optional packed RGBA `UInt8` colours (4 bytes per vertex). Empty uses `color`. -/
  colors : ByteArray := ByteArray.empty
  /-- Uniform fallback colour when `colors` is empty. -/
  color : CanvasColor := CanvasColor.rgb 40 85 117
  /-- Connect the last point back to the first. -/
  closed : Bool := false
  deriving BEq, Inhabited

/-- A 3D point cloud with packed little-endian `Float32` positions. -/
structure PointCloud3D where
  /-- Packed little-endian `Float32` triples `[x, y, z, ...]` (12 bytes per point). -/
  positions : ByteArray
  /-- Optional packed RGBA `UInt8` colours (4 bytes per point). Empty uses `color`. -/
  colors : ByteArray := ByteArray.empty
  /-- Uniform fallback colour when `colors` is empty. -/
  color : CanvasColor := CanvasColor.rgb 230 120 40
  /-- Point diameter in pixels (`1`–`64`). -/
  pointSize : Float := 4.0
  deriving BEq, Inhabited

/-- Built-in interactive 3D scene result rendered through WebGL2 across Manual,
Blog, Slides, and the Cast infoview preview. -/
structure Scene3DView where
  /-- Canvas width in pixels (`1`–`2048`). -/
  width : UInt32 := 480
  /-- Canvas height in pixels (`1`–`2048`). -/
  height : UInt32 := 320
  /-- Clear colour behind the scene. -/
  background : CanvasColor := CanvasColor.rgb 18 24 34
  /-- Initial perspective camera. -/
  camera : Camera3D := {}
  /-- Triangle meshes in world coordinates. -/
  meshes : Array Mesh3D := #[]
  /-- 3D polylines in world coordinates. -/
  lines : Array Polyline3D := #[]
  /-- 3D point clouds in world coordinates. -/
  points : Array PointCloud3D := #[]
  /-- Draw red/green/blue unit XYZ coordinate axes at the origin. -/
  showAxes : Bool := false
  /-- Optional accessible description displayed beneath the 3D canvas. -/
  caption : String := ""
  deriving BEq, Inhabited

namespace Scene3D

/-- Append a `UInt32` in little-endian byte order. -/
@[inline] def pushUInt32LE (buf : ByteArray) (v : UInt32) : ByteArray :=
  buf.push v.toUInt8
    |>.push (v >>> 8).toUInt8
    |>.push (v >>> 16).toUInt8
    |>.push (v >>> 24).toUInt8

/-- Append a `Float` as IEEE-754 little-endian `Float32`. -/
@[inline] def pushFloat32LE (buf : ByteArray) (v : Float) : ByteArray :=
  pushUInt32LE buf v.toFloat32.toBits

/-- Append a `Vec3` as three little-endian `Float32` values (12 bytes). -/
@[inline] def pushVec3 (buf : ByteArray) (v : Vec3) : ByteArray :=
  pushFloat32LE (pushFloat32LE (pushFloat32LE buf v.x) v.y) v.z

/-- Append a `CanvasColor` as four RGBA `UInt8` channels. -/
@[inline] def pushColor (buf : ByteArray) (c : CanvasColor) : ByteArray :=
  buf.push c.r |>.push c.g |>.push c.b |>.push c.a

/-- Pack an array of 3D vectors into little-endian `Float32` triples. -/
def packVec3 (pts : Array Vec3) : ByteArray := Id.run do
  let mut buf := ByteArray.emptyWithCapacity (pts.size * 12)
  for p in pts do
    buf := pushVec3 buf p
  return buf

/-- Pack an array of RGBA colours into tightly packed `UInt8` quadruples. -/
def packColors (cols : Array CanvasColor) : ByteArray := Id.run do
  let mut buf := ByteArray.emptyWithCapacity (cols.size * 4)
  for c in cols do
    buf := pushColor buf c
  return buf

/-- Pack an array of `UInt32` triangle indices into little-endian bytes. -/
def packIndices (idxs : Array UInt32) : ByteArray := Id.run do
  let mut buf := ByteArray.emptyWithCapacity (idxs.size * 4)
  for i in idxs do
    buf := pushUInt32LE buf i
  return buf

end Scene3D

namespace Mesh3D

/-- Sample a parametric surface `(u, v) ∈ [0, 1] × [0, 1] → Vec3` on a
`(uSteps + 1) × (vSteps + 1)` grid with smooth finite-difference normals,
optional per-vertex colours, and indexed triangles. -/
def ofSurface (uSteps vSteps : Nat) (fn : Float → Float → Vec3)
    (colorFn : Option (Float → Float → CanvasColor) := none)
    (color : CanvasColor := CanvasColor.rgb 70 130 180)
    (uClosed : Bool := false) (vClosed : Bool := false)
    (wireframe : Bool := false) : Mesh3D := Id.run do
  if uSteps == 0 || vSteps == 0 then
    return { positions := ByteArray.empty, color, wireframe }
  let cols := uSteps + 1
  let rows := vSteps + 1
  let totalVerts := rows * cols
  let mut grid := Array.mkEmpty totalVerts
  let mut colBuf := match colorFn with
    | some _ => ByteArray.emptyWithCapacity (totalVerts * 4)
    | none => ByteArray.empty
  let du := 1.0 / uSteps.toFloat
  let dv := 1.0 / vSteps.toFloat
  for j in [:rows] do
    let v := j.toFloat * dv
    for i in [:cols] do
      let u := i.toFloat * du
      grid := grid.push (fn u v)
      if let some cf := colorFn then
        colBuf := Scene3D.pushColor colBuf (cf u v)
  let mut posBuf := ByteArray.emptyWithCapacity (totalVerts * 12)
  let mut normBuf := ByteArray.emptyWithCapacity (totalVerts * 12)
  for j in [:rows] do
    let jm := if j > 0 then j - 1 else if vClosed then vSteps - 1 else 0
    let jp := if j + 1 < rows then j + 1 else if vClosed then 1 else vSteps
    for i in [:cols] do
      let im := if i > 0 then i - 1 else if uClosed then uSteps - 1 else 0
      let ip := if i + 1 < cols then i + 1 else if uClosed then 1 else uSteps
      let p := grid[j * cols + i]!
      let dU := grid[j * cols + ip]!.sub grid[j * cols + im]!
      let dV := grid[jp * cols + i]!.sub grid[jm * cols + i]!
      let n := (dU.cross dV).normalize
      posBuf := Scene3D.pushVec3 posBuf p
      normBuf := Scene3D.pushVec3 normBuf n
  let mut idxBuf := ByteArray.emptyWithCapacity (uSteps * vSteps * 6 * 4)
  for j in [:vSteps] do
    for i in [:uSteps] do
      let a := UInt32.ofNat (j * cols + i)
      let b := UInt32.ofNat (j * cols + i + 1)
      let c := UInt32.ofNat ((j + 1) * cols + i)
      let d := UInt32.ofNat ((j + 1) * cols + i + 1)
      idxBuf := Scene3D.pushUInt32LE idxBuf a
      idxBuf := Scene3D.pushUInt32LE idxBuf b
      idxBuf := Scene3D.pushUInt32LE idxBuf d
      idxBuf := Scene3D.pushUInt32LE idxBuf a
      idxBuf := Scene3D.pushUInt32LE idxBuf d
      idxBuf := Scene3D.pushUInt32LE idxBuf c
  return {
    positions := posBuf
    normals := normBuf
    colors := colBuf
    indices := idxBuf
    color
    wireframe
  }

/-- Build an axis-aligned shaded box centred at `(cx, cy, cz)` with extents `(sx, sy, sz)`. -/
def box (cx cy cz sx sy sz : Float)
    (color : CanvasColor := CanvasColor.rgb 70 130 180)
    (wireframe : Bool := false) : Mesh3D := Id.run do
  let hx := sx / 2.0; let hy := sy / 2.0; let hz := sz / 2.0
  let x0 := cx - hx; let x1 := cx + hx
  let y0 := cy - hy; let y1 := cy + hy
  let z0 := cz - hz; let z1 := cz + hz
  let faces : Array (Vec3 × Array Vec3) := #[
    (⟨0, 0, 1⟩,  #[⟨x0, y0, z1⟩, ⟨x1, y0, z1⟩, ⟨x1, y1, z1⟩, ⟨x0, y1, z1⟩]),
    (⟨0, 0, -1⟩, #[⟨x1, y0, z0⟩, ⟨x0, y0, z0⟩, ⟨x0, y1, z0⟩, ⟨x1, y1, z0⟩]),
    (⟨0, 1, 0⟩,  #[⟨x0, y1, z1⟩, ⟨x1, y1, z1⟩, ⟨x1, y1, z0⟩, ⟨x0, y1, z0⟩]),
    (⟨0, -1, 0⟩, #[⟨x0, y0, z0⟩, ⟨x1, y0, z0⟩, ⟨x1, y0, z1⟩, ⟨x0, y0, z1⟩]),
    (⟨1, 0, 0⟩,  #[⟨x1, y0, z1⟩, ⟨x1, y0, z0⟩, ⟨x1, y1, z0⟩, ⟨x1, y1, z1⟩]),
    (⟨-1, 0, 0⟩, #[⟨x0, y0, z0⟩, ⟨x0, y0, z1⟩, ⟨x0, y1, z1⟩, ⟨x0, y1, z0⟩])
  ]
  let mut posBuf := ByteArray.emptyWithCapacity (24 * 12)
  let mut normBuf := ByteArray.emptyWithCapacity (24 * 12)
  let mut idxBuf := ByteArray.emptyWithCapacity (36 * 4)
  for fi in [:faces.size] do
    let (n, verts) := faces[fi]!
    let base := UInt32.ofNat (fi * 4)
    for v in verts do
      posBuf := Scene3D.pushVec3 posBuf v
      normBuf := Scene3D.pushVec3 normBuf n
    idxBuf := Scene3D.pushUInt32LE idxBuf base
    idxBuf := Scene3D.pushUInt32LE idxBuf (base + 1)
    idxBuf := Scene3D.pushUInt32LE idxBuf (base + 2)
    idxBuf := Scene3D.pushUInt32LE idxBuf base
    idxBuf := Scene3D.pushUInt32LE idxBuf (base + 2)
    idxBuf := Scene3D.pushUInt32LE idxBuf (base + 3)
  return { positions := posBuf, normals := normBuf, indices := idxBuf, color, wireframe }

end Mesh3D

namespace Polyline3D

/-- Build a 3D polyline from an array of world points and optional per-vertex colours. -/
def ofPoints (pts : Array Vec3) (color : CanvasColor := CanvasColor.rgb 40 85 117)
    (colors : Array CanvasColor := #[]) (closed : Bool := false) : Polyline3D :=
  { positions := Scene3D.packVec3 pts
    colors := if colors.isEmpty then ByteArray.empty else Scene3D.packColors colors
    color
    closed }

end Polyline3D

namespace PointCloud3D

/-- Build a 3D point cloud from an array of world points and optional per-point colours. -/
def ofPoints (pts : Array Vec3) (color : CanvasColor := CanvasColor.rgb 230 120 40)
    (colors : Array CanvasColor := #[]) (pointSize : Float := 4.0) : PointCloud3D :=
  { positions := Scene3D.packVec3 pts
    colors := if colors.isEmpty then ByteArray.empty else Scene3D.packColors colors
    color
    pointSize }

end PointCloud3D

namespace Scene3DView

/-- Maximum width or height accepted by the browser 3D presenter. -/
def maxDimension : UInt32 := 2048

/-- Maximum number of meshes in one `Scene3DView`. -/
def maxMeshes : Nat := 64

/-- Maximum number of polylines in one `Scene3DView`. -/
def maxLines : Nat := 256

/-- Maximum number of point clouds in one `Scene3DView`. -/
def maxPointClouds : Nat := 64

/-- Maximum total vertices across all meshes, polylines, and point clouds. -/
def maxVertices : Nat := 262144

/-- Maximum total triangle indices across all meshes. -/
def maxIndices : Nat := 786432

/-- Maximum caption length. -/
def maxTextLength : Nat := 4096

private def isFinite (x : Float) : Bool :=
  !x.isNaN && !x.isInf

private def finiteVec3 (v : Vec3) : Bool :=
  isFinite v.x && isFinite v.y && isFinite v.z

/-- Validate dimensions, camera parameters, buffer alignments, and geometry budgets.
The browser worker and presenter enforce the same contract. -/
def validate (view : Scene3DView) : Except String Scene3DView := do
  if view.width == 0 || view.height == 0 then
    throw "Scene3D dimensions must be positive"
  if view.width > maxDimension || view.height > maxDimension then
    throw s!"Scene3D dimensions {view.width}x{view.height} exceed {maxDimension}x{maxDimension}"
  if view.caption.length > maxTextLength then
    throw s!"Scene3D caption exceeds {maxTextLength} characters"
  let cam := view.camera
  unless finiteVec3 cam.position && finiteVec3 cam.target && finiteVec3 cam.up do
    throw "Scene3D camera vectors must be finite"
  unless isFinite cam.fovDeg && cam.fovDeg > 0.0 && cam.fovDeg < 180.0 do
    throw "Scene3D camera fovDeg must be between 0 and 180"
  unless isFinite cam.near && isFinite cam.far && cam.near > 0.0 && cam.far > cam.near do
    throw "Scene3D camera requires 0 < near < far"
  if view.meshes.size > maxMeshes then
    throw s!"Scene3D has {view.meshes.size} meshes; limit is {maxMeshes}"
  if view.lines.size > maxLines then
    throw s!"Scene3D has {view.lines.size} polylines; limit is {maxLines}"
  if view.points.size > maxPointClouds then
    throw s!"Scene3D has {view.points.size} point clouds; limit is {maxPointClouds}"
  let mut totalVerts := 0
  let mut totalIndices := 0
  for mesh in view.meshes do
    if mesh.positions.size % 12 != 0 then
      throw "Scene3D mesh positions must be a multiple of 12 bytes (Float32 triples)"
    let vertCount := mesh.positions.size / 12
    totalVerts := totalVerts + vertCount
    if totalVerts > maxVertices then
      throw s!"Scene3D exceeds {maxVertices} total vertices"
    if !mesh.normals.isEmpty && mesh.normals.size != mesh.positions.size then
      throw "Scene3D mesh normals must match positions byte length"
    if !mesh.colors.isEmpty && mesh.colors.size != vertCount * 4 then
      throw "Scene3D mesh colors must have 4 RGBA bytes per vertex"
    if !mesh.indices.isEmpty then
      if mesh.indices.size % 12 != 0 then
        throw "Scene3D mesh indices must be a multiple of 12 bytes (UInt32 triangle triples)"
      let idxCount := mesh.indices.size / 4
      totalIndices := totalIndices + idxCount
      if totalIndices > maxIndices then
        throw s!"Scene3D exceeds {maxIndices} total indices"
    else if vertCount % 3 != 0 then
      throw "Scene3D non-indexed mesh vertex count must be a multiple of 3"
  for line in view.lines do
    if line.positions.size % 12 != 0 then
      throw "Scene3D polyline positions must be a multiple of 12 bytes"
    let vertCount := line.positions.size / 12
    totalVerts := totalVerts + vertCount
    if totalVerts > maxVertices then
      throw s!"Scene3D exceeds {maxVertices} total vertices"
    if !line.colors.isEmpty && line.colors.size != vertCount * 4 then
      throw "Scene3D polyline colors must have 4 RGBA bytes per vertex"
  for cloud in view.points do
    if cloud.positions.size % 12 != 0 then
      throw "Scene3D point cloud positions must be a multiple of 12 bytes"
    let vertCount := cloud.positions.size / 12
    totalVerts := totalVerts + vertCount
    if totalVerts > maxVertices then
      throw s!"Scene3D exceeds {maxVertices} total vertices"
    if !cloud.colors.isEmpty && cloud.colors.size != vertCount * 4 then
      throw "Scene3D point cloud colors must have 4 RGBA bytes per point"
    unless isFinite cloud.pointSize && cloud.pointSize >= 1.0 && cloud.pointSize <= 64.0 do
      throw "Scene3D pointSize must be between 1 and 64"
  return view

end Scene3DView
end VersoLeanRun

/-!
## Parametric 3D surfaces and curves

Use {name (full := VersoLeanRun.Mesh3D.ofSurface)}`Mesh3D.ofSurface` to sample a
parametric surface with smooth normals and per-vertex colours, or
{name (full := VersoLeanRun.Polyline3D.ofPoints)}`Polyline3D.ofPoints` for 3D curves:

```lean
open VersoLeanRun

public def boxScene (size : Nat) : Scene3DView :=
  let s := Float.ofNat (min (max size 1) 4) * 0.5
  { width := 420, height := 300
    meshes := #[Mesh3D.box 0 0 0 s s s (CanvasColor.rgb 75 155 215)]
    showAxes := true
    caption := s!"Cube of side {s}" }
```

Returning {name (full := VersoLeanRun.Scene3DView)}`Scene3DView` from a
{lit}`leanRun` entry renders an interactive WebGL2 viewport with orbit, zoom,
and reset across Manual, Blog, Slides, and the Cast infoview preview.
-/
