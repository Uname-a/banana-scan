// SPDX-License-Identifier: AGPL-3.0-only
// Build solid: the faces found on a CAD mesh made into one closed solid, every
// face on its exact surface, and written out as STEP.
//
// Two routes, the first tried first.
//
// Sewn. Each face is put on its surface and trimmed there by its edges, which
// the mesh gives: where a face's triangles meet another face's, the mesh's
// vertices lie on the edge the CAD model had, so a curve through them on the
// face's surface is that edge to within the file's precision. The faces are
// sewn together at their edges into a shell and the shell closed into the
// solid. Faces running into each other tangentially — a round into a flat —
// are no harder than any other.
//
// Cut. Where the sewing leaves no valid solid, the space round the part is
// cut up instead: a box a little larger than the part is split by every
// face's surface, each reaching a little past its face, into cells none of
// which crosses a face; the cells inside the mesh, by its winding number, put
// together are the solid. Its edges fall where the kernel cut neighbouring
// surfaces against each other, which is where they meet — but a surface
// touching another tangentially is more than the cut can take.
//
// A face of no simple surface cannot be built exactly. It is kept as the mesh
// has it: each of its triangles a flat face, sewn to the others and to the
// exact faces beside it, whose edges there are cut at the triangles' corners.
// Such an edge is straight on the triangle's side and curved on the other, a
// chord and its arc, and the sewing is given that much to close. Only by the
// first route — there is no surface to cut space by — and up to a number of
// triangles a CAD program still opens gladly.

import { triangleAdjacency, triangleNormals } from '../../../src/core/geometry/triangleAdjacency'
import { WindingTree } from '../../../src/core/deviation/winding'
import type { Vec3 } from '../../../src/core/types'
import type { Message } from '../../../src/i18n'
import { msg } from '../words'
import { edgePoints, meeting } from './edges'
import { looseTriangles } from './edit'
import type { FaceFinding, FoundFace } from './faces'
import { helicoidPoint, type Helicoid } from './helicoid'
import { SURFACE_KINDS, maxDistance, sameSurface, surfaceDistance, type Surface, type SurfaceKind } from './surfaces'

/** The part of the CAD kernel the builder speaks to — the names and shapes of
 *  occt-wasm's OcctKernel, so the kernel itself is handed in. */
/** A point as the kernel takes it. */
export interface XYZ {
  x: number
  y: number
  z: number
}

const xyz = (v: Vec3): XYZ => ({ x: v[0], y: v[1], z: v[2] })

export interface SolidKernel {
  makeBoxFromCorners(a: XYZ, b: XYZ): number
  makeLineEdge(a: XYZ, b: XYZ): number
  makeWire(edges: number[]): number
  makeFace(wire: number): number
  makeCylinder(r: number, h: number): number
  makeCone(r1: number, r2: number, h: number): number
  makeSphere(r: number): number
  makeTorus(R: number, r: number): number
  nurbsSurface(data: { degreeU: number; degreeV: number; poles: XYZ[][]; knotsU: number[]; knotsV: number[]; multiplicitiesU: number[]; multiplicitiesV: number[] }): number
  transform(shape: number, matrix: number[]): number
  translate(shape: number, dx: number, dy: number, dz: number): number
  getSubShapes(shape: number, type: 'solid' | 'shell' | 'face' | 'wire' | 'edge'): number[]
  common(a: number, b: number): number
  makeCompound(shapes: number[]): number
  surfaceType(face: number): string
  split(shape: number, tools: number[]): number
  fuseAll(shapes: number[]): number
  cut(shape: number, tool: number): number
  unifySameDomain(shape: number): number
  isValid(shape: number): boolean
  getVolume(shape: number): number
  iterShapes(shape: number): number[]
  getBoundingBox(shape: number): { xmin: number; ymin: number; zmin: number; xmax: number; ymax: number; zmax: number }
  subShapesIndexed(shape: number, part: number, type: string): number[]
  getSurfaceArea(shape: number): number
  getLength(shape: number): number
  getCenterOfMass(shape: number): XYZ
  containsPoint(shape: number, point: XYZ, tolerance?: number): boolean
  meshShape(shape: number, options?: { linearDeflection?: number; angularDeflection?: number }): { positions: Float32Array; normals: Float32Array; indices: Uint32Array }
  exportStep(shape: number, options?: { unit?: string; schema?: string }): string
  release(shape: number): void
  edgeOnSurface(face: number, points: XYZ[], tolerance?: number, closed?: boolean): number
  makeFaceOnSurface(face: number, wire: number): number
  addHolesInFace(face: number, holeWires: number[]): number
  healFace(shape: number, tolerance?: number): number
  buildTriFace(a: XYZ, b: XYZ, c: XYZ): number
  sewAndSolidify(faces: number[], tolerance?: number): number
  fixShape(shape: number): number
  reverseShape(shape: number): number
}

export interface SolidOptions {
  /** Stop asking for more once this many cells have been read: a part this
   *  cut up is too much for the browser. */
  maxCells?: number
  /** Said between the steps, for a progress line. */
  onStep?(text: Message): void
  /** Build by this route only — for a test of the cut. */
  route?: 'sewn' | 'cut'
}

export interface SolidReport {
  /** Whether a solid came out at all. */
  ok: boolean
  /** How it was built: its faces sewn together, or the space round it cut
   *  up — see the top of this file. */
  route: 'sewn' | 'cut' | null
  /** Why not, when not. */
  why: Message | null
  /** The surfaces the box was cut by, per kind, after the same surface on
   *  either side of a gap was taken once. */
  surfaces: Record<SurfaceKind, number>
  /** The solid's faces, per kind, as the kernel reads them. */
  faces: Record<string, number>
  /** How many of its planes are triangles kept as the mesh has them, of
   *  freeform faces and of the others kept. */
  facets: number
  /** The faces on a simple surface the kernel would not trim there, by id:
   *  they are kept as their triangles too. */
  kept: number[]
  cells: number
  cellsInside: number
  valid: boolean
  closed: boolean
  volume: number
  meshVolume: number
  /** What the kernel cannot tell of the volume, mm³: between a triangle kept
   *  and the curved face beside it is a slit as high as the chord, over which
   *  the two are joined. */
  open: number
  /** How many solids came out — one for one part. */
  solids: number
  seconds: number
}

export interface SolidResult {
  report: SolidReport
  /** The solid in the kernel, for its picture and the STEP; the caller
   *  releases it. Null when none came out. */
  shape: number | null
}

/** The furthest the chords of a freeform face's border may lie off the edge
 *  of the face beside it, as a share of its triangles' middling side; and how
 *  many triangles are few enough for that not to matter. */
const MOST_SAG = 0.1
const FEW_FACETS = 500

/** The most a solid's volume may differ from the mesh's, as a share, beyond
 *  what the mesh's chords cut off its rounds; and how much of that is allowed
 *  for, measured at the triangles' middles. */
const VOLUME_SHARE = 0.005
const CHORD_SLACK = 1.5

/** The volume between the triangles and the surfaces of their faces: next to
 *  nothing on a fine mesh, a fifth of a ball of the coarsest facets still
 *  read as smooth. */
function chordVolume(positions: Float32Array, indices: Uint32Array, faces: readonly { surface: Surface; triangles: ArrayLike<number> & Iterable<number> }[]): number {
  let v = 0
  for (const { surface, triangles } of faces) {
    if (surface.kind === 'plane' || surface.kind === 'freeform') continue
    for (const t of triangles) {
      const [a, b, c] = [3 * indices[3 * t], 3 * indices[3 * t + 1], 3 * indices[3 * t + 2]]
      const p = [0, 1, 2].map((k) => positions[a + k]), u = p.map((x, k) => positions[b + k] - x), w = p.map((x, k) => positions[c + k] - x)
      const area = Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2
      v += area * surfaceDistance(surface, p[0] + (u[0] + w[0]) / 3, p[1] + (u[1] + w[1]) / 3, p[2] + (u[2] + w[2]) / 3)
    }
  }
  return v
}

/** How far a solid's volume may be from its mesh's. */
const slackOf = (volume: number, chords: number) => VOLUME_SHARE * volume + CHORD_SLACK * chords

/** The most triangles of freeform faces kept in a solid: about 15 MB of
 *  STEP, and ten seconds to sew and read back. */
export const MAX_FREEFORM_FACETS = 5000

/** The volume a closed mesh holds, by the divergence theorem. */
export function meshVolume(positions: Float32Array, indices: Uint32Array): number {
  let v = 0
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const a = 3 * indices[i], b = 3 * indices[i + 1], c = 3 * indices[i + 2]
    v +=
      positions[a] * (positions[b + 1] * positions[c + 2] - positions[b + 2] * positions[c + 1]) -
      positions[a + 1] * (positions[b] * positions[c + 2] - positions[b + 2] * positions[c]) +
      positions[a + 2] * (positions[b] * positions[c + 1] - positions[b + 1] * positions[c])
  }
  return v / 6
}

interface Box {
  min: Vec3
  max: Vec3
}

function boxOf(positions: Float32Array, vertices: Iterable<number>): Box {
  const min: Vec3 = [Infinity, Infinity, Infinity]
  const max: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (const v of vertices) {
    for (let k = 0; k < 3; k++) {
      const x = positions[3 * v + k]
      if (x < min[k]) min[k] = x
      if (x > max[k]) max[k] = x
    }
  }
  return { min, max }
}

function grown(b: Box, by: number): Box {
  return { min: [b.min[0] - by, b.min[1] - by, b.min[2] - by], max: [b.max[0] + by, b.max[1] + by, b.max[2] + by] }
}

function corners(b: Box): Vec3[] {
  const out: Vec3[] = []
  for (let i = 0; i < 8; i++) out.push([i & 1 ? b.max[0] : b.min[0], i & 2 ? b.max[1] : b.min[1], i & 4 ? b.max[2] : b.min[2]])
  return out
}

/** The longest edge of the mesh's triangles. */
function longestEdge(positions: Float32Array, indices: Uint32Array): number {
  let longest = 0
  for (let i = 0; i + 2 < indices.length; i += 3) {
    for (let c = 0; c < 3; c++) {
      const a = 3 * indices[i + c], b = 3 * indices[i + ((c + 1) % 3)]
      const l = Math.hypot(positions[a] - positions[b], positions[a + 1] - positions[b + 1], positions[a + 2] - positions[b + 2])
      if (l > longest) longest = l
    }
  }
  return longest
}

/** A right-handed frame whose z is `z`, and whose x is the way `from` runs
 *  square to it, where that is any. */
function frame(z: Vec3, from?: Vec3): [Vec3, Vec3, Vec3] {
  const l = Math.hypot(z[0], z[1], z[2])
  const w: Vec3 = [z[0] / l, z[1] / l, z[2] / l]
  const lies = from ? Math.abs(from[0] * w[0] + from[1] * w[1] + from[2] * w[2]) / Math.hypot(...from) : 1
  const a: Vec3 = from && lies < 0.999 ? from : Math.abs(w[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]
  const d = a[0] * w[0] + a[1] * w[1] + a[2] * w[2]
  let u: Vec3 = [a[0] - d * w[0], a[1] - d * w[1], a[2] - d * w[2]]
  const ul = Math.hypot(u[0], u[1], u[2])
  u = [u[0] / ul, u[1] / ul, u[2] / ul]
  const v: Vec3 = [w[1] * u[2] - w[2] * u[1], w[2] * u[0] - w[0] * u[2], w[0] * u[1] - w[1] * u[0]]
  return [u, v, w]
}

/** The 3×4 row-major matrix that takes the kernel's z-axis primitive at the
 *  origin onto the frame at `origin`, its seam on the side away from
 *  `middle`, or `turn` radians on from there: an edge that runs along a seam,
 *  or through a ball's pole, is one the kernel may take either way round. */
function placing(origin: Vec3, axis: Vec3, middle?: Vec3, turn = 0): number[] {
  const [x, y, w] = frame(axis, middle && [origin[0] - middle[0], origin[1] - middle[1], origin[2] - middle[2]])
  const c = Math.cos(turn), s = Math.sin(turn)
  const u: Vec3 = [c * x[0] + s * y[0], c * x[1] + s * y[1], c * x[2] + s * y[2]]
  const v: Vec3 = [c * y[0] - s * x[0], c * y[1] - s * x[1], c * y[2] - s * x[2]]
  return [u[0], v[0], w[0], origin[0], u[1], v[1], w[1], origin[1], u[2], v[2], w[2], origin[2]]
}

/** A surface the box is cut by, with the region it must reach over. */
interface Tool {
  surface: Surface
  box: Box
  /** The middle of the one face to be trimmed on it, and how far its seam is
   *  turned from the far side of that. */
  middle?: Vec3
  turn?: number
}

/**
 * The tools: one per surface, faces on the same surface taken together, each
 * reaching over its faces' vertices grown by `reach`.
 */
function toolsOf(found: FaceFinding, positions: Float32Array, indices: Uint32Array, reach: number, size: number): Tool[] {
  const tools: Tool[] = []
  for (const face of found.faces) {
    const verts = new Set<number>()
    for (const t of face.triangles) for (let c = 0; c < 3; c++) verts.add(indices[3 * t + c])
    const box = grown(boxOf(positions, verts), reach)
    const same = tools.find((t) => sameSurface(t.surface, face.surface, found.tolerance, size))
    if (same) {
      for (let k = 0; k < 3; k++) {
        same.box.min[k] = Math.min(same.box.min[k], box.min[k])
        same.box.max[k] = Math.max(same.box.max[k], box.max[k])
      }
    } else {
      tools.push({ surface: face.surface, box })
    }
  }
  return tools
}

/** The extent of a box along a direction, from a point. */
function along(b: Box, origin: Vec3, dir: Vec3): [number, number] {
  let lo = Infinity, hi = -Infinity
  for (const c of corners(b)) {
    const t = (c[0] - origin[0]) * dir[0] + (c[1] - origin[1]) * dir[1] + (c[2] - origin[2]) * dir[2]
    if (t < lo) lo = t
    if (t > hi) hi = t
  }
  return [lo, hi]
}

/** The tool's surface as a face of the kernel's, covering its box. */
function toolFace(k: SolidKernel, tool: Tool, own: number[]): number | null {
  const s = tool.surface
  const lateral = (solid: number, kind: string): number | null => {
    own.push(solid)
    const faces = k.getSubShapes(solid, 'face')
    own.push(...faces)
    return faces.find((f) => k.surfaceType(f) === kind) ?? null
  }
  switch (s.kind) {
    case 'plane': {
      const n: Vec3 = [s.plane.nx, s.plane.ny, s.plane.nz]
      const origin: Vec3 = [n[0] * s.plane.d, n[1] * s.plane.d, n[2] * s.plane.d]
      const [u, v] = frame(n)
      const [u0, u1] = along(tool.box, origin, u)
      const [v0, v1] = along(tool.box, origin, v)
      const at = (a: number, b: number): Vec3 => [origin[0] + a * u[0] + b * v[0], origin[1] + a * u[1] + b * v[1], origin[2] + a * u[2] + b * v[2]]
      const p = [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)]
      const edges = p.map((q, i) => k.makeLineEdge(xyz(q), xyz(p[(i + 1) % 4])))
      own.push(...edges)
      const wire = k.makeWire(edges)
      own.push(wire)
      const face = k.makeFace(wire)
      own.push(face)
      return face
    }
    case 'cylinder': {
      const c = s.cylinder
      const axis: Vec3 = [c.ax, c.ay, c.az]
      const p: Vec3 = [c.px, c.py, c.pz]
      const [t0, t1] = along(tool.box, p, axis)
      const base: Vec3 = [p[0] + t0 * axis[0], p[1] + t0 * axis[1], p[2] + t0 * axis[2]]
      const prim = k.makeCylinder(c.r, t1 - t0)
      own.push(prim)
      return lateral(k.transform(prim, placing(base, axis, tool.middle, tool.turn)), 'cylinder')
    }
    case 'cone': {
      const c = s.cone
      const [t0, t1raw] = along(tool.box, c.apex, c.axis)
      const t1 = t1raw
      if (!(t1 > 0)) return null
      // From just short of the apex (or the box's near side, past it) to the
      // box's far side: a frustum, never through the apex.
      const near = Math.max(t0, t1 * 1e-3)
      const r0 = near * Math.tan(c.half), r1 = t1 * Math.tan(c.half)
      const base: Vec3 = [c.apex[0] + near * c.axis[0], c.apex[1] + near * c.axis[1], c.apex[2] + near * c.axis[2]]
      const prim = k.makeCone(r0, r1, t1 - near)
      own.push(prim)
      return lateral(k.transform(prim, placing(base, c.axis, tool.middle, tool.turn)), 'cone')
    }
    case 'sphere': {
      const c = s.sphere
      const prim = k.makeSphere(c.r)
      own.push(prim)
      const centre: Vec3 = [c.cx, c.cy, c.cz]
      const m = tool.middle
      // Its poles square to the way the face lies.
      const axis = m && Math.hypot(m[0] - c.cx, m[1] - c.cy, m[2] - c.cz) > 1e-3 * c.r ? frame([m[0] - c.cx, m[1] - c.cy, m[2] - c.cz])[0] : ([0, 0, 1] as Vec3)
      return lateral(k.transform(prim, placing(centre, axis, m, tool.turn)), 'sphere')
    }
    case 'torus': {
      const c = s.torus
      const prim = k.makeTorus(c.R, c.r)
      own.push(prim)
      return lateral(k.transform(prim, placing([c.cx, c.cy, c.cz], [c.ax, c.ay, c.az], tool.middle, tool.turn)), 'torus')
    }
    case 'helix': {
      const f = k.nurbsSurface(flankSurface(s.helix))
      own.push(f)
      return f
    }
    case 'freeform':
      return null
  }
}

/** The spans a turn of a flank is written in: cubics matched to its place and
 *  direction at their ends stray from it by r·(2π/64)⁴/384, a
 *  four-millionth of the distance from the axis. */
const SPANS_A_TURN = 64

/**
 * A thread's flank as a B-spline surface, a little larger than the face:
 * along the turns a chain of cubics, and straight from the axis out. STEP and
 * the kernel have no helical surface of their own; CAD programs write their
 * threads' flanks this way too.
 */
export function flankSurface(h: Helicoid): Parameters<SolidKernel['nurbsSurface']>[0] {
  const past = 0.1 * (h.r1 - h.r0)
  const r = [Math.max(h.r0 - past, 0.5 * h.r0), h.r1 + past]
  const t0 = h.t0 - 0.1, t1 = h.t1 + 0.1
  const n = Math.max(1, Math.ceil(((t1 - t0) * SPANS_A_TURN) / (2 * Math.PI)))
  const dt = (t1 - t0) / n
  const poles: XYZ[][] = []
  const at = (t: number, along: number): XYZ[] =>
    r.map((rho) => {
      // The place, moved along the way it runs there per radian.
      const p = helicoidPoint(h, t, rho)
      const a = helicoidPoint(h, t + Math.PI / 2, rho), b = helicoidPoint(h, t - Math.PI / 2, rho)
      // Half the difference of the places a quarter turn either side is the
      // way round at t, with a quarter turn's rise for one radian's.
      const rise = h.lead / (2 * Math.PI)
      return xyz([0, 1, 2].map((i) => p[i] + along * ((a[i] - b[i]) / 2 + h.axis[i] * (rise - h.lead / 4))) as Vec3)
    })
  for (let i = 0; i <= n; i++) {
    const t = t0 + i * dt
    if (i === 0) poles.push(at(t, 0), at(t, dt / 3))
    else if (i === n) poles.push(at(t, -dt / 3), at(t, 0))
    else poles.push(at(t, -dt / 3), at(t, dt / 3))
  }
  return {
    degreeU: 3,
    degreeV: 1,
    poles,
    knotsU: Array.from({ length: n + 1 }, (_, i) => t0 + i * dt),
    knotsV: r,
    multiplicitiesU: Array.from({ length: n + 1 }, (_, i) => (i === 0 || i === n ? 4 : 2)),
    multiplicitiesV: [2, 2],
  }
}

/** A point strictly inside a cell: its centre of mass where that is in it,
 *  else a step in from the middle of its largest facet. */
function pointInside(k: SolidKernel, cell: number, size: number): Vec3 | null {
  const tol = size * 1e-7
  const c = k.getCenterOfMass(cell)
  const com: Vec3 = [c.x, c.y, c.z]
  if (com.every(Number.isFinite) && k.containsPoint(cell, c, tol)) return com
  const mesh = k.meshShape(cell, { linearDeflection: size * 0.01, angularDeflection: 0.5 })
  const order: { t: number; a: number }[] = []
  for (let t = 0; t + 2 < mesh.indices.length; t += 3) {
    const a = 3 * mesh.indices[t], b = 3 * mesh.indices[t + 1], c = 3 * mesh.indices[t + 2]
    const ux = mesh.positions[b] - mesh.positions[a], uy = mesh.positions[b + 1] - mesh.positions[a + 1], uz = mesh.positions[b + 2] - mesh.positions[a + 2]
    const vx = mesh.positions[c] - mesh.positions[a], vy = mesh.positions[c + 1] - mesh.positions[a + 1], vz = mesh.positions[c + 2] - mesh.positions[a + 2]
    order.push({ t, a: Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) })
  }
  order.sort((x, y) => y.a - x.a)
  for (const { t } of order.slice(0, 8)) {
    const a = 3 * mesh.indices[t], b = 3 * mesh.indices[t + 1], c = 3 * mesh.indices[t + 2]
    const m: Vec3 = [0, 1, 2].map((i) => (mesh.positions[a + i] + mesh.positions[b + i] + mesh.positions[c + i]) / 3) as Vec3
    const ux = mesh.positions[b] - mesh.positions[a], uy = mesh.positions[b + 1] - mesh.positions[a + 1], uz = mesh.positions[b + 2] - mesh.positions[a + 2]
    const vx = mesh.positions[c] - mesh.positions[a], vy = mesh.positions[c + 1] - mesh.positions[a + 1], vz = mesh.positions[c + 2] - mesh.positions[a + 2]
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const nl = Math.hypot(nx, ny, nz)
    if (!(nl > 0)) continue
    for (const step of [1e-4, 1e-3, 1e-2, 3e-2]) {
      for (const sign of [-1, 1]) {
        const d = (sign * step * size) / nl
        const p: Vec3 = [m[0] + d * nx, m[1] + d * ny, m[2] + d * nz]
        if (k.containsPoint(cell, xyz(p), tol)) return p
      }
    }
  }
  return null
}

/** A stretch of a face's border along one neighbour: the mesh's vertices
 *  from one corner to the next, or round a whole loop. */
interface Run {
  /** The face across, or −1 for an open edge of the mesh. */
  other: number
  verts: number[]
  closed: boolean
}

/**
 * Each face's borders, as loops of runs. A loop follows the face's triangles'
 * winding — anticlockwise seen from outside — and is cut into runs where the
 * face across changes.
 */
export function faceBorders(indices: Uint32Array, faceOf: Int32Array, faceCount: number): Run[][][] {
  const tris = Math.floor(indices.length / 3)
  const owner = new Map<string, number>()
  for (let t = 0; t < tris; t++) {
    for (let c = 0; c < 3; c++) owner.set(`${indices[3 * t + c]},${indices[3 * t + ((c + 1) % 3)]}`, t)
  }
  // Each face's border half-edges, by the vertex they start from.
  const out: Map<number, { to: number; other: number }[]>[] = Array.from({ length: faceCount }, () => new Map())
  for (let t = 0; t < tris; t++) {
    const f = faceOf[t]
    if (f < 0) continue
    for (let c = 0; c < 3; c++) {
      const a = indices[3 * t + c], b = indices[3 * t + ((c + 1) % 3)]
      const u = owner.get(`${b},${a}`)
      const other = u === undefined ? -1 : faceOf[u]
      if (other === f) continue
      const list = out[f].get(a) ?? []
      list.push({ to: b, other })
      out[f].set(a, list)
    }
  }
  const borders: Run[][][] = []
  for (let f = 0; f < faceCount; f++) {
    const loops: Run[][] = []
    const from = out[f]
    for (;;) {
      const start = from.keys().next()
      if (start.done) break
      // Follow the half-edges round to the start again.
      const steps: { a: number; other: number }[] = []
      let a = start.value
      for (let guard = 0; guard < 1e7; guard++) {
        const list = from.get(a)
        if (!list || list.length === 0) break
        const he = list.pop()!
        if (list.length === 0) from.delete(a)
        steps.push({ a, other: he.other })
        a = he.to
        if (a === start.value && !from.has(a)) break
        if (a === start.value) break
      }
      if (steps.length < 2) continue
      // Cut where the face across changes.
      const cut = steps.findIndex((s, i) => s.other !== steps[(i + steps.length - 1) % steps.length].other)
      if (cut < 0) {
        loops.push([{ other: steps[0].other, verts: steps.map((s) => s.a), closed: true }])
        continue
      }
      const turned = [...steps.slice(cut), ...steps.slice(0, cut)]
      const runs: Run[] = []
      for (let i = 0; i < turned.length; i++) {
        const last = runs[runs.length - 1]
        if (last && last.other === turned[i].other) last.verts.push(turned[i].a)
        else {
          if (last) last.verts.push(turned[i].a)
          runs.push({ other: turned[i].other, verts: [turned[i].a], closed: false })
        }
      }
      runs[runs.length - 1].verts.push(turned[0].a)
      loops.push(runs)
    }
    borders.push(loops)
  }
  return borders
}

/** The most of a turn a face is trimmed on a cylinder or a cone in one
 *  piece, where it winds on past a full one. */
const PIECE = 0.8 * 2 * Math.PI

/**
 * The faces as they are trimmed. A strip that winds round a cylinder or a
 * cone for a turn or more — a thread's crest, its root — goes over its
 * surface's seam and over itself, which no one face can: it is cut across
 * into pieces of under a turn. A face that closes round the axis, a tube, is
 * left whole; the kernel knows it.
 */
export function trimmedPieces(positions: Float32Array, indices: Uint32Array, found: FaceFinding): { pieceOf: Int32Array; pieces: { surface: Surface; triangles: Uint32Array }[] } {
  const pieceOf = found.faceOf.slice()
  const pieces: { surface: Surface; triangles: Uint32Array }[] = []
  const { across } = triangleAdjacency(positions, indices)
  for (const face of found.faces) {
    const s = face.surface
    const [p, a]: [Vec3, Vec3] | [null, null] =
      s.kind === 'cylinder' ? [[s.cylinder.px, s.cylinder.py, s.cylinder.pz], [s.cylinder.ax, s.cylinder.ay, s.cylinder.az]] : s.kind === 'cone' ? [s.cone.apex, s.cone.axis] : [null, null]
    const cuts = p && a ? windingCuts(positions, indices, across, found.faceOf, face, p, a) : null
    if (!cuts) {
      for (const t of face.triangles) pieceOf[t] = pieces.length
      pieces.push({ surface: s, triangles: face.triangles })
      continue
    }
    for (const list of cuts) {
      for (const t of list) pieceOf[t] = pieces.length
      pieces.push({ surface: s, triangles: Uint32Array.from(list).sort() })
    }
  }
  return { pieceOf, pieces }
}

/** A winding face's triangles in pieces by the angle followed on over them,
 *  or null for a face that need not be cut: under a turn long, or closed. */
function windingCuts(positions: Float32Array, indices: Uint32Array, across: Int32Array, faceOf: Int32Array, face: FoundFace, p: Vec3, a: Vec3): number[][] | null {
  const [u, v] = frame(a)
  const angleOf = (t: number): number => {
    let x = 0, y = 0
    for (let c = 0; c < 3; c++) {
      const q = 3 * indices[3 * t + c]
      const d = [positions[q] - p[0], positions[q + 1] - p[1], positions[q + 2] - p[2]]
      x += d[0] * u[0] + d[1] * u[1] + d[2] * u[2]
      y += d[0] * v[0] + d[1] * v[1] + d[2] * v[2]
    }
    return Math.atan2(y, x)
  }
  const TURN = 2 * Math.PI
  const angle = new Map<number, number>()
  const start = face.triangles[0]
  angle.set(start, angleOf(start))
  const queue = [start]
  let lo = angle.get(start)!, hi = lo
  for (let i = 0; i < queue.length; i++) {
    const t = queue[i]
    const from = angle.get(t)!
    for (let k = 0; k < 3; k++) {
      const o = across[3 * t + k]
      if (o < 0) continue
      const w = Math.floor(o / 3)
      if (faceOf[w] !== face.id) continue
      const raw = angleOf(w)
      const on = raw + TURN * Math.round((from - raw) / TURN)
      const had = angle.get(w)
      if (had !== undefined) {
        // Back at a triangle a turn on: the face closes round the axis.
        if (Math.abs(had - on) > Math.PI) return null
        continue
      }
      angle.set(w, on)
      lo = Math.min(lo, on)
      hi = Math.max(hi, on)
      queue.push(w)
    }
  }
  if (hi - lo < 0.95 * TURN || angle.size < face.triangles.length) return null
  const n = Math.ceil((hi - lo) / PIECE)
  const out: number[][] = Array.from({ length: n }, () => [])
  for (const [t, at] of angle) out[Math.min(n - 1, Math.floor(((at - lo) / (hi - lo)) * n))].push(t)
  return out.filter((l) => l.length > 0)
}

/** A loop's size: the diagonal of the box round its vertices. */
function loopSize(positions: Float32Array, loop: Run[]): number {
  const b = boxOf(positions, loop.flatMap((r) => r.verts))
  return Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2])
}

/** How close a curve is laid to the points of an edge, as a share of the
 *  part's size: a hundredth of a micrometre on a hand's width. */
const CURVE_SHARE = 1e-7
const LOOSEST_CURVE = 1e-6
/** The sewing's reaches tried, the least first, as many curves' closeness and
 *  up to the last as a share of the part: two faces a micrometre apart are
 *  two faces, and a file rounded to a few still closes. */
const REACHES = [10, 30, 100, 300, 1e3, 3e3, 1e4]
/** How far a trimmed face's area may be from its triangles', as a share of
 *  it, past what lies between its edges and their chords: a round's own are
 *  larger than its facets. One further off is trimmed the wrong way round, or
 *  folds over itself. */
const AREA_SHARE = 0.05

/** How many times the faces that would not close are kept as triangles and
 *  the sewing tried anew, and the seconds after which it is not. */
const MOST_ROUNDS = 6
const MOST_SECONDS = 45

/** How far a face's corners may lie off its surface for it to be cut out there,
 *  as a share of the part: one put on a surface by hand may lie anywhere. */
const MOST_OFF = 1e-3

/** Where the seam of a round is tried, in radians from the far side of the
 *  face's middle. */
const SEAM_TURNS = [0, 0.7, -0.7, 1.9, -1.9]
const hasSeam = (s: Surface) => s.kind === 'cylinder' || s.kind === 'cone' || s.kind === 'sphere' || s.kind === 'torus'

/** The most triangles the mesh is looked at beside for running through itself,
 *  and the share of its area they must have for that to be more than its
 *  corners' rounding. */
const MOST_BESIDE = 20_000
const THROUGH_SHARE = 1e-5

/**
 * Whether the mesh runs through itself: a hair in front of its triangles and a
 * hair behind, some place is inside it twice over, or in a mesh that holds
 * something on the whole, inside it the wrong way round. The kernel does not
 * hold a solid's faces against each other, and would call it valid.
 */
function runsThrough(positions: Float32Array, indices: Uint32Array, hair: number, oneShell: boolean): boolean {
  const winding = new WindingTree(positions, indices)
  const normals = triangleNormals(positions, indices)
  const way = meshVolume(positions, indices) < 0 ? -1 : 1
  const n = indices.length / 3
  const every = Math.ceil(n / MOST_BESIDE)
  let all = 0, twice = 0
  for (let t = 0; t < n; t += every) {
    const [a, b, c] = [3 * indices[3 * t], 3 * indices[3 * t + 1], 3 * indices[3 * t + 2]]
    const u = [0, 1, 2].map((i) => positions[b + i] - positions[a + i]), v = [0, 1, 2].map((i) => positions[c + i] - positions[a + i])
    const area = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2
    if (!(area > 0)) continue
    all += area
    const [x, y, z] = [0, 1, 2].map((i) => (positions[a + i] + positions[b + i] + positions[c + i]) / 3)
    const wrong = [hair, -hair].some((h) => {
      const w = way * winding.at(x + h * normals[3 * t], y + h * normals[3 * t + 1], z + h * normals[3 * t + 2])
      return Math.abs(w) > 1.5 || (oneShell && w < -0.5)
    })
    if (wrong) twice += area
  }
  return twice > THROUGH_SHARE * all
}

/** How many edges of a mesh more than two triangles meet at, those of no size
 *  aside: the pole of a ball is exported as such. */
function crowdedEdges(indices: Uint32Array): number {
  const uses = new Map<number, number>()
  for (let i = 0; i < indices.length; i++) {
    const t = i - (i % 3)
    if (indices[t] === indices[t + 1] || indices[t + 1] === indices[t + 2] || indices[t + 2] === indices[t]) continue
    const a = indices[i], b = indices[i % 3 === 2 ? i - 2 : i + 1]
    const key = Math.min(a, b) * 2 ** 26 + Math.max(a, b)
    uses.set(key, (uses.get(key) ?? 0) + 1)
  }
  let n = 0
  for (const u of uses.values()) if (u > 2) n++
  return n
}

/** How many edges of a shape have a face on one side only: 0 where it is
 *  closed. A seam has its one face on both; the pole of a ball and the tip of
 *  a cone are edges of no length, of one face alone. */
export function openEdges(k: EdgeReader, shape: number): number {
  return openEdgesOf(k, shape).length
}
type EdgeReader = Pick<SolidKernel, 'getSubShapes' | 'iterShapes' | 'subShapesIndexed' | 'getLength' | 'release'>

function openEdgesOf(k: EdgeReader, shape: number): number[] {
  const all = k.getSubShapes(shape, 'edge')
  const uses = new Uint32Array(all.length)
  for (const wire of k.getSubShapes(shape, 'wire')) {
    for (const e of k.iterShapes(wire)) {
      uses[k.subShapesIndexed(shape, e, 'edge')[0]]++
      k.release(e)
    }
  }
  return all.filter((e, i) => uses[i] !== 2 && !(uses[i] === 1 && k.getLength(e) < 1e-9))
}

/** The most surfaces the box round the part is cut by. */
const MAX_CUT_SURFACES = 80

/** A run as both of its faces take it, for the same points: from its end of
 *  the lower number, and whether that is against the way it is given. */
function oneWay({ verts, closed }: Run): { verts: number[]; back: boolean } {
  const n = verts.length
  if (!closed) {
    const back = verts[0] > verts[n - 1]
    return { verts: back ? [...verts].reverse() : verts, back }
  }
  const from = verts.indexOf(Math.min(...verts))
  const back = verts[(from + 1) % n] > verts[(from + n - 1) % n]
  return { verts: verts.map((_, i) => verts[(from + (back ? n - i : i)) % n]), back }
}

interface Sewn {
  solid: number
  /** The faces the kernel would not trim, kept as their triangles. */
  kept: number[]
  /** The triangles kept in all. */
  facets: number
  /** The slits' area at their edges, mm². */
  slits: number
  /** What the mesh holds, its hollows taken off, whichever way each of its
   *  shells is wound. */
  meshVolume: number
}

/** The faces trimmed on their surfaces and sewn into a solid, each shell of
 *  them of the volume it has in the mesh; null when the kernel would not, or
 *  why it cannot be. */
function sewnSolid(k: SolidKernel, positions: Float32Array, indices: Uint32Array, found: FaceFinding, reach: number, size: number, own: number[]): Sewn | Message | null {
  const started = performance.now()
  const { pieceOf, pieces } = trimmedPieces(positions, indices, found)
  const borders = faceBorders(indices, pieceOf, pieces.length)
  const tol = found.tolerance
  const close = CURVE_SHARE * size
  const areaOf = (t: number) => {
    const [a, b, c] = [3 * indices[3 * t], 3 * indices[3 * t + 1], 3 * indices[3 * t + 2]]
    const u = [0, 1, 2].map((i) => positions[b + i] - positions[a + i]), v = [0, 1, 2].map((i) => positions[c + i] - positions[a + i])
    return Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2
  }
  /** A strip's width: its area over half its border. */
  const widthOf = (f: number): number => {
    let area = 0, border = 0
    for (const t of pieces[f].triangles) area += areaOf(t)
    for (const loop of borders[f]) {
      for (const { verts, closed } of loop) {
        for (let i = closed ? 0 : 1; i < verts.length; i++) {
          const a = 3 * verts[i], b = 3 * verts[(i + verts.length - 1) % verts.length]
          border += Math.hypot(positions[a] - positions[b], positions[a + 1] - positions[b + 1], positions[a + 2] - positions[b + 2])
        }
      }
    }
    return (2 * area) / border
  }
  /** A curve on a face's surface through the points given, as close to them as
   *  the kernel can lay it: on a spline surface, a thread's flank, it finds no
   *  way as close as on the others. */
  const curveOn = (base: number, points: Vec3[], closed: boolean): number => {
    for (let within = close; ; within *= 10) {
      try {
        return k.edgeOnSurface(base, points.map(xyz), within, closed)
      } catch (e) {
        if (within > LOOSEST_CURVE * size) throw e
      }
    }
  }
  // Which faces are kept as the mesh has them: the freeform ones, and each
  // the kernel will not trim.
  const asMesh = pieces.map((p) => p.surface.kind === 'freeform')
  const kept = new Set<number>()
  const areas = pieces.map((p) => p.triangles.reduce((a, t) => a + areaOf(t), 0))
  let meshed = pieces.reduce((n, p, i) => n + (asMesh[i] ? p.triangles.length : 0), 0)
  const keep = (some: Iterable<number>): boolean => {
    for (const f of some) {
      asMesh[f] = true
      meshed += pieces[f].triangles.length
      kept.add(found.faceOf[pieces[f].triangles[0]])
    }
    return meshed <= MAX_FREEFORM_FACETS
  }

  // The shells the mesh is made of, each a body or a hollow in one.
  const shellOf = pieces.map((_, i) => i)
  const rootOf = (i: number): number => (shellOf[i] === i ? i : (shellOf[i] = rootOf(shellOf[i])))
  borders.forEach((loops, i) => loops.flat().forEach((run) => run.other >= 0 && (shellOf[rootOf(run.other)] = rootOf(i))))
  const shells = new Map<number, { volume: number; chords: number; area: number; solid: number | null }>()
  pieces.forEach((p, i) => {
    const shell = shells.get(rootOf(i)) ?? shells.set(rootOf(i), { volume: 0, chords: 0, area: 0, solid: null }).get(rootOf(i))!
    shell.chords += chordVolume(positions, indices, [p])
    shell.area += areas[i]
    shell.volume += meshVolume(positions, Uint32Array.from([...p.triangles].flatMap((t) => [indices[3 * t], indices[3 * t + 1], indices[3 * t + 2]])))
  })

  // A sheet, closed on its back, is all face and no inside.
  if ([...shells.values()].some((s) => Math.abs(s.volume) <= 4 * tol * s.area)) return msg('stl2cad.solid.why.sheet')

  if (runsThrough(positions, indices, 4 * tol, shells.size === 1)) return msg('stl2cad.solid.why.overlap', { n: shells.size })

  for (let round = 0; ; ) {
    /** Each corner of the mesh on a border, moved onto the surfaces of all the
     *  faces that meet there, which the file's rounding left it a hair off. */
    const moved = new Map<number, Vec3>()
    const around = new Map<number, Set<number>>()
    borders.forEach((loops, f) => loops.forEach((loop) => loop.forEach((run) => run.verts.forEach((v) => (around.get(v) ?? around.set(v, new Set()).get(v)!).add(f)))))
    const at = (v: number): Vec3 => {
      const had = moved.get(v)
      if (had) return had
      const p: Vec3 = [positions[3 * v], positions[3 * v + 1], positions[3 * v + 2]]
      const faces = [...(around.get(v) ?? [])]
      const to = faces.some((f) => asMesh[f]) ? p : meeting(faces.map((f) => pieces[f].surface), p, 4 * tol)
      moved.set(v, to)
      return to
    }
    // How far the borders of the faces kept, straight from corner to corner,
    // lie off the edges of the faces beside them.
    let sag = 0
    let slits = 0
    const sides: number[] = []
    const faces: number[] = []
    /** Each face's shell. */
    const shellAt: number[] = []
    /** How wide the trimmed faces are, by their place in the list. */
    const widths: number[] = []
    /** How wide the faces are whose edges cross each other, by their place in
     *  the list: strips narrower than the file's rounding, mostly. */
    const crossed: number[] = []
    let facets = 0
    const resisted: number[] = []
    for (const [i, face] of pieces.entries()) {
      if (asMesh[i]) {
        for (const t of face.triangles) {
          const [a, b, c] = [0, 1, 2].map((j) => at(indices[3 * t + j]))
          for (const [p, q] of [[a, b], [b, c], [c, a]]) sides.push(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]))
          const f = k.buildTriFace(xyz(a), xyz(b), xyz(c))
          own.push(f)
          shellAt.push(rootOf(i))
          faces.push(f)
        }
        facets += face.triangles.length
        continue
      }
      let slit = 0
      const made = (turn: number): number | null => {
        slit = 0
        const loops = borders[i]
        if (loops.length === 0) return null
        let bulge = 0
        const verts = new Set<number>()
        let area = 0
        const middle: Vec3 = [0, 0, 0]
        for (const t of face.triangles) {
          const a = areaOf(t)
          area += a
          for (let c = 0; c < 3; c++) {
            verts.add(indices[3 * t + c])
            for (let i = 0; i < 3; i++) middle[i] += (a / 3) * positions[3 * indices[3 * t + c] + i]
          }
        }
        const box = grown(boxOf(positions, verts), reach)
        const base = toolFace(k, { surface: face.surface, box, middle: [middle[0] / area, middle[1] / area, middle[2] / area], turn }, own)
        if (base === null) return null
        const wires = loops
          .map((loop) => ({ loop, size: loopSize(positions, loop) }))
          .sort((a, b) => b.size - a.size)
          .map(({ loop }) => {
            const edges = loop.flatMap((run) => {
              if (run.other < 0 || !asMesh[run.other]) {
                const beside = run.other < 0 ? face.surface : pieces[run.other].surface
                const { verts, back } = oneWay(run)
                const edge = edgePoints(face.surface, beside, verts.map(at), run.closed, 10 * tol)
                bulge += edge.bulge
                const curves = back ? edge.curves.map((c) => [...c].reverse()).reverse() : edge.curves
                return curves.map((c) => curveOn(base, c, edge.closed))
              }
              // One edge for each side of a triangle, to be sewn to it.
              const round = run.closed ? [...run.verts, run.verts[0]] : run.verts
              return round.slice(1).map((v, j) => {
                const a = at(round[j]), b = at(v)
                const off = surfaceDistance(face.surface, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2)
                sag = Math.max(sag, off)
                slit += (2 / 3) * off * Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
                return curveOn(base, [a, b], false)
              })
            })
            own.push(...edges)
            const wire = k.makeWire(edges)
            own.push(wire)
            return wire
          })
        let trimmed = k.makeFaceOnSurface(base, wires[0])
        own.push(trimmed)
        if (wires.length > 1) {
          trimmed = k.addHolesInFace(trimmed, wires.slice(1))
          own.push(trimmed)
        }
        trimmed = k.healFace(trimmed, Math.max(close, Math.min(tol, 1e-4)))
        own.push(trimmed)
        // A sliver between two arcs is mostly what lies past their chords.
        const right = (f: number) => Math.abs(Math.abs(k.getSurfaceArea(f)) - area) <= AREA_SHARE * area + bulge + tol * size
        if (right(trimmed)) return trimmed
        // Two lines round a tube bound a ring of it either way, and the
        // kernel took the other.
        const rest = k.cut(base, trimmed)
        own.push(rest)
        const ring = k.getSubShapes(rest, 'face')
        own.push(...ring)
        return ring.length === 1 && right(ring[0]) ? ring[0] : null
      }
      let f: number | null = null
      // A ring crosses the seam wherever that is, and the kernel loses its way
      // where it does so close to a corner of the ring.
      const lies = maxDistance(face.surface, positions, [...face.triangles].flatMap((t) => [indices[3 * t], indices[3 * t + 1], indices[3 * t + 2]])) <= MOST_OFF * size
      for (const turn of !lies ? [] : hasSeam(face.surface) ? SEAM_TURNS : [0]) {
        try {
          f = made(turn)
        } catch {
          // Tried again, or kept as its triangles, below.
        }
        if (f !== null) break
      }
      if (f === null) {
        resisted.push(i)
        continue
      }
      slits += slit
      widths[faces.length] = widthOf(i)
      if (!k.isValid(f)) crossed[faces.length] = widths[faces.length]
      shellAt.push(rootOf(i))
      faces.push(f)
    }
    if (resisted.length > 0) {
      if (!keep(resisted)) return null
      continue
    }
    // Edges are not told apart within the sewing's reach: near the triangles'
    // own size every one is tried against every other, for minutes, and what
    // comes of it is no part. A border so far off is on a wrong surface.
    if (facets > FEW_FACETS && sag > MOST_SAG * sides.sort((a, b) => a - b)[sides.length >> 1]) return null
    /** Of the faces that came out of the sewing with their edges crossed, those
     *  narrower than its reach, by where they lie. */
    const folded = (shell: number, solid: number, wide: number): number[] => {
      const bad = k.getSubShapes(solid, 'face').filter((f) => !k.isValid(f)).map((f) => k.getBoundingBox(f))
      return faces.flatMap((f, i) => {
        if (shellAt[i] !== shell || crossed[i] <= wide / 2 || !(widths[i] <= wide / 2)) return []
        const box = k.getBoundingBox(f)
        return bad.some((b) => (Object.keys(b) as (keyof typeof b)[]).every((c) => Math.abs(b[c] - box[c]) <= 2 * wide)) ? [i] : []
      })
    }
    /** Where the shell that came nearest to closing was wrong: its open edges,
     *  or the faces of it that cross themselves. */
    type Left = { at: { box: ReturnType<SolidKernel['getBoundingBox']>; length: number }[]; wide: number }
    /** One shell sewn shut, its volume over nought; or where it was not. */
    const shut = (shell: number, holds: number, slack: number): number | Left | null => {
      let left: Left | null = null
      for (const wide of REACHES.map((r) => r * close).filter((r) => r > 1.5 * sag).concat(sag > 0 ? 1.5 * sag : []).sort((a, b) => a - b)) {
        let solid = 0
        try {
          // Of a strip whose edges cross each other within the reach nothing is
          // left: the faces beside it are sewn to each other.
          const sew = () => {
            solid = k.sewAndSolidify(faces.filter((_, i) => shellAt[i] === shell && !(crossed[i] <= wide / 2)), wide)
            own.push(solid)
            if (k.isValid(solid)) return true
            solid = k.fixShape(solid)
            own.push(solid)
            return k.isValid(solid)
          }
          if (!sew()) {
            const more = folded(shell, solid, wide)
            if (more.length === 0) {
              const bad = k.getSubShapes(solid, 'face').filter((f) => !k.isValid(f))
              if (bad.length > 0 && (!left || bad.length < left.at.length)) left = { at: bad.map((f) => ({ box: k.getBoundingBox(f), length: 0 })), wide }
              continue
            }
            for (const i of more) crossed[i] = widths[i]
            if (!sew()) continue
          }
          const open = openEdgesOf(k, solid)
          if (open.length > 0) {
            if (!left || open.length < left.at.length) left = { at: open.map((e) => ({ box: k.getBoundingBox(e), length: k.getLength(e) })), wide }
            continue
          }
          if (k.getSubShapes(solid, 'solid').length === 0) continue
          const volume = k.getVolume(solid)
          // A shell sewn shut round the wrong side, or with a face lost, is no
          // match for the mesh.
          if (!(Math.abs(Math.abs(volume) - holds) <= slack)) continue
          if (volume < 0) {
            solid = k.reverseShape(solid)
            own.push(solid)
          }
          return solid
        } catch {
          // The next reach is tried.
        }
      }
      return left
    }
    const open: Left[] = []
    for (const [shell, s] of shells) {
      if (s.solid !== null) continue
      const got = shut(shell, Math.abs(s.volume), slackOf(Math.abs(s.volume), s.chords))
      if (got === null) return null
      if (typeof got === 'number') s.solid = got
      else open.push(got)
    }
    if (open.length === 0) {
      const all = put(k, [...shells.values()].map((s) => ({ solid: s.solid!, volume: s.volume })), own)
      return 'solid' in all ? { ...all, kept: [...kept].sort((a, b) => a - b), facets, slits } : all
    }
    // The faces there are kept as their triangles, whose edges are the
    // mesh's own and meet: of those that run along it the smallest first, the
    // rest if that was not enough.
    if (++round > MOST_ROUNDS || performance.now() - started > 1000 * MOST_SECONDS) return null
    const stuck = new Set<number>()
    for (const { box, length, near } of open.flatMap(({ at, wide }) => at.map((e) => ({ ...e, near: wide + 4 * tol })))) {
      const lies = (v: number) => (['x', 'y', 'z'] as const).every((c, j) => positions[3 * v + j] >= box[`${c}min`] - near && positions[3 * v + j] <= box[`${c}max`] + near)
      let least = -1
      borders.forEach((loops, f) => {
        if (asMesh[f] || (least >= 0 && areas[least] <= areas[f])) return
        let along = 0
        for (const { verts, closed } of loops.flat()) {
          for (let i = closed ? 0 : 1; i < verts.length; i++) {
            const a = verts[i], b = verts[(i + verts.length - 1) % verts.length]
            if (lies(a) && lies(b)) along += Math.hypot(positions[3 * a] - positions[3 * b], positions[3 * a + 1] - positions[3 * b + 1], positions[3 * a + 2] - positions[3 * b + 2])
          }
        }
        if (along > length / 2) least = f
      })
      if (least >= 0) stuck.add(least)
    }
    if (stuck.size === 0 || !keep(stuck)) return null
  }
}

/**
 * The shells put together, the largest first: one inside a body and wound the
 * other way is a hollow of it, one clear of the others a body of its own,
 * whichever way it is wound. Two that run through each other are no solid.
 */
function put(k: SolidKernel, shells: { solid: number; volume: number }[], own: number[]): { solid: number; meshVolume: number } | Message {
  if (shells.length === 1) return { solid: shells[0].solid, meshVolume: Math.abs(shells[0].volume) }
  const share = 1e-6
  const bodies: { solid: number; holds: number; outward: boolean }[] = []
  let meshVolume = 0
  const apart = (a: number, b: number) => {
    const p = k.getBoundingBox(a), q = k.getBoundingBox(b)
    return p.xmax < q.xmin || q.xmax < p.xmin || p.ymax < q.ymin || q.ymax < p.ymin || p.zmax < q.zmin || q.zmax < p.zmin
  }
  for (const { solid, volume } of shells.sort((a, b) => Math.abs(b.volume) - Math.abs(a.volume))) {
    const holds = Math.abs(k.getVolume(solid))
    let hollow = false
    for (const body of bodies) {
      if (apart(body.solid, solid)) continue
      const both = k.common(body.solid, solid)
      own.push(both)
      const shared = Math.abs(k.getVolume(both))
      if (shared <= share * holds) continue
      if (body.outward === volume > 0 || shared < (1 - share) * holds) return msg('stl2cad.solid.why.overlap', { n: shells.length })
      body.solid = k.cut(body.solid, solid)
      own.push(body.solid)
      body.holds -= holds
      if (!k.isValid(body.solid) || Math.abs(Math.abs(k.getVolume(body.solid)) - body.holds) > share * holds) return msg('stl2cad.solid.why.overlap', { n: shells.length })
      hollow = true
      break
    }
    meshVolume += (hollow ? -1 : 1) * Math.abs(volume)
    if (!hollow) bodies.push({ solid, holds, outward: volume > 0 })
  }
  if (bodies.length === 1) return { solid: bodies[0].solid, meshVolume }
  const solid = k.makeCompound(bodies.map((b) => b.solid))
  own.push(solid)
  return { solid, meshVolume }
}

/**
 * Build the solid the faces bound. `positions` and `indices` are the mesh
 * the faces were found on; the faces' surfaces are what the solid is made of.
 */
export function buildSolid(k: SolidKernel, positions: Float32Array, indices: Uint32Array, found: FaceFinding, opts: SolidOptions = {}): SolidResult {
  const started = performance.now()
  const surfaces = Object.fromEntries(SURFACE_KINDS.map((kind) => [kind, 0])) as Record<SurfaceKind, number>
  const report: SolidReport = {
    ok: false,
    route: null,
    why: null,
    surfaces,
    faces: {},
    facets: 0,
    kept: [],
    cells: 0,
    cellsInside: 0,
    valid: false,
    closed: false,
    volume: 0,
    meshVolume: Math.abs(meshVolume(positions, indices)),
    open: 0,
    solids: 0,
    seconds: 0,
  }
  const done = (why: Message | null, shape: number | null): SolidResult => {
    report.why = why
    report.ok = why === null && shape !== null
    report.seconds = (performance.now() - started) / 1000
    return { report, shape }
  }
  const freeform = found.faces.filter((f: FoundFace) => f.surface.kind === 'freeform')
  const facets = freeform.reduce((n, f) => n + f.triangles.length, 0)
  if (facets > MAX_FREEFORM_FACETS) {
    return done(msg('stl2cad.solid.why.freeform', { n: facets, most: MAX_FREEFORM_FACETS }), null)
  }
  if (found.faces.length === 0) return done(msg('stl2cad.solid.why.none'), null)
  const loose = looseTriangles(indices, triangleNormals(positions, indices), found.faceOf)
  if (loose > 0) return done(msg('stl2cad.solid.why.loose', { n: loose }), null)

  const all = boxOf(positions, indices)
  const size = Math.hypot(all.max[0] - all.min[0], all.max[1] - all.min[1], all.max[2] - all.min[2])
  // For the cut, a surface reaches past its face's vertices far enough to
  // meet its neighbours' surfaces beyond any chord of a round the mesh cut
  // short.
  const reach = Math.min(Math.max(size * 0.02, longestEdge(positions, indices) * 0.5), size * 0.25)
  const tools = toolsOf(found, positions, indices, reach, size)
  for (const t of tools) surfaces[t.surface.kind]++

  const chords = chordVolume(positions, indices, found.faces)
  const likeMesh = (volume: number) => report.meshVolume > 0 && Math.abs(volume - report.meshVolume) <= slackOf(report.meshVolume, chords)

  const own: number[] = []
  const releaseOwn = () => {
    for (const s of own) k.release(s)
    own.length = 0
  }
  /** The solid's figures, and the solid handed out of the handles released. */
  const finish = (solid: number, route: 'sewn' | 'cut'): SolidResult => {
    report.route = route
    report.valid = k.isValid(solid)
    report.volume = Math.abs(k.getVolume(solid))
    report.solids = k.getSubShapes(solid, 'solid').length
    report.closed = report.valid && report.solids >= 1
    report.faces = facesByKind(k, solid)
    const at = own.indexOf(solid)
    if (at >= 0) own.splice(at, 1)
    return done(null, solid)
  }
  try {
    if (opts.route !== 'cut') opts.onStep?.(msg('stl2cad.progress.sew', { n: found.faces.length }))
    if (opts.route !== 'cut') try {
      const sewn = sewnSolid(k, positions, indices, found, reach, size, own)
      if (sewn !== null && 'key' in sewn) return done(sewn, null)
      if (sewn !== null) {
        report.meshVolume = sewn.meshVolume
        // The kernel adds a volume up in cones from the origin to the faces:
        // what a slit leaves out goes by how far from there it is.
        report.open = (sewn.slits * Math.max(...corners(all).map((c) => Math.hypot(...c)))) / 3
        report.kept = sewn.kept
        report.facets = sewn.facets
        return finish(sewn.solid, 'sewn')
      }
    } catch {
      // The cut is tried instead.
    }
    releaseOwn()
    // No solid's edge has more than two faces: the mesh runs into itself.
    const crowded = crowdedEdges(indices)
    if (crowded > 0) return done(msg('stl2cad.solid.why.edges', { n: crowded }), null)
    if (facets > 0) return done(msg('stl2cad.solid.why.facets', { n: facets }), null)
    // The kernel splits the box by all the surfaces at once: past so many it
    // is at it for minutes, and what comes of it is seldom a part.
    if (opts.route === 'sewn' || tools.length > MAX_CUT_SURFACES) return done(msg('stl2cad.solid.why.sew'), null)
    opts.onStep?.(msg('stl2cad.progress.cut', { n: tools.length }))
    const box = grown(all, reach * 2)
    const boxShape = k.makeBoxFromCorners(xyz(box.min), xyz(box.max))
    own.push(boxShape)
    const faces: number[] = []
    for (const t of tools) {
      const f = toolFace(k, t, own)
      if (f !== null) faces.push(f)
    }
    const pieces = k.split(boxShape, faces)
    own.push(pieces)
    const cells = k.getSubShapes(pieces, 'solid')
    own.push(...cells)
    report.cells = cells.length
    if (opts.maxCells !== undefined && cells.length > opts.maxCells) {
      return done(msg('stl2cad.solid.why.many', { cells: cells.length, most: opts.maxCells }), null)
    }
    opts.onStep?.(msg('stl2cad.progress.sort', { n: cells.length }))
    const winding = new WindingTree(positions, indices)
    const inside: number[] = []
    for (const cell of cells) {
      const p = pointInside(k, cell, size)
      if (!p) continue
      if (winding.at(p[0], p[1], p[2]) > 0.5) inside.push(cell)
    }
    report.cellsInside = inside.length
    if (inside.length === 0) return done(msg('stl2cad.solid.why.outside'), null)
    opts.onStep?.(msg('stl2cad.progress.join', { n: inside.length }))
    let solid = inside.length === 1 ? inside[0] : k.fuseAll(inside)
    if (inside.length > 1) own.push(solid)
    solid = k.unifySameDomain(solid)
    own.push(solid)
    if (!k.isValid(solid)) {
      solid = k.fixShape(solid)
      own.push(solid)
      // Nor is a solid with faces that cross each other the part.
      if (!k.isValid(solid)) return done(msg('stl2cad.solid.why.invalid'), null)
    }
    // Surfaces that did not cut the space leave the box round the part, a
    // closed and valid solid that is not the part.
    report.volume = Math.abs(k.getVolume(solid))
    if (!likeMesh(report.volume)) {
      return done(msg('stl2cad.solid.why.volume', { percent: Math.round((100 * report.volume) / report.meshVolume) }), null)
    }
    return finish(solid, 'cut')
  } catch (e) {
    return done(msg('stl2cad.solid.why.kernel', { reason: e instanceof Error ? e.message : String(e) }), null)
  } finally {
    releaseOwn()
  }
}

/** A shape's faces counted per surface kind, as the kernel reads them. */
export function facesByKind(k: SolidKernel, shape: number): Record<string, number> {
  const kinds: Record<string, number> = {}
  for (const f of k.getSubShapes(shape, 'face')) {
    const kind = k.surfaceType(f)
    kinds[kind] = (kinds[kind] ?? 0) + 1
    k.release(f)
  }
  return kinds
}

/** The solid as STEP text, in millimetres. */
export function solidStep(k: SolidKernel, shape: number): string {
  return k.exportStep(shape, { unit: 'mm', schema: 'AP214' }) // units-ok: the STEP file's unit, not text on screen
}
