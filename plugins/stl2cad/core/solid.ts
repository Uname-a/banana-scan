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
import { looseTriangles } from './edit'
import type { FaceFinding, FoundFace } from './faces'
import { helicoidPoint, type Helicoid } from './helicoid'
import { SURFACE_KINDS, sameSurface, surfaceDistance, type Surface, type SurfaceKind } from './surfaces'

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
  getSubShapes(shape: number, type: 'face' | 'solid' | 'shell' | 'edge'): number[]
  surfaceType(face: number): string
  split(shape: number, tools: number[]): number
  fuseAll(shapes: number[]): number
  unifySameDomain(shape: number): number
  isValid(shape: number): boolean
  getVolume(shape: number): number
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
  /** How many of its planes are triangles of freeform faces, kept as the
   *  mesh has them. */
  facets: number
  cells: number
  cellsInside: number
  valid: boolean
  closed: boolean
  volume: number
  meshVolume: number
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
 *  of the face beside it, as a share of its triangles' middling side. */
const MOST_SAG = 0.1

/** The most a solid's volume may differ from the mesh's, as a share, beyond
 *  what the mesh's chords cut off its rounds; and how much of that is allowed
 *  for, measured at the triangles' middles. */
const VOLUME_SHARE = 0.005
const CHORD_SLACK = 1.5

/** The volume between the triangles and the surfaces of their faces: next to
 *  nothing on a fine mesh, a fifth of a ball of the coarsest facets still
 *  read as smooth. */
function chordVolume(positions: Float32Array, indices: Uint32Array, found: FaceFinding): number {
  let v = 0
  for (const { surface, triangles } of found.faces) {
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

/** A right-handed frame whose z is `z`. */
function frame(z: Vec3): [Vec3, Vec3, Vec3] {
  const l = Math.hypot(z[0], z[1], z[2])
  const w: Vec3 = [z[0] / l, z[1] / l, z[2] / l]
  const a: Vec3 = Math.abs(w[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]
  const d = a[0] * w[0] + a[1] * w[1] + a[2] * w[2]
  let u: Vec3 = [a[0] - d * w[0], a[1] - d * w[1], a[2] - d * w[2]]
  const ul = Math.hypot(u[0], u[1], u[2])
  u = [u[0] / ul, u[1] / ul, u[2] / ul]
  const v: Vec3 = [w[1] * u[2] - w[2] * u[1], w[2] * u[0] - w[0] * u[2], w[0] * u[1] - w[1] * u[0]]
  return [u, v, w]
}

/** The 3×4 row-major matrix that takes the kernel's z-axis primitive at the
 *  origin onto the frame at `origin`. */
function placing(origin: Vec3, axis: Vec3): number[] {
  const [u, v, w] = frame(axis)
  return [u[0], v[0], w[0], origin[0], u[1], v[1], w[1], origin[1], u[2], v[2], w[2], origin[2]]
}

/** A surface the box is cut by, with the region it must reach over. */
interface Tool {
  surface: Surface
  box: Box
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
      return lateral(k.transform(prim, placing(base, axis)), 'cylinder')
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
      return lateral(k.transform(prim, placing(base, c.axis)), 'cone')
    }
    case 'sphere': {
      const c = s.sphere
      const prim = k.makeSphere(c.r)
      own.push(prim)
      return lateral(k.translate(prim, c.cx, c.cy, c.cz), 'sphere')
    }
    case 'torus': {
      const c = s.torus
      const prim = k.makeTorus(c.R, c.r)
      own.push(prim)
      return lateral(k.transform(prim, placing([c.cx, c.cy, c.cz], [c.ax, c.ay, c.az])), 'torus')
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

/** The faces trimmed on their surfaces and sewn into a solid; null when the
 *  kernel would not. */
function sewnSolid(
  k: SolidKernel,
  positions: Float32Array,
  indices: Uint32Array,
  found: FaceFinding,
  reach: number,
  own: number[],
): number | null {
  // How far the borders of the freeform faces, straight from vertex to
  // vertex, lie off the edges of the faces beside them.
  let sag = 0
  const sides: number[] = []
  const sideOf = (a: number, b: number) => Math.hypot(positions[3 * a] - positions[3 * b], positions[3 * a + 1] - positions[3 * b + 1], positions[3 * a + 2] - positions[3 * b + 2])
  const { pieceOf, pieces } = trimmedPieces(positions, indices, found)
  const borders = faceBorders(indices, pieceOf, pieces.length)
  const at = (v: number): XYZ => ({ x: positions[3 * v], y: positions[3 * v + 1], z: positions[3 * v + 2] })
  const tol = found.tolerance
  const faces: number[] = []
  for (const [i, face] of pieces.entries()) {
    if (face.surface.kind === 'freeform') {
      for (const t of face.triangles) {
        for (let c = 0; c < 3; c++) sides.push(sideOf(indices[3 * t + c], indices[3 * t + ((c + 1) % 3)]))
        const f = k.buildTriFace(at(indices[3 * t]), at(indices[3 * t + 1]), at(indices[3 * t + 2]))
        own.push(f)
        faces.push(f)
      }
      continue
    }
    const loops = borders[i]
    if (loops.length === 0) return null
    const verts = new Set<number>()
    for (const t of face.triangles) for (let c = 0; c < 3; c++) verts.add(indices[3 * t + c])
    const base = toolFace(k, { surface: face.surface, box: grown(boxOf(positions, verts), reach) }, own)
    if (base === null) return null
    const wires = loops
      .map((loop) => ({ loop, size: loopSize(positions, loop) }))
      .sort((a, b) => b.size - a.size)
      .map(({ loop }) => {
        const edges = loop.flatMap((run) => {
          if (run.other < 0 || pieces[run.other].surface.kind !== 'freeform') return [k.edgeOnSurface(base, run.verts.map(at), tol, run.closed)]
          // One edge for each side of a triangle, to be sewn to it.
          const round = run.closed ? [...run.verts, run.verts[0]] : run.verts
          return round.slice(1).map((v, j) => {
            const a = at(round[j]), b = at(v)
            sag = Math.max(sag, surfaceDistance(face.surface, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2))
            return k.edgeOnSurface(base, [a, b], tol, false)
          })
        })
        own.push(...edges)
        const wire = k.makeWire(edges)
        own.push(wire)
        return wire
      })
    let made = k.makeFaceOnSurface(base, wires[0])
    own.push(made)
    if (wires.length > 1) {
      made = k.addHolesInFace(made, wires.slice(1))
      own.push(made)
    }
    made = k.healFace(made, tol)
    own.push(made)
    faces.push(made)
  }
  // Edges are not told apart within the sewing's reach: near the triangles'
  // own size every one is tried against every other, for minutes, and what
  // comes of it is no part. A border so far off is on a wrong surface.
  if (sides.length > 0 && sag > MOST_SAG * sides.sort((a, b) => a - b)[sides.length >> 1]) return null
  let solid = k.sewAndSolidify(faces, Math.max(tol * 10, 1e-4, sag * 1.5))
  own.push(solid)
  if (!k.isValid(solid)) {
    solid = k.fixShape(solid)
    own.push(solid)
  }
  if (!k.isValid(solid) || k.getSubShapes(solid, 'solid').length === 0) return null
  if (k.getVolume(solid) < 0) {
    solid = k.reverseShape(solid)
    own.push(solid)
  }
  return solid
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
    cells: 0,
    cellsInside: 0,
    valid: false,
    closed: false,
    volume: 0,
    meshVolume: Math.abs(meshVolume(positions, indices)),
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

  const slack = VOLUME_SHARE * report.meshVolume + CHORD_SLACK * chordVolume(positions, indices, found)
  const likeMesh = (volume: number) => report.meshVolume > 0 && Math.abs(volume - report.meshVolume) <= slack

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
    report.facets = facets
    const at = own.indexOf(solid)
    if (at >= 0) own.splice(at, 1)
    return done(null, solid)
  }
  try {
    if (opts.route !== 'cut') opts.onStep?.(msg('stl2cad.progress.sew', { n: found.faces.length }))
    if (opts.route !== 'cut') try {
      const sewn = sewnSolid(k, positions, indices, found, reach, own)
      if (sewn !== null) {
        const volume = Math.abs(k.getVolume(sewn))
        // A shell sewn shut round the wrong side, or with a face lost, is
        // no match for the mesh: the cut is tried instead.
        if (likeMesh(volume)) return finish(sewn, 'sewn')
      }
    } catch {
      // The cut is tried instead.
    }
    releaseOwn()
    if (facets > 0) return done(msg('stl2cad.solid.why.facets', { n: facets }), null)
    if (opts.route === 'sewn') return done(msg('stl2cad.solid.why.sew'), null)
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
