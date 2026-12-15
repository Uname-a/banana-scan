// SPDX-License-Identifier: AGPL-3.0-only
// Mesh Doctor: what is wrong with a mesh as a surface, kind by kind, with
// where each fault lies — and the repair of every one of them, or the kinds
// named, in one edit.
//
// The kinds, as a slicer, a boolean or a CAD import trips over them:
//
//   Non-manifold edges — an edge more than two triangles share: a fin, a
//      flap folded back, two shells touching along a line.
//   Non-manifold vertices — a vertex the triangles round it reach as more
//      than one fan: two cones or sheets meeting at a point (a bow tie).
//   Duplicate triangles — the same three corners twice, either way round.
//   Degenerate triangles — no area: a corner repeated, or one lying on the
//      line through the other two (within the coordinates' own precision,
//      or a millionth of the triangle's longest edge).
//   Flipped triangles — wound against their neighbours: an edge two
//      triangles share walked the same way by both. Counted as the fewer
//      of the two windings in each connected stretch of surface.
//   Small holes — open rims shorter round than a perimeter.
//   Small pieces — connected pieces smaller across (their bounding box's
//      diagonal, as Remove islands measures) than a size.
//
// Every size comes in from the caller; nothing here is a setting.
//
// A repair takes the kinds in an order where each leaves the next its
// work: degenerate triangles first (a collapse of the edge that has no
// length, or a flip of the long edge a corner lies on), duplicates, the
// triangles past two on an edge (kept: the pair that faces opposite ways,
// first in the mesh), bow ties split into a vertex per fan, the windings
// made to agree, small pieces off, and the small holes — those the steps
// before opened included — filled as Fill holes fills them. What is left
// is found again and reported, never assumed gone.

import { boundaryLoops } from './boundary'
import { compactEdit, composeVertexMaps, type EditedMesh } from './edit'
import { fillHoles, type FillMode } from './fillHoles'
import type { Vec3 } from '../../../src/core/types'
import type { Words } from '../../../src/i18n'
import { msg } from '../words'

export type DefectKind =
  | 'nonManifoldEdges'
  | 'nonManifoldVertices'
  | 'duplicateTriangles'
  | 'degenerateTriangles'
  | 'flippedTriangles'
  | 'smallHoles'
  | 'smallPieces'

/** The kinds, in the order a repair takes them. */
export const DEFECT_KINDS: readonly DefectKind[] = [
  'degenerateTriangles',
  'duplicateTriangles',
  'nonManifoldEdges',
  'nonManifoldVertices',
  'flippedTriangles',
  'smallPieces',
  'smallHoles',
]

export interface DoctorSizes {
  /** A rim shorter round than this is a small hole, mm. */
  holePerimeter: number
  /** A piece smaller across than this is a small piece, mm. */
  pieceSize: number
}

/** One kind's faults: how many, and where the first `limit` of them lie —
 *  three floats each: an edge's middle, a vertex, a triangle's middle. */
export interface DefectPlaces {
  count: number
  at: Float32Array
}

export interface SmallHole {
  /** The rim's number, as listRims numbers it — fill_holes { holes } takes it. */
  number: number
  perimeter: number
  centre: Vec3
}

export interface SmallPiece {
  /** Across its bounding box, mm, and its triangles. */
  size: number
  triangles: number
  centre: Vec3
}

export interface MeshDiagnosis {
  nonManifoldEdges: DefectPlaces
  nonManifoldVertices: DefectPlaces
  duplicateTriangles: DefectPlaces
  degenerateTriangles: DefectPlaces
  flippedTriangles: DefectPlaces
  smallHoles: { count: number; holes: SmallHole[] }
  smallPieces: { count: number; pieces: SmallPiece[] }
}

/** Every kind's count alone. */
export type DefectCounts = Record<DefectKind, number>

export function countsOf(d: MeshDiagnosis): DefectCounts {
  const out = {} as DefectCounts
  for (const k of DEFECT_KINDS) out[k] = d[k].count
  return out
}

// ---- Finding them -----------------------------------------------------------------

/** Find every fault of every kind; places listed up to `limit` a kind. */
export function diagnoseMesh(
  positions: Float32Array,
  indices: Uint32Array,
  vertexCount: number,
  sizes: DoctorSizes,
  limit = 50,
): MeshDiagnosis {
  checkSizes(sizes)
  const triangles = indices.length / 3
  const places = () => ({ count: 0, list: [] as number[] })
  const add = (p: { count: number; list: number[] }, x: number, y: number, z: number) => {
    if (p.count < limit) p.list.push(x, y, z)
    p.count++
  }
  const out = (p: { count: number; list: number[] }): DefectPlaces => ({ count: p.count, at: new Float32Array(p.list) })
  const mid = (t: number): Vec3 => triangleMiddle(positions, indices, t)

  const degenerate = places()
  const flat = degenerateMask(positions, indices)
  for (let t = 0; t < triangles; t++) if (flat[t]) add(degenerate, ...mid(t))

  const duplicate = places()
  const dup = duplicateMask(indices, vertexCount)
  for (let t = 0; t < triangles; t++) if (dup[t]) add(duplicate, ...mid(t))

  const nonManifold = places()
  const edges = edgeTable(indices, vertexCount)
  edges.each((a, b, tris) => {
    if (tris.length <= 2) return
    add(nonManifold, (positions[a * 3] + positions[b * 3]) / 2, (positions[a * 3 + 1] + positions[b * 3 + 1]) / 2, (positions[a * 3 + 2] + positions[b * 3 + 2]) / 2)
  })

  const bowTie = places()
  for (const v of bowTies(indices, vertexCount)) add(bowTie, positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2])

  const flipped = places()
  const turn = minorityWinding(indices, vertexCount, edges)
  for (let t = 0; t < triangles; t++) if (turn[t]) add(flipped, ...mid(t))

  const holes: SmallHole[] = []
  let holeCount = 0
  boundaryLoops(indices, vertexCount).loops.forEach((loop, i) => {
    const perimeter = loopPerimeter(positions, loop.vertices)
    if (!(perimeter < sizes.holePerimeter)) return
    holeCount++
    if (holes.length < limit) holes.push({ number: i + 1, perimeter, centre: loopCentre(positions, loop.vertices) })
  })

  const pieces: SmallPiece[] = []
  let pieceCount = 0
  for (const p of piecesOf(positions, indices, vertexCount)) {
    if (!(p.size < sizes.pieceSize)) continue
    pieceCount++
    if (pieces.length < limit) pieces.push({ size: p.size, triangles: p.triangles, centre: p.centre })
  }

  return {
    nonManifoldEdges: out(nonManifold),
    nonManifoldVertices: out(bowTie),
    duplicateTriangles: out(duplicate),
    degenerateTriangles: out(degenerate),
    flippedTriangles: out(flipped),
    smallHoles: { count: holeCount, holes },
    smallPieces: { count: pieceCount, pieces },
  }
}

function checkSizes(sizes: DoctorSizes): void {
  if (!(sizes.holePerimeter > 0)) throw new Error('The hole perimeter must be more than zero.')
  if (!(sizes.pieceSize > 0)) throw new Error('The piece size must be more than zero.')
}

/** A triangle is flat when its height over its longest edge is under this,
 *  or under the coordinates' own float precision. */
const FLAT_RATIO = 1e-6

/** 1 for every triangle with no area: a corner repeated, or its height over
 *  its longest edge under FLAT_RATIO or under the precision the
 *  coordinates are held to (a few float32 steps at the mesh's size). */
export function degenerateMask(positions: Float32Array, indices: Uint32Array): Uint8Array {
  let extent = 0
  for (let i = 0; i < positions.length; i++) extent = Math.max(extent, Math.abs(positions[i]))
  const floor = 4 * 2 ** -23 * extent
  const out = new Uint8Array(indices.length / 3)
  for (let t = 0; t < out.length; t++) {
    const a = indices[t * 3], b = indices[t * 3 + 1], c = indices[t * 3 + 2]
    if (a === b || b === c || c === a) {
      out[t] = 1
      continue
    }
    const { height, longest } = shape(positions, a, b, c)
    if (height < Math.max(FLAT_RATIO * longest, floor)) out[t] = 1
  }
  return out
}

/** A triangle's longest edge and its height over it. */
function shape(p: Float32Array, a: number, b: number, c: number): { height: number; longest: number } {
  const ux = p[b * 3] - p[a * 3], uy = p[b * 3 + 1] - p[a * 3 + 1], uz = p[b * 3 + 2] - p[a * 3 + 2]
  const vx = p[c * 3] - p[a * 3], vy = p[c * 3 + 1] - p[a * 3 + 1], vz = p[c * 3 + 2] - p[a * 3 + 2]
  const twice = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx)
  const longest = Math.max(Math.hypot(ux, uy, uz), Math.hypot(vx, vy, vz), Math.hypot(vx - ux, vy - uy, vz - uz))
  return { height: longest > 0 ? twice / longest : 0, longest }
}

/** 1 for every triangle whose three corners an earlier one has, either way
 *  round — the first of each set stays unmarked. */
function duplicateMask(indices: Uint32Array, vertexCount: number): Uint8Array {
  const out = new Uint8Array(indices.length / 3)
  const seen = new Map<number, number[]>()
  for (let t = 0; t < out.length; t++) {
    let a = indices[t * 3], b = indices[t * 3 + 1], c = indices[t * 3 + 2]
    if (a === b || b === c || c === a) continue
    if (a > b) [a, b] = [b, a]
    if (b > c) [b, c] = [c, b]
    if (a > b) [a, b] = [b, a]
    const key = a * vertexCount + b
    const thirds = seen.get(key)
    if (!thirds) seen.set(key, [c])
    else if (thirds.includes(c)) out[t] = 1
    else thirds.push(c)
  }
  return out
}

/** The mesh's edges, each with the triangles on it and which way each walks
 *  it — grouped by their lower vertex, without a map over all of them. */
interface EdgeTable {
  /** Every edge once, lower vertex first, with its triangles (in the
   *  mesh's order) and for each whether it walks a → b. */
  each(visit: (a: number, b: number, tris: number[], forward: boolean[]) => void): void
}

function edgeTable(indices: Uint32Array, vertexCount: number): EdgeTable {
  const offsets = new Uint32Array(vertexCount + 1)
  const triangles = indices.length / 3
  for (let t = 0; t < triangles; t++) {
    for (let k = 0; k < 3; k++) {
      const p = indices[t * 3 + k], q = indices[t * 3 + ((k + 1) % 3)]
      if (p !== q) offsets[Math.min(p, q) + 1]++
    }
  }
  for (let v = 0; v < vertexCount; v++) offsets[v + 1] += offsets[v]
  const hi = new Uint32Array(offsets[vertexCount])
  const tri = new Uint32Array(offsets[vertexCount])
  const fwd = new Uint8Array(offsets[vertexCount])
  const cursor = offsets.slice(0, vertexCount)
  for (let t = 0; t < triangles; t++) {
    for (let k = 0; k < 3; k++) {
      const p = indices[t * 3 + k], q = indices[t * 3 + ((k + 1) % 3)]
      if (p === q) continue
      const at = cursor[Math.min(p, q)]++
      hi[at] = Math.max(p, q)
      tri[at] = t
      fwd[at] = p < q ? 1 : 0
    }
  }
  return {
    each(visit) {
      for (let a = 0; a < vertexCount; a++) {
        const from = offsets[a], to = offsets[a + 1]
        const done = new Set<number>()
        for (let i = from; i < to; i++) {
          const b = hi[i]
          if (done.has(b)) continue
          done.add(b)
          const tris: number[] = []
          const forward: boolean[] = []
          for (let j = i; j < to; j++) {
            if (hi[j] !== b) continue
            tris.push(tri[j])
            forward.push(fwd[j] === 1)
          }
          visit(a, b, tris, forward)
        }
      }
    },
  }
}

/** Each vertex's triangles, CSR, the degenerate ones with a repeated corner
 *  left out. */
function vertexTriangles(indices: Uint32Array, vertexCount: number): { offsets: Uint32Array; list: Uint32Array } {
  const offsets = new Uint32Array(vertexCount + 1)
  const triangles = indices.length / 3
  const real = (t: number) => {
    const a = indices[t * 3], b = indices[t * 3 + 1], c = indices[t * 3 + 2]
    return a !== b && b !== c && c !== a
  }
  for (let t = 0; t < triangles; t++) if (real(t)) for (let k = 0; k < 3; k++) offsets[indices[t * 3 + k] + 1]++
  for (let v = 0; v < vertexCount; v++) offsets[v + 1] += offsets[v]
  const list = new Uint32Array(offsets[vertexCount])
  const cursor = offsets.slice(0, vertexCount)
  for (let t = 0; t < triangles; t++) if (real(t)) for (let k = 0; k < 3; k++) list[cursor[indices[t * 3 + k]]++] = t
  return { offsets, list }
}

/** The fans round vertex `v`: its triangles grouped by the edges out of v
 *  they share, each group in the mesh's order, the groups by their first. */
function fansAt(indices: Uint32Array, v: number, tris: ArrayLike<number>): number[][] {
  const n = tris.length
  const parent = Array.from({ length: n }, (_, i) => i)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])))
  const others = (t: number) => [0, 1, 2].map((k) => indices[t * 3 + k]).filter((u) => u !== v)
  for (let i = 0; i < n; i++) {
    const oi = others(tris[i])
    for (let j = i + 1; j < n; j++) {
      const oj = others(tris[j])
      if (oi.some((u) => oj.includes(u))) {
        const ri = find(i), rj = find(j)
        if (ri !== rj) parent[Math.max(ri, rj)] = Math.min(ri, rj)
      }
    }
  }
  const groups = new Map<number, number[]>()
  for (let i = 0; i < n; i++) {
    const r = find(i)
    const g = groups.get(r)
    if (g) g.push(tris[i])
    else groups.set(r, [tris[i]])
  }
  return [...groups.values()].sort((p, q) => p[0] - q[0])
}

/** The vertices the triangles round them reach as more than one fan. */
function bowTies(indices: Uint32Array, vertexCount: number): number[] {
  const vt = vertexTriangles(indices, vertexCount)
  const out: number[] = []
  for (let v = 0; v < vertexCount; v++) {
    const tris = vt.list.subarray(vt.offsets[v], vt.offsets[v + 1])
    if (tris.length >= 2 && fansAt(indices, v, tris).length > 1) out.push(v)
  }
  return out
}

/**
 * 1 for each triangle wound against the rest of its stretch of surface:
 * the triangles joined across edges exactly two of them share, given a
 * side each by walking out from the first — across an edge both walk the
 * same way, the side changes — and the fewer side marked (on a tie, the
 * side the first is not on). A surface that cannot agree all round (a
 * Möbius band) keeps the first side found.
 */
function minorityWinding(indices: Uint32Array, vertexCount: number, edges = edgeTable(indices, vertexCount)): Uint8Array {
  const triangles = indices.length / 3
  // Each triangle's neighbours across its manifold edges, and whether the
  // two walk the edge the same way.
  const nbOffsets = new Uint32Array(triangles + 1)
  const pairs: [number, number, boolean][] = []
  edges.each((_a, _b, tris, forward) => {
    if (tris.length !== 2 || tris[0] === tris[1]) return
    pairs.push([tris[0], tris[1], forward[0] === forward[1]])
    nbOffsets[tris[0] + 1]++
    nbOffsets[tris[1] + 1]++
  })
  for (let t = 0; t < triangles; t++) nbOffsets[t + 1] += nbOffsets[t]
  const nb = new Uint32Array(nbOffsets[triangles])
  const same = new Uint8Array(nbOffsets[triangles])
  const cursor = nbOffsets.slice(0, triangles)
  for (const [p, q, s] of pairs) {
    let i = cursor[p]++
    nb[i] = q
    same[i] = s ? 1 : 0
    i = cursor[q]++
    nb[i] = p
    same[i] = s ? 1 : 0
  }
  const side = new Int8Array(triangles).fill(-1)
  const out = new Uint8Array(triangles)
  const queue = new Uint32Array(triangles)
  for (let seed = 0; seed < triangles; seed++) {
    if (side[seed] >= 0) continue
    side[seed] = 0
    let head = 0, tail = 0
    queue[tail++] = seed
    const members: number[] = []
    while (head < tail) {
      const t = queue[head++]
      members.push(t)
      for (let i = nbOffsets[t]; i < nbOffsets[t + 1]; i++) {
        const u = nb[i]
        if (side[u] >= 0) continue
        side[u] = side[t] ^ same[i]
        queue[tail++] = u
      }
    }
    let ones = 0
    for (const t of members) ones += side[t]
    const flip = ones <= members.length - ones ? 1 : 0
    for (const t of members) if (side[t] === flip) out[t] = 1
  }
  return out
}

interface Piece {
  size: number
  triangles: number
  centre: Vec3
  /** The root vertex the piece is kept under. */
  root: number
}

/** The mesh's connected pieces (corners joined by triangles), in the order
 *  of their lowest vertex, and a find for each vertex's piece. */
function piecesOf(positions: Float32Array, indices: Uint32Array, vertexCount: number): Piece[] & { find: (v: number) => number } {
  const parent = new Int32Array(vertexCount)
  for (let v = 0; v < vertexCount; v++) parent[v] = v
  const find = (v: number): number => {
    while (parent[v] !== v) {
      parent[v] = parent[parent[v]]
      v = parent[v]
    }
    return v
  }
  for (let t = 0; t < indices.length; t += 3) {
    for (let k = 1; k < 3; k++) {
      const a = find(indices[t]), b = find(indices[t + k])
      if (a !== b) parent[Math.max(a, b)] = Math.min(a, b)
    }
  }
  const box = new Map<number, { min: Vec3; max: Vec3; triangles: number }>()
  for (let t = 0; t < indices.length; t += 3) {
    const r = find(indices[t])
    let b = box.get(r)
    if (!b) box.set(r, (b = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity], triangles: 0 }))
    b.triangles++
    for (let k = 0; k < 3; k++) {
      const v = indices[t + k]
      for (let c = 0; c < 3; c++) {
        const x = positions[v * 3 + c]
        if (x < b.min[c]) b.min[c] = x
        if (x > b.max[c]) b.max[c] = x
      }
    }
  }
  const list = [...box.entries()]
    .sort((p, q) => p[0] - q[0])
    .map(([root, b]) => ({
      root,
      triangles: b.triangles,
      size: Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]),
      centre: [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2] as Vec3,
    }))
  return Object.assign(list, { find })
}

function triangleMiddle(p: Float32Array, idx: Uint32Array, t: number): Vec3 {
  const a = idx[t * 3] * 3, b = idx[t * 3 + 1] * 3, c = idx[t * 3 + 2] * 3
  return [(p[a] + p[b] + p[c]) / 3, (p[a + 1] + p[b + 1] + p[c + 1]) / 3, (p[a + 2] + p[b + 2] + p[c + 2]) / 3]
}

function loopPerimeter(p: Float32Array, loop: Uint32Array): number {
  let s = 0
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i] * 3, b = loop[(i + 1) % loop.length] * 3
    s += Math.hypot(p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2])
  }
  return s
}

function loopCentre(p: Float32Array, loop: Uint32Array): Vec3 {
  let x = 0, y = 0, z = 0
  for (const v of loop) {
    x += p[v * 3] / loop.length
    y += p[v * 3 + 1] / loop.length
    z += p[v * 3 + 2] / loop.length
  }
  return [x, y, z]
}

// ---- Repairing them ------------------------------------------------------------------

export interface RepairReport {
  /** Each kind's count before, what the repair did about it (triangles
   *  collapsed, flipped or dropped, vertices split, pieces taken off,
   *  holes filled), and the count found after — every kind, named or not,
   *  since one repair can make or mend another kind. */
  before: DefectCounts
  fixed: Partial<DefectCounts>
  after: DefectCounts
  /** Small holes the fill could not close. */
  unfilled: number
}

export interface RepairSettings extends DoctorSizes {
  /** The kinds to repair; every kind when absent. */
  kinds?: readonly DefectKind[]
  /** The patch small holes are filled with. */
  patch: FillMode
}

type Working = { positions: Float32Array; indices: Uint32Array; vertexCount: number; map: Int32Array }

/**
 * Repair the mesh's faults of the kinds asked, as one edit — the scan's
 * vertices that stay keep their places and are carried by `vertexMap`.
 * Refused when there is nothing of those kinds to repair.
 */
export function repairMesh(
  positions: Float32Array,
  indices: Uint32Array,
  vertexCount: number,
  settings: RepairSettings,
  onProgress?: (text: Words) => void,
): EditedMesh & { report: RepairReport } {
  checkSizes(settings)
  const kinds = new Set(settings.kinds ?? DEFECT_KINDS)
  for (const k of kinds) if (!DEFECT_KINDS.includes(k)) throw new Error(`There is no defect kind "${k}".`)
  const before = countsOf(diagnoseMesh(positions, indices, vertexCount, settings, 0))
  if ([...kinds].every((k) => before[k] === 0)) throw new Error('The mesh has none of those faults — nothing to repair.')

  const identity = new Int32Array(vertexCount)
  for (let v = 0; v < vertexCount; v++) identity[v] = v
  let w: Working = { positions, indices, vertexCount, map: identity }
  const apply = (e: EditedMesh) => {
    w = { positions: e.positions, indices: e.indices, vertexCount: e.positions.length / 3, map: composeVertexMaps(w.map, e.vertexMap) }
  }
  const fixed: Partial<DefectCounts> = {}
  let unfilled = 0

  if (kinds.has('degenerateTriangles') && before.degenerateTriangles > 0) {
    onProgress?.(msg('mesh.doctor.progress.degenerate'))
    const r = mendDegenerate(w.positions, w.indices, w.vertexCount)
    apply(r)
    fixed.degenerateTriangles = r.mended
  }
  if (kinds.has('duplicateTriangles')) {
    const dup = duplicateMask(w.indices, w.vertexCount)
    const n = dup.reduce((s, x) => s + x, 0)
    if (n > 0) {
      onProgress?.(msg('mesh.doctor.progress.duplicate'))
      apply(dropTriangles(w, dup))
      fixed.duplicateTriangles = n
    }
  }
  if (kinds.has('nonManifoldEdges')) {
    const drop = new Uint8Array(w.indices.length / 3)
    let n = 0
    edgeTable(w.indices, w.vertexCount).each((_a, _b, tris, forward) => {
      if (tris.length <= 2) return
      // The pair kept: the first triangle and the first after it that walks
      // the edge the other way — or, with none, the next.
      let partner = forward.findIndex((f, i) => i > 0 && f !== forward[0])
      if (partner < 0) partner = 1
      tris.forEach((t, i) => {
        if (i !== 0 && i !== partner && !drop[t]) {
          drop[t] = 1
          n++
        }
      })
    })
    if (n > 0) {
      onProgress?.(msg('mesh.doctor.progress.edges'))
      apply(dropTriangles(w, drop))
      fixed.nonManifoldEdges = n
    }
  }
  if (kinds.has('nonManifoldVertices')) {
    const r = splitBowTies(w.positions, w.indices, w.vertexCount)
    if (r.split > 0) {
      onProgress?.(msg('mesh.doctor.progress.vertices'))
      apply(r)
      fixed.nonManifoldVertices = r.split
    }
  }
  if (kinds.has('flippedTriangles')) {
    const turn = minorityWinding(w.indices, w.vertexCount)
    const n = turn.reduce((s, x) => s + x, 0)
    if (n > 0) {
      onProgress?.(msg('mesh.doctor.progress.flipped'))
      const out = w.indices.slice()
      for (let t = 0; t < turn.length; t++) {
        if (!turn[t]) continue
        const b = out[t * 3 + 1]
        out[t * 3 + 1] = out[t * 3 + 2]
        out[t * 3 + 2] = b
      }
      const same = new Int32Array(w.vertexCount)
      for (let v = 0; v < w.vertexCount; v++) same[v] = v
      apply({ positions: w.positions, indices: out, vertexMap: same })
      fixed.flippedTriangles = n
    }
  }
  if (kinds.has('smallPieces')) {
    const pieces = piecesOf(w.positions, w.indices, w.vertexCount)
    const small = new Set(pieces.filter((p) => p.size < settings.pieceSize).map((p) => p.root))
    // Never the whole mesh: with every piece small, the largest stays.
    if (small.size === pieces.length && pieces.length > 0) {
      const largest = pieces.reduce((p, q) => (q.size > p.size ? q : p))
      small.delete(largest.root)
    }
    if (small.size > 0) {
      onProgress?.(msg('mesh.doctor.progress.pieces'))
      const drop = new Uint8Array(w.indices.length / 3)
      for (let t = 0; t < drop.length; t++) if (small.has(pieces.find(w.indices[t * 3]))) drop[t] = 1
      apply(dropTriangles(w, drop))
      fixed.smallPieces = small.size
    }
  }
  if (kinds.has('smallHoles')) {
    const numbers: number[] = []
    boundaryLoops(w.indices, w.vertexCount).loops.forEach((loop, i) => {
      if (loopPerimeter(w.positions, loop.vertices) < settings.holePerimeter) numbers.push(i + 1)
    })
    if (numbers.length > 0) {
      const filled = fillHoles(w.positions, w.indices, w.vertexCount, 1, settings.patch, onProgress, undefined, numbers)
      apply(filled)
      fixed.smallHoles = filled.report.filled
      unfilled = filled.report.failed
    }
  }
  if (Object.keys(fixed).length === 0) throw new Error('The mesh has none of those faults that can be repaired.')

  const after = countsOf(diagnoseMesh(w.positions, w.indices, w.vertexCount, settings, 0))
  return { positions: w.positions, indices: w.indices, vertexMap: w.map, report: { before, fixed, after, unfilled } }
}

function dropTriangles(w: Working, drop: Uint8Array): EditedMesh {
  const kept: number[] = []
  for (let t = 0; t < drop.length; t++) if (!drop[t]) kept.push(w.indices[t * 3], w.indices[t * 3 + 1], w.indices[t * 3 + 2])
  return compactEdit(w.positions, Uint32Array.from(kept), w.vertexCount)
}

/**
 * Triangles with no area mended: one with an edge far shorter than the
 * others (under a tenth of its longest) has that edge collapsed — its two
 * ends made one, at the lower-numbered one's place, which takes the
 * triangle on the other side of it too; one with a corner lying on its
 * long edge has that edge flipped to the corner across it, which makes two
 * good triangles of the pair. A repeated corner goes with the triangle.
 * What no flip can mend (an edge with no other triangle, or a flip that
 * would fold) is left, and counted again after.
 */
function mendDegenerate(positions: Float32Array, indices: Uint32Array, vertexCount: number): EditedMesh & { mended: number } {
  const flat = degenerateMask(positions, indices)
  const before = flat.reduce((s, x) => s + x, 0)
  // Collapses, by union-find onto the lower vertex.
  const parent = new Int32Array(vertexCount)
  for (let v = 0; v < vertexCount; v++) parent[v] = v
  const find = (v: number): number => {
    while (parent[v] !== v) {
      parent[v] = parent[parent[v]]
      v = parent[v]
    }
    return v
  }
  const len = (a: number, b: number) =>
    Math.hypot(positions[a * 3] - positions[b * 3], positions[a * 3 + 1] - positions[b * 3 + 1], positions[a * 3 + 2] - positions[b * 3 + 2])
  for (let t = 0; t < flat.length; t++) {
    if (!flat[t]) continue
    const c = [indices[t * 3], indices[t * 3 + 1], indices[t * 3 + 2]]
    const e = [len(c[0], c[1]), len(c[1], c[2]), len(c[2], c[0])]
    const longest = Math.max(...e)
    const k = e.indexOf(Math.min(...e))
    if (!(e[k] < 0.1 * longest) && longest > 0) continue
    const p = find(c[k]), q = find(c[(k + 1) % 3])
    if (p !== q) parent[Math.max(p, q)] = Math.min(p, q)
  }
  let idx: number[] = []
  for (let t = 0; t < flat.length; t++) {
    const a = find(indices[t * 3]), b = find(indices[t * 3 + 1]), c = find(indices[t * 3 + 2])
    if (a === b || b === c || c === a) continue
    idx.push(a, b, c)
  }

  // Flips, a few passes: each triangle changed at most once a pass.
  for (let pass = 0; pass < 4; pass++) {
    const tri = Uint32Array.from(idx)
    const caps = degenerateMask(positions, tri)
    if (!caps.some((x) => x)) break
    const owner = new Map<number, number>()
    const key = (a: number, b: number) => a * vertexCount + b
    for (let t = 0; t < tri.length / 3; t++) for (let k = 0; k < 3; k++) owner.set(key(tri[t * 3 + k], tri[t * 3 + ((k + 1) % 3)]), t)
    const touched = new Uint8Array(tri.length / 3)
    let flips = 0
    for (let t = 0; t < caps.length; t++) {
      if (!caps[t] || touched[t]) continue
      const c3 = [tri[t * 3], tri[t * 3 + 1], tri[t * 3 + 2]]
      const e = [len(c3[0], c3[1]), len(c3[1], c3[2]), len(c3[2], c3[0])]
      const k = e.indexOf(Math.max(...e))
      const a = c3[k], b = c3[(k + 1) % 3], c = c3[(k + 2) % 3]
      const u = owner.get(key(b, a))
      if (u === undefined || touched[u] || u === t) continue
      let d = -1
      for (let j = 0; j < 3; j++) {
        const v = tri[u * 3 + j]
        if (v !== a && v !== b) d = v
      }
      if (d < 0 || d === c || owner.has(key(c, d)) || owner.has(key(d, c))) continue
      // The pair after: (c, a, d) and (d, b, c) — each must have area, and
      // face as the neighbour did.
      const n0 = normalOf(positions, b, a, d)
      const n1 = normalOf(positions, c, a, d)
      const n2 = normalOf(positions, d, b, c)
      const ok = (n: Vec3 | null) => n !== null && n[0] * n0![0] + n[1] * n0![1] + n[2] * n0![2] > 0
      if (!n0 || !ok(n1) || !ok(n2)) continue
      const s1 = shape(positions, c, a, d)
      const s2 = shape(positions, d, b, c)
      if (s1.height < FLAT_RATIO * s1.longest || s2.height < FLAT_RATIO * s2.longest) continue
      tri.set([c, a, d], t * 3)
      tri.set([d, b, c], u * 3)
      touched[t] = touched[u] = 1
      flips++
    }
    idx = Array.from(tri)
    if (flips === 0) break
  }

  const edited = compactEdit(positions, Uint32Array.from(idx), vertexCount)
  // A vertex collapsed onto another goes where that one went.
  for (let v = 0; v < vertexCount; v++) if (find(v) !== v) edited.vertexMap[v] = edited.vertexMap[find(v)]
  const after = degenerateMask(edited.positions, edited.indices).reduce((s, x) => s + x, 0)
  return { ...edited, mended: Math.max(0, before - after) }
}

function normalOf(p: Float32Array, a: number, b: number, c: number): Vec3 | null {
  const ux = p[b * 3] - p[a * 3], uy = p[b * 3 + 1] - p[a * 3 + 1], uz = p[b * 3 + 2] - p[a * 3 + 2]
  const vx = p[c * 3] - p[a * 3], vy = p[c * 3 + 1] - p[a * 3 + 1], vz = p[c * 3 + 2] - p[a * 3 + 2]
  const n: Vec3 = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
  const l = Math.hypot(...n)
  return l > 0 ? [n[0] / l, n[1] / l, n[2] / l] : null
}

/** Every bow tie split: each fan past the first round a vertex given a
 *  vertex of its own at the same place, numbered on from the mesh's. */
function splitBowTies(positions: Float32Array, indices: Uint32Array, vertexCount: number): EditedMesh & { split: number } {
  const vt = vertexTriangles(indices, vertexCount)
  const out = indices.slice()
  const extra: number[] = []
  let split = 0
  for (let v = 0; v < vertexCount; v++) {
    const tris = vt.list.subarray(vt.offsets[v], vt.offsets[v + 1])
    if (tris.length < 2) continue
    const fans = fansAt(indices, v, tris)
    if (fans.length < 2) continue
    split++
    for (let f = 1; f < fans.length; f++) {
      const copy = vertexCount + extra.length / 3
      extra.push(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2])
      for (const t of fans[f]) for (let k = 0; k < 3; k++) if (out[t * 3 + k] === v) out[t * 3 + k] = copy
    }
  }
  const all = new Float32Array(positions.length + extra.length)
  all.set(positions)
  all.set(extra, positions.length)
  return { ...compactEdit(all, out, vertexCount), split }
}
