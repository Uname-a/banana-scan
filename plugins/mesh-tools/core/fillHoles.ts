// SPDX-License-Identifier: AGPL-3.0-only
// Holes in the scan closed with patches that carry the surface across them.
//
// A scanner leaves holes where it could not see: the bottom of a blind bore,
// the inside of a sharp corner, a shiny spot, the pin the part stood on. A
// slicer wants a closed mesh, and a hole in a face reads as missing material
// on every map. The method is the one most mesh tools use, after Liepa's
// "Filling holes in meshes" (2003), in three steps:
//
//   Triangulate — the rim is closed with triangles between its own vertices,
//      chosen over all the ways it can be done for the patch that bends least:
//      the largest angle between neighbouring triangles, the rim's triangles
//      on the scan included, as small as it can be, and of the patches that
//      share it the smallest in area. A dynamic program finds it exactly, in
//      the cube of the rim's length; a rim too long for that is laid flat
//      across the plane it lies nearest, as long as it does not cross itself
//      seen from there.
//   Refine — the patch is given points where its triangles are much larger
//      than the scan's around the rim, one in the middle of each, and its
//      edges are flipped towards well-shaped triangles, until it is as dense
//      as the surface it continues.
//   Fair — the new points are moved to make the patch smooth: Curved asks for
//      it to continue the surface's bending across the hole (a least-squares
//      bi-Laplacian that reaches one ring out onto the scan, so the patch
//      meets it at its slope); Tangent asks one order more (a tri-Laplacian
//      reaching two rings out, so it meets the scan at its slope and carries
//      its bending on — the closest to the ball or bore a hole was cut in);
//      Flat asks only for the tightest patch across the rim (a membrane),
//      which is flat wherever the rim is.
//
// A hole too large to fill well in one patch is bridged first (bridgeHole):
// a strip of triangles across it between two points of its rim, following
// the surface's slope at both ends, which leaves two smaller holes.
//
// A hole is judged by its size across — its rim's bounding box, the same
// measure an island is judged by — so a scan's own open border, which is as
// large as the part, is never taken for one. Every vertex of the scan stays
// where and what it was; the patches only add.

import { Vector2 } from 'three'
import { buildAdjacency } from '../../../src/core/geometry/adjacency'
import { orthoBasis, symmetricEigenN } from '../../../src/core/fit/linalg'
import type { Vec3 } from '../../../src/core/types'
import { MessageError, type Words } from '../../../src/i18n'
import { msg } from '../words'
import { round125 } from './reduce'
import { boundaryLoops, loopSize, type BoundaryLoop } from './boundary'
import { compactEdit, type EditedMesh } from './edit'
import { fillPlanarLoops, selfCrossing } from './planar'

export type FillMode = 'curved' | 'flat' | 'tangent'

/** The size under which a rim is a hole to fill: a twentieth of the part's
 *  diagonal, on the 1-2-5 steps — 10 mm for a part a hand's width across.
 *  Large enough for the holes a scanner leaves, a bore's bottom or a pin's
 *  footprint; well short of the opening a part scanned standing on its base
 *  leaves, which is as large as the part. */
export function defaultHoleSize(bboxDiagonal: number): number {
  return round125(bboxDiagonal * 0.05)
}

export interface HoleSurvey {
  /** Rims in the scan — holes, and open borders. */
  rims: number
  /** Of them, the ones smaller across than the size: the holes to fill. */
  holes: number
  /** Across the largest hole, and the smallest rim left open, mm. */
  largestHole: number | null
  smallestOpen: number | null
}

export interface HoleMarks {
  /** The holes' rims as line segments, six floats an edge, and the middle of
   *  each hole, three floats — where the viewport rings it. */
  holes: Float32Array
  centres: Float32Array
  /** The rims left open, as segments the same way. */
  open: Float32Array
}

/** The scan's rims, sorted into holes under `maxSize` and the rest. */
export function surveyHoles(
  positions: Float32Array,
  indices: Uint32Array,
  vertexCount: number,
  maxSize: number,
): { survey: HoleSurvey; marks: HoleMarks } {
  const { loops } = boundaryLoops(indices, vertexCount)
  const holeSegments: number[] = []
  const openSegments: number[] = []
  const centres: number[] = []
  let holes = 0
  let largestHole: number | null = null
  let smallestOpen: number | null = null
  for (const loop of loops) {
    const size = loopSize(positions, loop.vertices)
    const isHole = size < maxSize
    const out = isHole ? holeSegments : openSegments
    const n = loop.vertices.length
    for (let i = 0; i < n; i++) {
      const a = loop.vertices[i] * 3
      const b = loop.vertices[(i + 1) % n] * 3
      out.push(positions[a], positions[a + 1], positions[a + 2], positions[b], positions[b + 1], positions[b + 2])
    }
    if (isHole) {
      holes++
      centres.push(...loopMiddle(positions, loop.vertices))
      if (largestHole === null || size > largestHole) largestHole = size
    } else if (smallestOpen === null || size < smallestOpen) {
      smallestOpen = size
    }
  }
  return {
    survey: { rims: loops.length, holes, largestHole, smallestOpen },
    marks: {
      holes: new Float32Array(holeSegments),
      centres: new Float32Array(centres),
      open: new Float32Array(openSegments),
    },
  }
}

/** One rim of the mesh, as a caller is shown it before a fill: its number
 *  (1 up, in the order the mesh's open edges are walked — the same for the
 *  same mesh, so a fill can name it), its size, where it lies, and whether
 *  a fill at the size would close it. */
export interface RimInfo {
  number: number
  /** Edges round it, and its length round, mm. */
  edges: number
  perimeter: number
  /** The longest span across it, mm — what the size is held against — and
   *  its rough diameter, the perimeter over π, mm. */
  across: number
  diameter: number
  /** The mean of its vertices. */
  centre: Vec3
  /** Smaller across than the size: a hole Fill holes would close. */
  hole: boolean
}

/** Every rim of the mesh, numbered, with what a fill at `maxSize` would do
 *  with it. Nothing changes. */
export function listRims(positions: Float32Array, indices: Uint32Array, vertexCount: number, maxSize: number): RimInfo[] {
  const { loops } = boundaryLoops(indices, vertexCount)
  return loops.map((loop, i) => {
    const v = loop.vertices
    let perimeter = 0
    for (let k = 0; k < v.length; k++) {
      const a = v[k] * 3
      const b = v[(k + 1) % v.length] * 3
      perimeter += Math.hypot(positions[a] - positions[b], positions[a + 1] - positions[b + 1], positions[a + 2] - positions[b + 2])
    }
    const across = loopSize(positions, v)
    return { number: i + 1, edges: v.length, perimeter, across, diameter: perimeter / Math.PI, centre: loopMiddle(positions, v), hole: across < maxSize }
  })
}

/** The middle of a rim: the mean of its vertices — where the viewport rings
 *  a hole, and how a click on the ring finds it again. */
function loopMiddle(positions: Float32Array, loop: ArrayLike<number>): Vec3 {
  let cx = 0, cy = 0, cz = 0
  const n = loop.length
  for (let i = 0; i < n; i++) {
    const v = loop[i] * 3
    cx += positions[v]
    cy += positions[v + 1]
    cz += positions[v + 2]
  }
  return [cx / n, cy / n, cz / n]
}

export interface FillReport {
  /** Holes closed, and the triangles and points the patches took. */
  filled: number
  triangles: number
  vertices: number
  /** Holes under the size that could not be closed — a long rim that
   *  crosses itself seen from every side it could be laid flat from, or a
   *  rim whose every way across would join two of its vertices the scan
   *  already joins. */
  failed: number
  /** Rims past the size, left open. */
  left: number
}

/** Rims up to this many edges are triangulated by the exact search — the
 *  cube of it in time, a few hundred milliseconds at the most. */
const SEARCH_LIMIT = 500

/** A patch never takes more points than this — a runaway refinement of a
 *  hole far past anything the size would let through. */
const MAX_PATCH_POINTS = 250_000

/** Close every hole smaller across than `maxSize` — or, `at` given, only the
 *  one of them whose middle (as surveyHoles gives it) is nearest there; or,
 *  `numbers` given, the rims listRims numbers so, whatever their size. */
export function fillHoles(
  positions: Float32Array,
  indices: Uint32Array,
  vertexCount: number,
  maxSize: number,
  mode: FillMode,
  onProgress?: (text: Words) => void,
  at?: Vec3,
  numbers?: readonly number[],
): EditedMesh & { report: FillReport } {
  if (!(maxSize > 0)) throw new MessageError(msg('mesh.holes.error.size'))
  const { loops } = boundaryLoops(indices, vertexCount)
  let holes: BoundaryLoop[]
  if (numbers) {
    // Rims named by number come from an agent's call: its words, in English.
    if (numbers.length === 0) throw new Error('Name at least one rim to fill.')
    const picked = [...new Set(numbers)].sort((p, q) => p - q)
    for (const k of picked) {
      if (!Number.isInteger(k) || k < 1 || k > loops.length) {
        throw new Error(`The mesh has no rim ${k} — it has ${loops.length}, numbered from 1 (mesh.fill_holes_preview lists them).`)
      }
    }
    holes = picked.map((k) => loops[k - 1])
  } else holes = loops.filter((l) => loopSize(positions, l.vertices) < maxSize)
  if (holes.length === 0) throw new MessageError(msg('mesh.holes.error.none'))
  if (at && !numbers) {
    let best: BoundaryLoop | null = null
    let bestDistance = Infinity
    for (const loop of holes) {
      const [cx, cy, cz] = loopMiddle(positions, loop.vertices)
      const d = Math.hypot(cx - at[0], cy - at[1], cz - at[2])
      if (d < bestDistance) {
        best = loop
        bestDistance = d
      }
    }
    holes = [best!]
  }
  const adjacency = buildAdjacency(indices, vertexCount)
  // Edges between rim vertices the patches laid so far have made: a later
  // rim through the same two vertices must not join them again.
  const laid = new Map<number, number[]>()

  const extra: number[] = []
  const added: number[] = []
  let filled = 0
  let failed = 0
  holes.forEach((loop, h) => {
    if (h % 25 === 0) onProgress?.(msg('mesh.holes.progress', { done: msg('number.count', { n: h }), of: msg('number.count', { n: holes.length }) }))
    const n = loop.vertices.length
    const patch = patchFor(positions, loop, adjacency, mode, joinedAcross(loop.vertices, adjacency, laid))
    if (!patch) {
      failed++
      return
    }
    // Patch-local numbers onto the mesh's: the rim's own vertices, then the
    // new points after everything added so far.
    const base = vertexCount + extra.length / 3
    for (let i = n * 3; i < patch.pos.length; i++) extra.push(patch.pos[i])
    for (const v of patch.tris) added.push(v < n ? loop.vertices[v] : base + v - n)
    for (let t = 0; t < patch.tris.length; t += 3) {
      for (let k = 0; k < 3; k++) {
        const a = patch.tris[t + k], b = patch.tris[t + ((k + 1) % 3)]
        if (a >= n || b >= n) continue
        const p = loop.vertices[a], q = loop.vertices[b]
        laid.set(p, [...(laid.get(p) ?? []), q])
        laid.set(q, [...(laid.get(q) ?? []), p])
      }
    }
    filled++
  })
  if (filled === 0) throw new MessageError(msg('mesh.holes.error.unfillable'))

  const all = new Float32Array(positions.length + extra.length)
  all.set(positions)
  all.set(extra, positions.length)
  const out = new Uint32Array(indices.length + added.length)
  out.set(indices)
  out.set(added, indices.length)
  const edited = compactEdit(all, out, vertexCount)
  return {
    ...edited,
    report: {
      filled,
      triangles: added.length / 3,
      vertices: extra.length / 3,
      failed,
      left: loops.length - holes.length,
    },
  }
}

/** A patch across one rim, in its own numbering: the rim's vertices first,
 *  in loop order, then the points it adds. */
interface Patch {
  pos: number[]
  tris: number[]
}

function patchFor(
  positions: Float32Array,
  loop: BoundaryLoop,
  adjacency: { offsets: Uint32Array; list: Uint32Array },
  mode: FillMode,
  joined: Joined,
): Patch | null {
  const n = loop.vertices.length
  const pos: number[] = []
  for (let i = 0; i < n; i++) {
    const v = loop.vertices[i] * 3
    pos.push(positions[v], positions[v + 1], positions[v + 2])
  }
  let tris: number[] | null
  if (n === 3) tris = [0, 2, 1]
  else if (n <= SEARCH_LIMIT) tris = searchTriangulation(pos, positions, loop, joined)
  else tris = flatTriangulation(pos, n)
  if (!tris || tris.length === 0) return null
  // The ear clipping knows nothing of the scan: a chord of it the scan has
  // already would make an edge with three triangles on it.
  for (let t = 0; t < tris.length; t += 3) {
    for (let k = 0; k < 3; k++) if (joined(tris[t + k], tris[t + ((k + 1) % 3)])) return null
  }

  // How dense the scan is along the rim: the mean of the two rim edges at
  // each of its vertices.
  const sigma: number[] = []
  for (let i = 0; i < n; i++) {
    const p = (i + n - 1) % n
    const q = (i + 1) % n
    sigma.push((dist(pos, p, i) + dist(pos, i, q)) / 2)
  }
  const mesh = new PatchMesh(pos, tris, joined)
  refine(mesh, sigma)
  const free = mesh.pos.length / 3 - n
  fair(mesh, n, positions, loop.vertices, adjacency, mode, Math.min(MAX_FAIR_ITERATIONS, 50 + 2 * free))
  return { pos: mesh.pos, tris: mesh.tris }
}

/** The fairing solver's passes at the most. A large patch is smooth long
 *  before it has fully converged, and what is left is the last shade of
 *  its bulge; passes cost the patch's size each. */
const MAX_FAIR_ITERATIONS = 600

/** Whether two of a rim's vertices (patch-local numbers) are joined already
 *  by an edge that is not a rim edge between them — through the scan, or
 *  by a patch laid on another rim. A patch may not join them again: the
 *  edge would have three or four triangles on it. */
type Joined = (i: number, j: number) => boolean

/** The pairs of a rim's vertices joined other than along the rim. */
function joinedAcross(
  rim: Uint32Array,
  adjacency: { offsets: Uint32Array; list: Uint32Array },
  laid: Map<number, number[]>,
): Joined {
  const n = rim.length
  const local = new Map<number, number>()
  for (let i = 0; i < n; i++) local.set(rim[i], i)
  const pairs = new Set<number>()
  const add = (i: number, j: number) => {
    if (i === j || j === (i + 1) % n || i === (j + 1) % n) return
    pairs.add(Math.min(i, j) * n + Math.max(i, j))
  }
  for (let i = 0; i < n; i++) {
    const v = rim[i]
    for (let k = adjacency.offsets[v]; k < adjacency.offsets[v + 1]; k++) {
      const j = local.get(adjacency.list[k])
      if (j !== undefined) add(i, j)
    }
    for (const u of laid.get(v) ?? []) {
      const j = local.get(u)
      if (j !== undefined) add(i, j)
    }
  }
  return (i, j) => i < n && j < n && pairs.has(Math.min(i, j) * n + Math.max(i, j))
}

// ---- Triangulate ------------------------------------------------------------

/**
 * The triangulation of the rim that bends least (Liepa's min–max dihedral,
 * then least area), by dynamic programming over its sub-polygons. Triangles
 * come back as patch-local triples, each wound to walk the rim's edges the
 * other way from the scan's triangle on them, as a patch joined to the scan
 * must. A chord between two rim vertices joined already is ruled out;
 * with no way across that keeps clear of them all, none comes back.
 */
function searchTriangulation(pos: number[], positions: Float32Array, loop: BoundaryLoop, joined: Joined): number[] {
  const n = loop.vertices.length
  // The scan's triangle on each rim edge i → i+1, by its unit normal.
  const rim = new Float64Array(n * 3)
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const o = loop.opposite[i] * 3
    unitNormal(
      pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2],
      pos[j * 3], pos[j * 3 + 1], pos[j * 3 + 2],
      positions[o], positions[o + 1], positions[o + 2],
      rim, i * 3,
    )
  }
  const cell = (i: number, j: number) => i * n + j
  // The worst — smallest — cosine between neighbouring triangles inside the
  // best patch across i..j, its area, the vertex its top triangle takes, and
  // that triangle's unit normal.
  const worst = new Float64Array(n * n).fill(1)
  const area = new Float64Array(n * n)
  const best = new Int32Array(n * n).fill(-1)
  const normal = new Float64Array(n * n * 3)
  const nt = new Float64Array(3)
  const cosWith = (buf: Float64Array, at: number) =>
    buf[at] === 0 && buf[at + 1] === 0 && buf[at + 2] === 0 ? 1 : nt[0] * buf[at] + nt[1] * buf[at + 1] + nt[2] * buf[at + 2]

  for (let span = 2; span < n; span++) {
    for (let i = 0; i + span < n; i++) {
      const j = i + span
      let bestCos = -Infinity
      let bestArea = Infinity
      let bestK = -1
      let bx = 0, by = 0, bz = 0
      for (let k = i + 1; k < j; k++) {
        // The triangle (i, j, k), wound against the rim.
        const a2 = unitNormal(
          pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2],
          pos[j * 3], pos[j * 3 + 1], pos[j * 3 + 2],
          pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2],
          nt, 0,
        )
        let c = a2 > 0 ? 1 : -1
        if ((k > i + 1 && joined(i, k)) || (j > k + 1 && joined(k, j))) c = RULED_OUT
        c = Math.min(c, worst[cell(i, k)], worst[cell(k, j)])
        c = Math.min(c, k === i + 1 ? cosWith(rim, i * 3) : cosWith(normal, cell(i, k) * 3))
        c = Math.min(c, j === k + 1 ? cosWith(rim, k * 3) : cosWith(normal, cell(k, j) * 3))
        if (i === 0 && j === n - 1) c = Math.min(c, cosWith(rim, (n - 1) * 3))
        const ar = area[cell(i, k)] + area[cell(k, j)] + a2 / 2
        if (c > bestCos + 1e-12 || (c >= bestCos - 1e-12 && ar < bestArea)) {
          bestCos = c
          bestArea = ar
          bestK = k
          bx = nt[0]
          by = nt[1]
          bz = nt[2]
        }
      }
      const at = cell(i, j)
      worst[at] = bestCos
      area[at] = bestArea
      best[at] = bestK
      normal[at * 3] = bx
      normal[at * 3 + 1] = by
      normal[at * 3 + 2] = bz
    }
  }

  if (worst[cell(0, n - 1)] <= RULED_OUT) return []
  const tris: number[] = []
  const stack: [number, number][] = [[0, n - 1]]
  while (stack.length > 0) {
    const [i, j] = stack.pop()!
    if (j - i < 2) continue
    const k = best[cell(i, j)]
    tris.push(i, j, k)
    stack.push([i, k], [k, j])
  }
  return tris
}

/** Below any cosine: the score of a way across that joins two rim vertices
 *  joined already. */
const RULED_OUT = -3

/** A long rim laid flat across the plane it lies nearest (Newell's), and
 *  ear-clipped there — or null where it crosses itself seen from there. */
function flatTriangulation(pos: number[], n: number): number[] | null {
  let nx = 0, ny = 0, nz = 0
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const [x0, y0, z0] = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]
    const [x1, y1, z1] = [pos[j * 3], pos[j * 3 + 1], pos[j * 3 + 2]]
    nx += (y0 - y1) * (z0 + z1)
    ny += (z0 - z1) * (x0 + x1)
    nz += (x0 - x1) * (y0 + y1)
  }
  const len = Math.hypot(nx, ny, nz)
  if (!(len > 0)) return null
  const [u, v] = orthoBasis([nx / len, ny / len, nz / len] as Vec3)
  const flat: Vector2[] = []
  for (let i = 0; i < n; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2]
    flat.push(new Vector2(x * u[0] + y * u[1] + z * u[2], x * v[0] + y * v[1] + z * v[2]))
  }
  if (selfCrossing(flat)) return null
  const loop = Array.from({ length: n }, (_, i) => i)
  const fill = fillPlanarLoops(pos, [loop], u, v)
  return fill.faces > 0 ? fill.triangles : null
}

// ---- Refine -------------------------------------------------------------------

/** A patch's triangles with its half-edges indexed, for splitting and
 *  flipping in place. */
class PatchMesh {
  pos: number[]
  tris: number[]
  /** Rim vertices no flip may join. */
  readonly joined: Joined
  private edges = new Map<number, number>()

  constructor(pos: number[], tris: number[], joined: Joined) {
    this.pos = pos
    this.tris = tris
    this.joined = joined
    for (let t = 0; t < tris.length / 3; t++) this.index(t, true)
  }

  get triangleCount(): number {
    return this.tris.length / 3
  }

  /** The triangle walking a → b, or undefined. */
  walking(a: number, b: number): number | undefined {
    return this.edges.get(a * EDGE_KEY + b)
  }

  set(t: number, a: number, b: number, c: number): void {
    if (t * 3 < this.tris.length) this.index(t, false)
    this.tris[t * 3] = a
    this.tris[t * 3 + 1] = b
    this.tris[t * 3 + 2] = c
    this.index(t, true)
  }

  add(a: number, b: number, c: number): void {
    this.set(this.triangleCount, a, b, c)
  }

  /** The corner of triangle `t` that is neither `a` nor `b`. */
  third(t: number, a: number, b: number): number {
    for (let k = 0; k < 3; k++) {
      const v = this.tris[t * 3 + k]
      if (v !== a && v !== b) return v
    }
    return -1
  }

  private index(t: number, on: boolean): void {
    for (let k = 0; k < 3; k++) {
      const a = this.tris[t * 3 + k]
      const b = this.tris[t * 3 + ((k + 1) % 3)]
      if (on) this.edges.set(a * EDGE_KEY + b, t)
      else if (this.edges.get(a * EDGE_KEY + b) === t) this.edges.delete(a * EDGE_KEY + b)
    }
  }
}

const EDGE_KEY = 2 ** 21

/**
 * Liepa's refinement: a triangle whose middle lies further from each of its
 * corners than the density there calls for — by a factor of √2 — is split
 * at its middle, and the edges around it flipped where that makes better
 * triangles, until none is left too large.
 */
function refine(mesh: PatchMesh, sigma: number[]): void {
  const alpha = Math.SQRT2
  for (let round = 0; round < 64; round++) {
    let splits = 0
    const count = mesh.triangleCount
    for (let t = 0; t < count; t++) {
      if (mesh.pos.length / 3 >= MAX_PATCH_POINTS) return
      const a = mesh.tris[t * 3], b = mesh.tris[t * 3 + 1], c = mesh.tris[t * 3 + 2]
      const p = mesh.pos
      const gx = (p[a * 3] + p[b * 3] + p[c * 3]) / 3
      const gy = (p[a * 3 + 1] + p[b * 3 + 1] + p[c * 3 + 1]) / 3
      const gz = (p[a * 3 + 2] + p[b * 3 + 2] + p[c * 3 + 2]) / 3
      const sg = (sigma[a] + sigma[b] + sigma[c]) / 3
      let split = true
      for (const m of [a, b, c]) {
        const d = alpha * Math.hypot(gx - p[m * 3], gy - p[m * 3 + 1], gz - p[m * 3 + 2])
        if (!(d > sg && d > sigma[m])) {
          split = false
          break
        }
      }
      if (!split) continue
      const g = p.length / 3
      p.push(gx, gy, gz)
      sigma.push(sg)
      mesh.set(t, a, b, g)
      mesh.add(b, c, g)
      mesh.add(c, a, g)
      flipIfBetter(mesh, a, b)
      flipIfBetter(mesh, b, c)
      flipIfBetter(mesh, c, a)
      splits++
    }
    relaxAll(mesh)
    if (splits === 0) return
  }
}

/** Every edge of the patch tested once, and the four around each flip tested
 *  again — a flip can only make its neighbours worth flipping — until none
 *  flips, or a budget runs out on a patch that would go round in circles. */
function relaxAll(mesh: PatchMesh): void {
  const queue: number[] = []
  for (let t = 0; t < mesh.triangleCount; t++) {
    for (let k = 0; k < 3; k++) {
      const a = mesh.tris[t * 3 + k]
      const b = mesh.tris[t * 3 + ((k + 1) % 3)]
      if (a < b) queue.push(a, b)
    }
  }
  let budget = 8 * queue.length
  while (queue.length > 0 && budget-- > 0) {
    const b = queue.pop()!
    const a = queue.pop()!
    const t1 = mesh.walking(a, b)
    const t2 = mesh.walking(b, a)
    if (t1 === undefined || t2 === undefined) continue
    const c = mesh.third(t1, a, b)
    const d = mesh.third(t2, a, b)
    if (flipIfBetter(mesh, a, b)) queue.push(a, c, c, b, b, d, d, a)
  }
}

/**
 * Flip the edge a–b to the other diagonal of the two triangles on it when
 * their corners across it see it at more than a straight angle together —
 * the Delaunay test — and the flip neither folds the surface nor doubles an
 * edge, in the patch or with the scan. An edge on the rim has one triangle in the patch and never flips.
 */
function flipIfBetter(mesh: PatchMesh, a: number, b: number): boolean {
  const t1 = mesh.walking(a, b)
  const t2 = mesh.walking(b, a)
  if (t1 === undefined || t2 === undefined) return false
  const c = mesh.third(t1, a, b)
  const d = mesh.third(t2, a, b)
  if (c < 0 || d < 0 || c === d) return false
  if (mesh.walking(c, d) !== undefined || mesh.walking(d, c) !== undefined || mesh.joined(c, d)) return false
  const p = mesh.pos
  if (angleAt(p, c, a, b) + angleAt(p, d, a, b) <= Math.PI + 1e-9) return false
  // Before and after, by the triangles' normals: the flip must keep the two
  // facing the same way, and the way the pair faced.
  const before = FLIP_BEFORE
  const after = FLIP_AFTER
  unitNormalOf(p, a, b, c, before, 0)
  unitNormalOf(p, b, a, d, before, 3)
  const ok1 = unitNormalOf(p, d, b, c, after, 0)
  const ok2 = unitNormalOf(p, c, a, d, after, 3)
  if (!ok1 || !ok2) return false
  if (after[0] * after[3] + after[1] * after[4] + after[2] * after[5] <= 0) return false
  const sx = before[0] + before[3], sy = before[1] + before[4], sz = before[2] + before[5]
  if ((after[0] + after[3]) * sx + (after[1] + after[4]) * sy + (after[2] + after[5]) * sz <= 0) return false
  mesh.set(t1, d, b, c)
  mesh.set(t2, c, a, d)
  return true
}

/** Scratch for flipIfBetter, which runs for every edge of every patch. */
const FLIP_BEFORE = new Float64Array(6)
const FLIP_AFTER = new Float64Array(6)

// ---- Fair ---------------------------------------------------------------------

/**
 * Move the patch's new points to make it smooth, the rim and the scan around
 * it held where they are: least squares on the umbrella Laplacian — every
 * point the mean of its neighbours — over the new points alone for Flat, a
 * membrane; over the rim's vertices as well for Curved, whose neighbours
 * reach one ring out onto the scan and so carry its slope into the patch.
 *
 * Tangent goes further. A fair patch, of whatever order, is flatter than
 * the ball or bore a hole was cut in: the umbrella pulls every point
 * towards its neighbours' plane (a fairing of the next order, tried, came
 * out no closer). So Tangent fits the surface around the hole with a
 * quadric — a ball, a bore, a cone, a plane or a pair of planes are each
 * one — and lays Curved's points onto it, so the patch takes the slope and
 * the bending the scan has all round the hole. What the rim itself stands
 * off the fit (the scan's noise, mostly) is spread across the patch as a
 * membrane, which never overshoots it, so the patch meets the rim exactly
 * and no spike on it is carried inwards. Where no quadric fits the scan
 * around the hole, the patch stays Curved's.
 *
 * Solved by conjugate gradients on the normal equations, a coordinate at a
 * time.
 */
function fair(
  mesh: PatchMesh,
  rimCount: number,
  positions: Float32Array,
  rim: Uint32Array,
  adjacency: { offsets: Uint32Array; list: Uint32Array },
  mode: FillMode,
  iterations: number,
): void {
  const local = mesh.pos.length / 3
  const free = local - rimCount
  if (free <= 0) return
  const solveAxes = (sys: Fairing, limit: number) => {
    for (let axis = 0; axis < 3; axis++) {
      const values = new Float64Array(sys.nodes)
      for (let v = 0; v < sys.nodes; v++) values[v] = sys.x[v * 3 + axis]
      const xf = sys.solve(values, limit)
      for (let i = 0; i < free; i++) mesh.pos[(rimCount + i) * 3 + axis] = xf[i]
    }
  }
  solveAxes(fairing(mesh, rimCount, positions, rim, adjacency, mode === 'flat' ? 1 : 2), iterations)
  if (mode === 'tangent') onQuadric(mesh, rimCount, positions, rim, adjacency, fairing(mesh, rimCount, positions, rim, adjacency, 1), iterations)
}

/** A fairing's least-squares system over the patch and the scan around it:
 *  every node's position (the patch's points, then the scan's), and the
 *  solve for the free points' values given every node's — only the fixed
 *  ones read, the free ones the start. */
interface Fairing {
  nodes: number
  x: number[]
  solve(values: Float64Array, iterations: number): Float64Array
}

/**
 * The rows of a fairing of `order` — 1, the new points' Laplacian; 2, the
 * rim's too, reaching one ring onto the scan.
 */
function fairing(
  mesh: PatchMesh,
  rimCount: number,
  positions: Float32Array,
  rim: Uint32Array,
  adjacency: { offsets: Uint32Array; list: Uint32Array },
  order: 1 | 2,
): Fairing {
  const local = mesh.pos.length / 3
  const free = local - rimCount
  const x = mesh.pos.slice()
  const rimLocal = new Map<number, number>()
  for (let i = 0; i < rimCount; i++) rimLocal.set(rim[i], i)
  const scanNode = new Map<number, number>()
  const neighbours: Set<number>[] = Array.from({ length: local }, () => new Set<number>())
  for (let t = 0; t < mesh.triangleCount; t++) {
    for (let k = 0; k < 3; k++) {
      const a = mesh.tris[t * 3 + k]
      const b = mesh.tris[t * 3 + ((k + 1) % 3)]
      neighbours[a].add(b)
      neighbours[b].add(a)
    }
  }
  const nodeOf = (u: number): number => {
    const r = rimLocal.get(u)
    if (r !== undefined) return r
    let id = scanNode.get(u)
    if (id === undefined) {
      id = x.length / 3
      scanNode.set(u, id)
      x.push(positions[u * 3], positions[u * 3 + 1], positions[u * 3 + 2])
      neighbours.push(new Set<number>())
    }
    return id
  }
  const reachScan = (node: number, vertex: number) => {
    for (let k = adjacency.offsets[vertex]; k < adjacency.offsets[vertex + 1]; k++) neighbours[node].add(nodeOf(adjacency.list[k]))
  }
  if (order >= 2) for (let i = 0; i < rimCount; i++) reachScan(i, rim[i])

  const laplacian = (v: number): Map<number, number> => {
    const row = new Map<number, number>([[v, 1]])
    const w = 1 / neighbours[v].size
    for (const u of neighbours[v]) row.set(u, (row.get(u) ?? 0) - w)
    return row
  }
  const isFree = (v: number) => v >= rimCount && v < local
  const rows: Map<number, number>[] = []
  for (let v = rimCount; v < local; v++) rows.push(laplacian(v))
  if (order === 2) for (let v = 0; v < rimCount; v++) rows.push(laplacian(v))

  // Each row's free part, the unknowns numbered from zero; its fixed part
  // goes to the right-hand side.
  const rowStart = new Uint32Array(rows.length + 1)
  const cols: number[] = []
  const vals: number[] = []
  const fixedCols: number[] = []
  const fixedVals: number[] = []
  const fixedStart = new Uint32Array(rows.length + 1)
  rows.forEach((row, r) => {
    for (const [v, c] of row) {
      if (c === 0) continue
      if (isFree(v)) {
        cols.push(v - rimCount)
        vals.push(c)
      } else {
        fixedCols.push(v)
        fixedVals.push(c)
      }
    }
    rowStart[r + 1] = cols.length
    fixedStart[r + 1] = fixedCols.length
  })
  const col = Uint32Array.from(cols)
  const val = Float64Array.from(vals)
  const ay = new Float64Array(rows.length)
  const normal = (xf: Float64Array, out: Float64Array) => {
    for (let r = 0; r < rows.length; r++) {
      let s = 0
      for (let k = rowStart[r]; k < rowStart[r + 1]; k++) s += val[k] * xf[col[k]]
      ay[r] = s
    }
    out.fill(0)
    for (let r = 0; r < rows.length; r++) {
      const y = ay[r]
      for (let k = rowStart[r]; k < rowStart[r + 1]; k++) out[col[k]] += val[k] * y
    }
  }
  // The diagonal of AᵀA, to precondition with.
  const diagonal = new Float64Array(free)
  for (let k = 0; k < val.length; k++) diagonal[col[k]] += val[k] * val[k]
  return {
    nodes: x.length / 3,
    x,
    solve(values, limit) {
      const b = new Float64Array(free)
      for (let r = 0; r < rows.length; r++) {
        let c = 0
        for (let k = fixedStart[r]; k < fixedStart[r + 1]; k++) c += fixedVals[k] * values[fixedCols[k]]
        for (let k = rowStart[r]; k < rowStart[r + 1]; k++) b[col[k]] -= val[k] * c
      }
      const xf = new Float64Array(free)
      for (let i = 0; i < free; i++) xf[i] = values[rimCount + i]
      conjugateGradient(normal, b, xf, diagonal, limit)
      return xf
    },
  }
}

/** The scan around a hole Tangent fits its quadric to: this many rings out
 *  from the rim at the least, out to half the hole across where the scan
 *  is dense, and no more points than the cap. */
const QUADRIC_MIN_RINGS = 3
const QUADRIC_MAX_POINTS = 4000

/**
 * The quadric that fits the scan around a hole — fitted to the rim and the
 * rings of the scan out from it — and the hole's size across; null where
 * the scan there is no quadric: the fit misses it by more than a fiftieth
 * of the hole.
 */
function quadricAround(
  positions: Float32Array,
  rim: Uint32Array,
  adjacency: { offsets: Uint32Array; list: Uint32Array },
): { fit: QuadricFit; across: number } | null {
  const rimCount = rim.length
  const across = loopSize(positions, rim)
  let edge = 0
  for (let i = 0; i < rimCount; i++) {
    const a = rim[i] * 3
    const b = rim[(i + 1) % rimCount] * 3
    edge += Math.hypot(positions[a] - positions[b], positions[a + 1] - positions[b + 1], positions[a + 2] - positions[b + 2]) / rimCount
  }
  const rings = Math.max(QUADRIC_MIN_RINGS, Math.ceil((0.5 * across) / Math.max(edge, 1e-9)))
  const seen = new Set<number>(rim)
  let front = Array.from(rim)
  const sample = Array.from(rim)
  for (let ring = 0; ring < rings && sample.length < QUADRIC_MAX_POINTS && front.length > 0; ring++) {
    const next: number[] = []
    for (const v of front) {
      for (let k = adjacency.offsets[v]; k < adjacency.offsets[v + 1]; k++) {
        const u = adjacency.list[k]
        if (seen.has(u)) continue
        seen.add(u)
        next.push(u)
        sample.push(u)
      }
    }
    front = next
  }
  if (sample.length < 12) return null
  const fit = fitQuadric(positions, sample)
  if (!fit || !(fit.rms <= across / 50)) return null
  return { fit, across }
}

/**
 * Tangent's patch laid on the quadric that fits the scan around the hole,
 * plus what the rim stands off it spread across by `membrane` (the
 * patch's own Laplacian, the rim held) — false, and nothing moved, where
 * the scan there is no quadric: the fit misses it by more than a fiftieth
 * of the hole, or a point would have to move further than a quarter of it
 * to reach the fit.
 */
function onQuadric(
  mesh: PatchMesh,
  rimCount: number,
  positions: Float32Array,
  rim: Uint32Array,
  adjacency: { offsets: Uint32Array; list: Uint32Array },
  membrane: Fairing,
  limit: number,
): boolean {
  const local = mesh.pos.length / 3
  const free = local - rimCount
  const around = quadricAround(positions, rim, adjacency)
  if (!around) return false
  const { fit, across } = around

  // The way the patch faces, to turn every normal of the fit to the same
  // side: Newell's normal of the rim.
  let rx = 0, ry = 0, rz = 0
  for (let i = 0; i < rimCount; i++) {
    const a = rim[i] * 3
    const b = rim[(i + 1) % rimCount] * 3
    rx += (positions[a + 1] - positions[b + 1]) * (positions[a + 2] + positions[b + 2])
    ry += (positions[a + 2] - positions[b + 2]) * (positions[a] + positions[b])
    rz += (positions[a] - positions[b]) * (positions[a + 1] + positions[b + 1])
  }
  // The rim and the patch onto the fit: the foot there, the normal there,
  // and how far off it each stands along that normal.
  const nodes = local
  const foot = new Float64Array(nodes * 3)
  const norm = new Float64Array(nodes * 3)
  const off = new Float64Array(nodes)
  const reach = across / 4
  const p: Vec3 = [0, 0, 0]
  for (let v = 0; v < nodes; v++) {
    p[0] = mesh.pos[v * 3]
    p[1] = mesh.pos[v * 3 + 1]
    p[2] = mesh.pos[v * 3 + 2]
    const hit = fit.project(p)
    if (!hit) return false
    let [nx, ny, nz] = hit.normal
    if (nx * rx + ny * ry + nz * rz < 0) {
      nx = -nx
      ny = -ny
      nz = -nz
    }
    const dx = p[0] - hit.foot[0], dy = p[1] - hit.foot[1], dz = p[2] - hit.foot[2]
    if (v >= rimCount && Math.hypot(dx, dy, dz) > reach) return false
    foot.set(hit.foot, v * 3)
    norm[v * 3] = nx
    norm[v * 3 + 1] = ny
    norm[v * 3 + 2] = nz
    off[v] = dx * nx + dy * ny + dz * nz
  }
  // The rim's stand-off spread across the patch.
  const start = Float64Array.from(off)
  for (let v = rimCount; v < local; v++) start[v] = 0
  const faired = membrane.solve(start, limit)
  for (let i = 0; i < free; i++) {
    const v = rimCount + i
    for (let k = 0; k < 3; k++) mesh.pos[v * 3 + k] = foot[v * 3 + k] + faired[i] * norm[v * 3 + k]
  }
  return true
}

/** A quadric fitted to scan points: how far they stand off it (RMS, mm),
 *  and the nearest point on it to any other, with its unit normal there —
 *  null where the walk to it does not settle. */
export interface QuadricFit {
  rms: number
  project(p: Vec3): { foot: Vec3; normal: Vec3 } | null
}

/**
 * The quadric — ten coefficients, x², y², z², xy, xz, yz, x, y, z, 1 —
 * nearest to vanishing on the points, by the least eigenvector of their
 * scatter in a frame centred on them and scaled to their spread (so the
 * fit is the same wherever the part lies). A plane is a quadric too, but
 * a scatter that is flat leaves the fit free to add any second plane to
 * it; so a plane is fitted first and taken whenever the quadric does not
 * stand closer to the points — or `flat` asks for it.
 */
export function fitQuadric(positions: Float32Array, sample: number[], flat = false): QuadricFit | null {
  const n = sample.length
  let cx = 0, cy = 0, cz = 0
  for (const v of sample) {
    cx += positions[v * 3] / n
    cy += positions[v * 3 + 1] / n
    cz += positions[v * 3 + 2] / n
  }
  let spread = 0
  for (const v of sample) spread += ((positions[v * 3] - cx) ** 2 + (positions[v * 3 + 1] - cy) ** 2 + (positions[v * 3 + 2] - cz) ** 2) / n
  const s = Math.sqrt(spread)
  if (!(s > 0)) return null
  const pt = (v: number): Vec3 => [(positions[v * 3] - cx) / s, (positions[v * 3 + 1] - cy) / s, (positions[v * 3 + 2] - cz) / s]

  const m = new Float64Array(100)
  const row = new Float64Array(10)
  const cov = new Float64Array(9)
  for (const v of sample) {
    const [x, y, z] = pt(v)
    row.set([x * x, y * y, z * z, x * y, x * z, y * z, x, y, z, 1])
    for (let i = 0; i < 10; i++) for (let j = 0; j < 10; j++) m[i * 10 + j] += row[i] * row[j]
    const q = [x, y, z]
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) cov[i * 3 + j] += q[i] * q[j]
  }
  const quadric = symmetricEigenN(10, m).vectors[0]
  const plane = symmetricEigenN(3, cov).vectors[0]
  // The plane through the centroid (the origin here): n·p = 0.
  const planeC = [0, 0, 0, 0, 0, 0, plane[0], plane[1], plane[2], 0]

  const value = (c: ArrayLike<number>, [x, y, z]: Vec3) =>
    c[0] * x * x + c[1] * y * y + c[2] * z * z + c[3] * x * y + c[4] * x * z + c[5] * y * z + c[6] * x + c[7] * y + c[8] * z + c[9]
  const gradient = (c: ArrayLike<number>, [x, y, z]: Vec3): Vec3 => [
    2 * c[0] * x + c[3] * y + c[4] * z + c[6],
    2 * c[1] * y + c[3] * x + c[5] * z + c[7],
    2 * c[2] * z + c[4] * x + c[5] * y + c[8],
  ]
  /** The nearest point on the surface, by Newton steps along the gradient. */
  const walk = (c: ArrayLike<number>, from: Vec3): { foot: Vec3; normal: Vec3 } | null => {
    const q: Vec3 = [from[0], from[1], from[2]]
    for (let it = 0; it < 20; it++) {
      const g = gradient(c, q)
      const gg = g[0] * g[0] + g[1] * g[1] + g[2] * g[2]
      if (!(gg > 1e-24)) return null
      const f = value(c, q) / gg
      q[0] -= f * g[0]
      q[1] -= f * g[1]
      q[2] -= f * g[2]
      if (Math.abs(f) * Math.sqrt(gg) < 1e-10) {
        const h = gradient(c, q)
        const len = Math.hypot(h[0], h[1], h[2])
        if (!(len > 1e-12)) return null
        return { foot: q, normal: [h[0] / len, h[1] / len, h[2] / len] }
      }
    }
    return null
  }
  const rmsOf = (c: ArrayLike<number>): number => {
    let ss = 0
    for (const v of sample) {
      const p = pt(v)
      const hit = walk(c, p)
      if (!hit) return Infinity
      ss += (p[0] - hit.foot[0]) ** 2 + (p[1] - hit.foot[1]) ** 2 + (p[2] - hit.foot[2]) ** 2
    }
    return Math.sqrt(ss / n) * s
  }
  const planeRms = rmsOf(planeC)
  const quadricRms = rmsOf(quadric)
  // The quadric only where it fits clearly better than the plane: a flat
  // scatter's noise is all it would bend to.
  const best = !flat && quadricRms < 0.8 * planeRms ? quadric : planeC
  return {
    rms: flat ? planeRms : Math.min(planeRms, quadricRms),
    project(p) {
      const hit = walk(best, [(p[0] - cx) / s, (p[1] - cy) / s, (p[2] - cz) / s])
      if (!hit) return null
      return { foot: [hit.foot[0] * s + cx, hit.foot[1] * s + cy, hit.foot[2] * s + cz], normal: hit.normal }
    },
  }
}

/** Conjugate gradients, preconditioned by the matrix's diagonal, from the
 *  `x` given and for at most `maxIterations` passes. */
function conjugateGradient(
  apply: (x: Float64Array, out: Float64Array) => void,
  b: Float64Array,
  x: Float64Array,
  diagonal: Float64Array,
  maxIterations: number,
): void {
  const n = b.length
  const r = new Float64Array(n)
  const z = new Float64Array(n)
  const p = new Float64Array(n)
  const ap = new Float64Array(n)
  const inv = new Float64Array(n)
  for (let i = 0; i < n; i++) inv[i] = diagonal[i] > 0 ? 1 / diagonal[i] : 1
  apply(x, ap)
  let rz = 0
  let rr = 0
  let bb = 0
  for (let i = 0; i < n; i++) {
    r[i] = b[i] - ap[i]
    z[i] = r[i] * inv[i]
    p[i] = z[i]
    rz += r[i] * z[i]
    rr += r[i] * r[i]
    bb += b[i] * b[i]
  }
  const stop = Math.max(bb, 1e-30) * 1e-20
  for (let it = 0; it < maxIterations && rr > stop; it++) {
    apply(p, ap)
    let pap = 0
    for (let i = 0; i < n; i++) pap += p[i] * ap[i]
    if (!(pap > 0)) return
    const alpha = rz / pap
    let nextRz = 0
    rr = 0
    for (let i = 0; i < n; i++) {
      x[i] += alpha * p[i]
      r[i] -= alpha * ap[i]
      z[i] = r[i] * inv[i]
      nextRz += r[i] * z[i]
      rr += r[i] * r[i]
    }
    const beta = nextRz / rz
    rz = nextRz
    for (let i = 0; i < n; i++) p[i] = z[i] + beta * p[i]
  }
}

// ---- Bridge ---------------------------------------------------------------------

export interface BridgeReport {
  /** The rim bridged, by its number (listRims), and the two of its vertices
   *  the bridge runs between — the mesh's numbers before the edit. */
  rim: number
  from: number
  to: number
  /** Straight across from one to the other, mm. */
  length: number
  /** The strip: its triangles, and the points it added along the way. */
  triangles: number
  vertices: number
}

/** A place on a rim: a point, whose nearest rim vertex is taken, or a
 *  vertex of the mesh by number, which must lie on a rim. */
export type RimPlace = Vec3 | number

/**
 * A strip of triangles across a hole, from one point of its rim to another,
 * which splits it in two — for a hole too large to patch well in one go, or
 * one that is not round: each half is then filled on its own (fillHoles,
 * by number). The strip is one edge of the rim wide at each end, the edge
 * that leaves each picked vertex forward round the rim, and as many
 * segments long as the rim's edges would take to span it. Its sides follow
 * a cubic that leaves each end along the surface there — the chord, laid
 * into the plane square to the scan's normal at the end — so across a bore
 * or a ball the bridge bows out with it rather than cutting under it: with
 * the ends' pull set as a circle's arc between those two directions needs,
 * it lies on the circle. Where a quadric fits the scan around the hole, as
 * Tangent's patch asks, the strip's points are laid onto it. An end whose surface turns more than about 70°
 * from the chord — a rim on an edge, the face beyond it gone — leaves along
 * the chord.
 * Every vertex of the scan stays where and what it was.
 */
export function bridgeHole(
  positions: Float32Array,
  indices: Uint32Array,
  vertexCount: number,
  from: RimPlace,
  to: RimPlace,
): EditedMesh & { report: BridgeReport } {
  const { loops } = boundaryLoops(indices, vertexCount)
  if (loops.length === 0) throw new Error('The mesh has no open rim to bridge.')
  // The rim both ends lie on: for points, the one whose nearest vertices to
  // them are nearest in all; a vertex names its own.
  const where = new Map<number, { loop: number; at: number }>()
  loops.forEach((l, i) => l.vertices.forEach((v, k) => where.set(v, { loop: i, at: k })))
  const byVertex = (v: number, which: string) => {
    if (!Number.isInteger(v) || v < 0 || v >= vertexCount) throw new Error(`The ${which} vertex is not one of the mesh's.`)
    const w = where.get(v)
    if (!w) throw new Error(`The ${which} vertex is not on a rim of the mesh.`)
    return w
  }
  const nearestOn = (loop: BoundaryLoop, p: Vec3): { at: number; d: number } => {
    let at = 0
    let d = Infinity
    loop.vertices.forEach((v, k) => {
      const e = Math.hypot(positions[v * 3] - p[0], positions[v * 3 + 1] - p[1], positions[v * 3 + 2] - p[2])
      if (e < d) {
        d = e
        at = k
      }
    })
    return { at, d }
  }
  let loopIndex: number
  let ia: number
  let ib: number
  if (typeof from === 'number' && typeof to === 'number') {
    const a = byVertex(from, 'first')
    const b = byVertex(to, 'second')
    if (a.loop !== b.loop) throw new Error('The two vertices lie on different rims — a bridge goes across one hole.')
    loopIndex = a.loop
    ia = a.at
    ib = b.at
  } else if (typeof from === 'number' || typeof to === 'number') {
    const a = byVertex((typeof from === 'number' ? from : to) as number, typeof from === 'number' ? 'first' : 'second')
    loopIndex = a.loop
    const other = nearestOn(loops[a.loop], (typeof from === 'number' ? to : from) as Vec3).at
    ia = typeof from === 'number' ? a.at : other
    ib = typeof from === 'number' ? other : a.at
  } else {
    let best = Infinity
    loopIndex = 0
    ia = 0
    ib = 0
    loops.forEach((l, i) => {
      const a = nearestOn(l, from)
      const b = nearestOn(l, to)
      if (a.d + b.d < best) {
        best = a.d + b.d
        loopIndex = i
        ia = a.at
        ib = b.at
      }
    })
  }
  const loop = loops[loopIndex].vertices
  const n = loop.length
  const ahead = (ib - ia + n) % n
  const behind = (ia - ib + n) % n
  if (ahead < 2 || behind < 2) throw new Error('The two ends are too close round the rim — pick two points across the hole from each other.')

  // The ends of the strip: a → a1 at one end, b → b1 at the other, each the
  // rim's own edge forward from the picked vertex. Its sides run a1 → b and
  // a → b1, so the hole splits into the rim from a1 round to b and from b1
  // round to a.
  const a = loop[ia]
  const a1 = loop[(ia + 1) % n]
  const b = loop[ib]
  const b1 = loop[(ib + 1) % n]
  const P = (v: number): Vec3 => [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]]
  let edge = 0
  for (let k = 0; k < n; k++) edge += Math.hypot(...sub(P(loop[(k + 1) % n]), P(loop[k]))) / n
  const length = Math.hypot(...sub(P(b), P(a)))
  const segments = Math.max(1, Math.round(length / Math.max(edge, 1e-12)))
  if (segments === 1 && (ahead < 3 || behind < 3)) throw new Error('The two ends are too close round the rim — pick two points across the hole from each other.')

  const normals = vertexNormals(positions, indices, [a, a1, b, b1])
  const side = (p: number, q: number): Vec3[] => {
    const p0 = P(p)
    const p1 = P(q)
    const chord = sub(p1, p0)
    const len = Math.hypot(...chord)
    const along = (nrm: Vec3): Vec3 => {
      const d = chord[0] * nrm[0] + chord[1] * nrm[1] + chord[2] * nrm[2]
      const t: Vec3 = [chord[0] - d * nrm[0], chord[1] - d * nrm[1], chord[2] - d * nrm[2]]
      const tl = Math.hypot(...t)
      return tl >= BRIDGE_STEEPEST * len ? [t[0] / tl, t[1] / tl, t[2] / tl] : [chord[0] / len, chord[1] / len, chord[2] / len]
    }
    const u0 = along(normals.get(p)!)
    const u1 = along(normals.get(q)!)
    // A circle's arc turning θ between its ends is the cubic Hermite whose
    // end tangents are the chord over cos²(θ/4) long.
    const turn = Math.acos(Math.max(-1, Math.min(1, u0[0] * u1[0] + u0[1] * u1[1] + u0[2] * u1[2])))
    const pull = len / Math.cos(turn / 4) ** 2
    const t0: Vec3 = [u0[0] * pull, u0[1] * pull, u0[2] * pull]
    const t1: Vec3 = [u1[0] * pull, u1[1] * pull, u1[2] * pull]
    const out: Vec3[] = []
    for (let k = 1; k < segments; k++) {
      const s = k / segments
      const h00 = 2 * s ** 3 - 3 * s ** 2 + 1
      const h10 = s ** 3 - 2 * s ** 2 + s
      const h01 = -2 * s ** 3 + 3 * s ** 2
      const h11 = s ** 3 - s ** 2
      out.push([0, 1, 2].map((c) => h00 * p0[c] + h10 * t0[c] + h01 * p1[c] + h11 * t1[c]) as Vec3)
    }
    return out
  }
  // Where the scan round the hole is a ball, a bore, a cone or a plane,
  // the strip's points go onto it — the cubic's ends lean on the rim's
  // normals, which see only one side of the hole.
  const around = segments > 1 ? quadricAround(positions, loop, buildAdjacency(indices, vertexCount)) : null
  const onto = (p: Vec3): Vec3 => {
    const hit = around?.fit.project(p)
    if (!hit || Math.hypot(...sub(hit.foot, p)) > around!.across / 4) return p
    return hit.foot
  }
  // The left side a1 → b, the right a → b1; their inner points numbered on
  // from the mesh's.
  const extra: number[] = []
  const left = [a1]
  const right = [a]
  for (const p of side(a1, b)) {
    left.push(vertexCount + extra.length / 3)
    extra.push(...onto(p))
  }
  for (const p of side(a, b1)) {
    right.push(vertexCount + extra.length / 3)
    extra.push(...onto(p))
  }
  left.push(b)
  right.push(b1)
  // Wound to walk a1 → a against the scan's a → a1, and so on along.
  const added: number[] = []
  for (let k = 0; k < segments; k++) added.push(left[k], right[k], right[k + 1], left[k], right[k + 1], left[k + 1])

  const all = new Float32Array(positions.length + extra.length)
  all.set(positions)
  all.set(extra, positions.length)
  const out = new Uint32Array(indices.length + added.length)
  out.set(indices)
  out.set(added, indices.length)
  return {
    ...compactEdit(all, out, vertexCount),
    report: { rim: loopIndex + 1, from: a, to: b, length, triangles: added.length / 3, vertices: extra.length / 3 },
  }
}

/** The cosine of the steepest a bridge's end leaves the chord at: past it
 *  the surface there is a wall beside the hole, not the hole's own. */
const BRIDGE_STEEPEST = 0.33

function sub(p: Vec3, q: Vec3): Vec3 {
  return [p[0] - q[0], p[1] - q[1], p[2] - q[2]]
}

/** The scan's unit normals at a few vertices: the sum of their triangles'
 *  area-weighted normals. */
function vertexNormals(positions: Float32Array, indices: Uint32Array, vertices: number[]): Map<number, Vec3> {
  const out = new Map<number, Vec3>(vertices.map((v) => [v, [0, 0, 0] as Vec3]))
  for (let t = 0; t < indices.length; t += 3) {
    const i = indices[t], j = indices[t + 1], k = indices[t + 2]
    if (!out.has(i) && !out.has(j) && !out.has(k)) continue
    const u = sub([positions[j * 3], positions[j * 3 + 1], positions[j * 3 + 2]], [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]])
    const w = sub([positions[k * 3], positions[k * 3 + 1], positions[k * 3 + 2]], [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]])
    const nrm: Vec3 = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
    for (const v of [i, j, k]) {
      const acc = out.get(v)
      if (acc) for (let c = 0; c < 3; c++) acc[c] += nrm[c]
    }
  }
  for (const [v, acc] of out) {
    const len = Math.hypot(...acc)
    out.set(v, len > 0 ? [acc[0] / len, acc[1] / len, acc[2] / len] : [0, 0, 0])
  }
  return out
}

// ---- small geometry -----------------------------------------------------------

function dist(p: number[], a: number, b: number): number {
  return Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2])
}

/** The angle at corner `c` of the triangle c, a, b. */
function angleAt(p: number[], c: number, a: number, b: number): number {
  const ux = p[a * 3] - p[c * 3], uy = p[a * 3 + 1] - p[c * 3 + 1], uz = p[a * 3 + 2] - p[c * 3 + 2]
  const vx = p[b * 3] - p[c * 3], vy = p[b * 3 + 1] - p[c * 3 + 1], vz = p[b * 3 + 2] - p[c * 3 + 2]
  const lu = Math.hypot(ux, uy, uz)
  const lv = Math.hypot(vx, vy, vz)
  if (!(lu > 0 && lv > 0)) return 0
  return Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy + uz * vz) / (lu * lv))))
}

function unitNormalOf(p: number[], a: number, b: number, c: number, out: Float64Array, at: number): boolean {
  return (
    unitNormal(
      p[a * 3], p[a * 3 + 1], p[a * 3 + 2],
      p[b * 3], p[b * 3 + 1], p[b * 3 + 2],
      p[c * 3], p[c * 3 + 1], p[c * 3 + 2],
      out, at,
    ) > 0
  )
}

/** The unit normal of triangle a, b, c into `out` at `at` — zeros for a
 *  degenerate one — and twice its area. */
function unitNormal(
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  out: Float64Array, at: number,
): number {
  const ux = bx - ax, uy = by - ay, uz = bz - az
  const vx = cx - ax, vy = cy - ay, vz = cz - az
  const nx = uy * vz - uz * vy
  const ny = uz * vx - ux * vz
  const nz = ux * vy - uy * vx
  const len = Math.hypot(nx, ny, nz)
  if (!(len > 1e-300)) {
    out[at] = out[at + 1] = out[at + 2] = 0
    return 0
  }
  out[at] = nx / len
  out[at + 1] = ny / len
  out[at + 2] = nz / len
  return len
}
