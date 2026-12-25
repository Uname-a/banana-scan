// SPDX-License-Identifier: AGPL-3.0-only
// A patch network laid out evenly over a whole closed scan, so that it
// always closes. The layout by creases (networkAuto.ts) closes where the
// creases do, and the one by a region's ends (regionLayout.ts) only where
// nothing goes through it; a bone, a casting, a handle, a scan of anything
// else is laid out here by its surface alone:
//
// 1. The scan's own mesh, closed (regionMesh.ts), is coarsened by taking
//    edges away, turning and splitting them (coarseMesh.ts), which never
//    changes how it is joined, until its edges are as long as a patch is to
//    be: long where the scan is flat, shorter than the bend where it bends.
//    What is left is a few hundred triangles that close as the scan does,
//    with its handles.
// 2. The triangles are taken two by two for four-sided cells. A closed
//    triangle mesh has always such a pairing with none left over
//    (Petersen: its triangles, joined over their edges, make a cubic graph
//    without bridges); of them, one of well-shaped cells is looked for,
//    their sides along the way the scan bends.
// 3. The cells' corners are spread along the scan, and each side drawn on it
//    between its corners.
// 4. Each cell's surface over its four sides (Coons) is put on the scan, and
//    every point of the scan goes to the place of these surfaces nearest it
//    that faces its way — so a thin wall's two faces are never taken for one
//    — and to none where that is far off: a wall no cell faces.
//
// Through all of it no triangle or cell may come to stand off the scan by
// more than a round its size does (OnScan.off): the coarse mesh else spans a
// blind bore's mouth, or lies back to back with itself across it, and the
// patches there stood 3 to 5 mm off, on a bolt 142 mm.
//
// Sharp edges the layout is given (the scan's creases) are kept as sides:
// they are lines of the scan's mesh that the coarsening goes along and never
// across, each region between them given an even count of triangles so that
// it pairs up by itself. Where one still does not, a piece of an edge is let
// go and lies inside a patch — the network closes all the same.
//
// The patches' joining is the coarse mesh's own: each side is one curve
// between two cells whatever the points are, so the network closes by its
// construction, and how well it follows the scan is the fit's to say. The
// kernel still finds no solid in it where two corners fall on one spot, at a
// slit of no width (a CAD mesh's slivers).

import { closestOnTriangle, emptyHit, NominalSurface } from '../../../src/core/deviation/surface'
import { ScanPaths } from '../../../src/core/geometry/scanPath'
import type { Vec3 } from '../../../src/core/types'
import { LOST_LIMITS, missedOf, offLimit } from './bodyCheck'
import { CoarseMesh, next, prev } from './coarseMesh'
import type { NetworkNode } from './features'
import { MinHeap } from './minHeap'
import { pairTriangles } from './pairTriangles'
import type { LaidCell, LaidCurve } from './regionLayout'
import type { RegionMesh } from './regionMesh'
import { checkTime } from './timeLimit'

export interface EvenOptions {
  /** About how many patches; by the scan's bends when not given. */
  patches?: number
  /** Sharp edges to keep as sides, each a run of points on the scan. Those
   *  that meet do so in one point. */
  folds?: Vec3[][]
}

export interface EvenLayout {
  nodes: NetworkNode[]
  curves: LaidCurve[]
  cells: LaidCell[]
}

/** The scan is coarsened to no more vertices than this before its bends are
 *  read: they are read over edges longer than its noise. */
const MIDDLE_VERTICES = 24_000
/** A patch is as long as the scan's bend there is round (radius × this, a
 *  turn of so many radians), */
const BEND_TURN = 1.1
/** at the most this share of the part's size, and at the least so many of
 *  the scan's edges. */
const LONGEST_SHARE = 1 / 5
const LEAST_EDGES = 5
/** No more patches than about this when no count is asked: the kernel's time
 *  is in their number, some five minutes at a thousand. */
const MOST_PATCHES = 400
/** The most spans a side gets in the fit. A strip of an even net runs right
 *  round the part, so one patch's spans are given to all along it: at up to
 *  20 the unknowns doubled every round, past a million on a flange. */
export const EVEN_SPANS = 8
/** The flattest this share of the scan reads what its noise bends it by; the
 *  most of it is under so many times that. */
const FLAT_SHARE = 0.1
const NOISE_OVER = 1.5
/** Where a layout went past something of the scan, a pin or a blind hole
 *  thinner than the least patch, it is laid out again with patches there of
 *  so many of the scan's edges — four of them round a pin of four edges
 *  across, then of three — while that finds more of it (LOST_LIMITS). */
const FINER_EDGES = [3, 2]
/** And how fast a patch's length grows away from such a place: at GRADE each
 *  has some 25 small ones round it, and a bolt's thread, a little lost at
 *  sixteen places, 400 more in all; at this, a third of them. */
const FINER_GRADE = 1
/** All such places have no more patches than about this between them. */
const FINER_PATCHES = 300
/** How fast a patch's length may grow along the scan. */
const GRADE = 0.5
/** A side along a sharp edge turns by no more than this many radians. */
const FOLD_TURN = 1
/** Two sharp edges meeting at less than this many degrees off straight on
 *  are one. */
const STRAIGHT_DEG = 35
/** A place of the scan faces a way that is within this of its normal, as a
 *  cosine (some 70°). */
const FACING = 0.35
/** The middle of a coarse triangle or a cell stands off the scan by no more
 *  than this share of its size: over a round of BEND_TURN it is 0.14. */
const OFF_SHARE = 0.2
/** Pieces round a corner further than this off their mean, as a cosine (some
 *  70°), make it a rim, and how near what replaces it stays to one, as a
 *  share of the size. */
const RIM = 0.35
const RIM_SHARE = 0.03
/** Rounds of evening the coarse mesh out, and the cells' corners. */
const EVEN_ROUNDS = 8
const CORNER_ROUNDS = 12
/** Turns of drawing flat where the coarse mesh lies over itself. */
const UNFOLD_TURNS = 3
/** The points a side is drawn through. */
const RUN = 32
/** The least cosine between two steps of a side, and the most its way may be
 *  of the straight one: more is a side that turned back on itself. */
const STEADY = 0.5
const STRAYED = 1.8
/** Corners are not spread nearer each other than this share of the furthest
 *  one beside them. */
const APART = 0.25
/** Two corners nearer than this share of the scan's edges are one. */
const ONE_PLACE = 0.25
/** A sharp edge nearer another than this many of the scan's edges is it. */
const ONE_LINE = 0.5
/** A cell's own surface is sampled so many times each way to place points. */
const GRID = 12
/** The scan's points the patches are fitted to at the most. */
const MOST_POINTS = 250_000
/** A cell of fewer has points of its own surface too. */
const FEW_POINTS = 60

const at3 = (p: ArrayLike<number>, i: number): Vec3 => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]
const sub = (a: ArrayLike<number>, b: ArrayLike<number>): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: ArrayLike<number>, b: ArrayLike<number>): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const dist = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
const unit = (a: ArrayLike<number>): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}

/** The layout of a closed mesh of one piece, whatever its handles; or why
 *  there is none. */
export function evenLayout(m: RegionMesh, opts: EvenOptions = {}): EvenLayout | string {
  const full = compact(m)
  const scan = new ScanPaths(full.positions, full.indices)
  const fine = new CoarseMesh(full.positions, full.indices)
  if (!fine.closed()) return 'The scan does not close.'
  const folds = single(opts.folds ?? [], m.edge)
  const lines = new FoldLines(folds, m.edge)
  embed(fine, scan, lines, folds, m.edge)
  const normals = vertexNormals(fine)
  const on = new OnScan(full.positions, full.indices, m.edge)
  /** One layout, its patches no longer than `most` at each of the scan's
   *  points, and what of the scan it went past. */
  const once = (from: CoarseMesh, most?: Float64Array): Laid | string => {
    // Down to edges the bends can be read over.
    const middle = coarsened(from, normals.slice(), most)
    const sizes = patchSizes(middle, m, lines, opts.patches)
    coarsen(middle, sizes, on)
    const coarse = evened(middle, sizes, on, lines)
    const pairs = pairTriangles(coarse.mesh, coarse.bends)
    if (typeof pairs === 'string') return pairs
    const quads = withoutDoublets(pairs, coarse.mesh)
    spread(quads, coarse.mesh, on, lines)
    return drawn(quads, coarse.mesh, full, on, lines, limit)
  }
  const limit = offLimit(m)
  let best = once(fine.packed().mesh)
  if (typeof best === 'string') return best
  const most = new Float64Array(full.positions.length / 3).fill(Infinity)
  for (const edges of FINER_EDGES) {
    const lost = lostOf(full, best.off, LOST_LIMITS * limit)
    if (lost.area === 0) break
    const size = Math.max(edges * m.edge, Math.sqrt(lost.area / FINER_PATCHES))
    lost.at.forEach((x, v) => {
      if (x) most[v] = size
    })
    const again = once(fine.packed().mesh, most)
    if (typeof again === 'string') break
    // Kept where it goes past less.
    if (lostOf(full, again.off, LOST_LIMITS * limit).area < lost.area) best = again
  }
  return best.layout
}

/** A layout and how far each of the scan's points lies off its cells, 0 for
 *  one within the limit. */
interface Laid {
  layout: EvenLayout
  off: Float32Array
}

/** The scan's points past the limit in one piece with one past `far`, and
 *  the area they are of. */
function lostOf(full: { positions: Float32Array; indices: Uint32Array }, off: Float32Array, far: number): { at: Uint8Array; area: number } {
  const at = new Uint8Array(off.length)
  for (let v = 0; v < off.length; v++) if (off[v] > far) at[v] = 1
  // Along the triangles to the end of each piece.
  for (let more = true; more;) {
    more = false
    for (let t = 0; t < full.indices.length; t += 3) {
      const v = [full.indices[t], full.indices[t + 1], full.indices[t + 2]]
      if (!v.some((x) => at[x] === 1)) continue
      for (const x of v) if (at[x] === 0 && off[x] > 0) {
        at[x] = 1
        more = true
      }
    }
  }
  return { at, area: missedOf(full, at, 0).area }
}

/** The sharp edges without those that only run beside a longer one, nearer
 *  than the scan can tell apart: the slivers of a CAD mesh give a bundle of
 *  them, whose corners lay a hundredth of a millimetre from each other and
 *  whose patches did not sew into a solid. */
function single(folds: readonly Vec3[][], edge: number): Vec3[][] {
  const length = (l: readonly Vec3[]) => l.reduce((s, p, i) => (i > 0 ? s + dist(p, l[i - 1]) : 0), 0)
  const kept: Vec3[][] = []
  for (const line of [...folds].sort((a, b) => length(b) - length(a))) {
    const near = kept.length > 0 ? new FoldLines(kept, edge) : null
    const beside = near !== null && line.every((p, i) => {
      const q = line[Math.min(i + 1, line.length - 1)]
      const mid = [0, 1, 2].map((k) => (p[k] + q[k]) / 2) as Vec3
      return near.at(p, ONE_LINE * edge) !== null && near.at(mid, ONE_LINE * edge) !== null
    })
    if (!beside) kept.push(line)
  }
  return kept
}

/** The mesh with only the vertices its triangles have. */
function compact(m: RegionMesh): { positions: Float32Array; indices: Uint32Array } {
  const to = new Int32Array(m.positions.length / 3).fill(-1)
  const p: number[] = []
  const t = new Uint32Array(m.indices.length)
  for (let i = 0; i < m.indices.length; i++) {
    const v = m.indices[i]
    if (to[v] < 0) {
      to[v] = p.length / 3
      p.push(m.positions[v * 3], m.positions[v * 3 + 1], m.positions[v * 3 + 2])
    }
    t[i] = to[v]
  }
  return { positions: Float32Array.from(p), indices: t }
}

function vertexNormals(c: CoarseMesh): Float64Array {
  const n = new Float64Array(c.vertices * 3)
  for (let f = 0; f * 3 < c.half; f++) {
    if (c.vert[f * 3] < 0) continue
    const x = c.cross(f)
    for (let k = 0; k < 3; k++) for (let a = 0; a < 3; a++) n[c.vert[f * 3 + k] * 3 + a] += x[a]
  }
  for (let v = 0; v < c.vertices; v++) {
    const l = Math.hypot(n[v * 3], n[v * 3 + 1], n[v * 3 + 2]) || 1
    for (let a = 0; a < 3; a++) n[v * 3 + a] /= l
  }
  return n
}

/** The sharp edges as lines to put points back onto. */
class FoldLines {
  private readonly cells = new Map<number, number[]>()
  private readonly a: Vec3[] = []
  private readonly b: Vec3[] = []
  private readonly bend: number[] = []
  private readonly cell: number

  constructor(lines: readonly Vec3[][], edge: number) {
    this.cell = 4 * edge
    for (const line of lines) {
      // How the line turns at each point, over a few of the scan's edges.
      const at = [0]
      for (let i = 1; i < line.length; i++) at.push(at[i - 1] + dist(line[i], line[i - 1]))
      const w = 4 * edge
      for (let i = 0; i + 1 < line.length; i++) {
        let j = i
        let k = i
        while (j > 0 && at[i] - at[j] < w) j--
        while (k + 1 < line.length && at[k] - at[i] < w) k++
        const [x, y] = [at[i] - at[j], at[k] - at[i]]
        const turn = x > w / 2 && y > w / 2 ? Math.acos(Math.max(-1, Math.min(1, dot(unit(sub(line[i], line[j])), unit(sub(line[k], line[i])))))) / ((x + y) / 2) : 0
        const id = this.a.length
        this.a.push(line[i])
        this.b.push(line[i + 1])
        this.bend.push(turn)
        const lo = [0, 1, 2].map((c) => Math.floor(Math.min(line[i][c], line[i + 1][c]) / this.cell))
        const hi = [0, 1, 2].map((c) => Math.floor(Math.max(line[i][c], line[i + 1][c]) / this.cell))
        for (let u = lo[0]; u <= hi[0]; u++) for (let v = lo[1]; v <= hi[1]; v++) for (let z = lo[2]; z <= hi[2]; z++) {
          const key = cellKey(u, v, z)
          const list = this.cells.get(key)
          if (list) list.push(id)
          else this.cells.set(key, [id])
        }
      }
    }
  }

  /** The nearest place on a line within reach, and how the line turns
   *  there, 1/mm. */
  at(p: ArrayLike<number>, reach: number): { point: Vec3; bend: number } | null {
    if (this.a.length === 0) return null
    const c = [0, 1, 2].map((k) => Math.floor(p[k] / this.cell))
    let best = reach
    let found: { point: Vec3; bend: number } | null = null
    for (let r = 0; r <= Math.ceil(reach / this.cell); r++) {
      if (found && best <= (r - 1) * this.cell) break
      for (let u = -r; u <= r; u++) for (let v = -r; v <= r; v++) for (let z = -r; z <= r; z++) {
        if (Math.max(Math.abs(u), Math.abs(v), Math.abs(z)) !== r) continue
        for (const i of this.cells.get(cellKey(c[0] + u, c[1] + v, c[2] + z)) ?? []) {
          const [a, b] = [this.a[i], this.b[i]]
          const d = sub(b, a)
          const dd = dot(d, d)
          const t = dd > 0 ? Math.max(0, Math.min(1, dot(sub(p, a), d) / dd)) : 0
          const q: Vec3 = [a[0] + t * d[0], a[1] + t * d[1], a[2] + t * d[2]]
          const off = dist(p, q)
          if (off < best) {
            best = off
            found = { point: q, bend: this.bend[i] }
          }
        }
      }
    }
    return found
  }
}

const cellKey = (u: number, v: number, z: number) => (u + 2 ** 16) * 2 ** 34 + (v + 2 ** 16) * 2 ** 17 + (z + 2 ** 16)

/** The sharp edges taken for lines of the mesh: the way along its edges from
 *  each one's points to the next, its vertices then put on it. */
function embed(c: CoarseMesh, scan: ScanPaths, lines: FoldLines, folds: readonly Vec3[][], edge: number): void {
  const nearest = (p: Vec3): number => {
    const got = scan.closest(p)
    if (!got) return -1
    let best = -1
    let off = Infinity
    for (let k = 0; k < 3; k++) {
      const v = scan.indices[got.triangle * 3 + k]
      const d = dist(at3(scan.positions, v), p)
      if (d < off) [off, best] = [d, v]
    }
    return best
  }
  const ends = new Map<number, Vec3[]>()
  const wide: number[] = []
  for (const line of folds) {
    if (line.length < 2) continue
    const way: number[] = []
    let since = Infinity
    line.forEach((p, i) => {
      if (i > 0) since += dist(p, line[i - 1])
      if (since < edge && i < line.length - 1) return
      since = 0
      const v = nearest(p)
      if (v < 0 || v === way[way.length - 1]) return
      const from = way[way.length - 1]
      if (from === undefined || c.between(from, v) >= 0) way.push(v)
      else {
        // Across a slit of the scan the way leads round its end, or never
        // comes there: that point is passed over.
        const route = scan.edgeRoute(from, v) ?? []
        let length = 0
        for (let j = 1; j < route.length; j++) length += dist(at3(scan.positions, route[j]), at3(scan.positions, route[j - 1]))
        if (route.length > 1 && length <= 2 * dist(at3(scan.positions, from), at3(scan.positions, v)) + 2 * edge) way.push(...route.slice(1))
      }
    })
    // Not there and back.
    const kept: number[] = []
    for (const v of way) {
      if (kept.length > 1 && kept[kept.length - 2] === v) kept.pop()
      else if (kept[kept.length - 1] !== v) kept.push(v)
    }
    if (kept.length < 2) continue
    for (let i = 1; i < kept.length; i++) {
      const h = c.between(kept[i - 1], kept[i])
      if (h >= 0) c.fold[h] = c.fold[c.twin[h]] = 1
    }
    wide.push(...kept)
    for (const [v, way2] of [[kept[0], line], [kept[kept.length - 1], line.slice().reverse()]] as const) {
      let i = 1
      while (i + 1 < way2.length && dist(way2[i], way2[0]) < 4 * edge) i++
      ends.set(v, [...(ends.get(v) ?? []), unit(sub(way2[i], way2[0]))])
    }
  }
  // Loose bits the ways left where two ran together.
  for (const v of wide) {
    let at = v
    while (c.folds(at) === 1 && !ends.has(at)) {
      const h = c.ring(at).find((x) => c.fold[x] === 1)!
      c.fold[h] = c.fold[c.twin[h]] = 0
      at = c.to(h)
    }
  }
  const straight = Math.cos((STRAIGHT_DEG * Math.PI) / 180)
  for (const [v, dirs] of ends) if (dirs.length !== 2 || -dot(dirs[0], dirs[1]) < straight) c.pin[v] = 1
  // Onto the lines, where that turns no triangle over.
  const ring: number[] = []
  for (const v of new Set(wide)) {
    if (c.folds(v) === 0) continue
    const got = lines.at(at3(c.pos, v), 1.5 * edge)
    if (got) move(c, v, got.point, ring)
  }
}

/** Whether a vertex comes too near one beside it at a place: nearer than it
 *  was, and than APART of the furthest one. */
function crowds(c: CoarseMesh, v: number, to: Vec3, ring: number[]): boolean {
  let was = Infinity
  let least = Infinity
  let most = 0
  for (const x of c.ring(v, ring)) {
    const b = at3(c.pos, c.to(x))
    const l = dist(b, to)
    was = Math.min(was, dist(b, at3(c.pos, v)))
    least = Math.min(least, l)
    most = Math.max(most, l)
  }
  return least < was && least < APART * most
}

/** A vertex moved, unless that turns a triangle round it over against what
 *  it was, or crowds it. */
function move(c: CoarseMesh, v: number, to: Vec3, ring: number[]): boolean {
  for (const x of c.ring(v, ring)) {
    const f = Math.floor(x / 3)
    const was = c.cross(f)
    const is = c.cross(f, v, to)
    if (dot(was, is) <= 0.2 * Math.hypot(...was) * Math.hypot(...is)) return false
  }
  if (crowds(c, v, to, ring)) return false
  for (let a = 0; a < 3; a++) c.pos[v * 3 + a] = to[a]
  return true
}

/** Edges taken away, the shortest for their size first, while they are
 *  shorter than `share` of it, or its two ends one place. A triangle is never
 *  turned over. */
function takeAway(c: CoarseMesh, size: ArrayLike<number> | number, share: number, until = 4, on?: OnScan): void {
  const sizeOf = (h: number) => (typeof size === 'number' ? size : Math.min(size[c.vert[h]], size[c.to(h)]))
  const heap = new MinHeap()
  const ratio = (h: number) => c.length(h) / sizeOf(h)
  const isOne = (h: number) => on !== undefined && c.length(h) < ONE_PLACE * on.edge
  const put = (h: number) => {
    const g = c.twin[h]
    const r = ratio(h)
    if (r < share || isOne(h)) heap.push(Math.min(h, g), r)
  }
  for (let h = 0; h < c.half; h++) if (c.vert[h] >= 0 && h < c.twin[h]) put(h)
  const ring: number[] = []
  let n = 0
  while (heap.size > 0 && c.faces > until) {
    if ((++n & 4095) === 0) checkTime()
    const [h, r] = heap.pop()
    if (c.vert[h] < 0) continue
    const now = ratio(h)
    const one = isOne(h)
    if (now >= share && !one) continue
    if (now > r * 1.0001) {
      heap.push(h, now)
      continue
    }
    // Whichever end leaves the triangles round it the better shaped.
    const g = c.twin[h]
    const x = c.collapses(h, one) ? (one ? 1 : keeps(c, h, ring, on)) : 0
    const y = c.collapses(g, one) ? (one ? 1 : keeps(c, g, ring, on)) : 0
    if (x <= 0 && y <= 0) continue
    const e = x >= y ? h : g
    const b = c.to(e)
    c.collapse(e)
    for (const o of c.ring(b, ring)) put(o)
  }
}

const HIT = new Float64Array(4)

/** Whether pieces that take a corner's place leave where it was behind,
 *  further off than a round their size stands off its chords — or, on a rim,
 *  than next to nothing: a corner of a thin sheet's rim goes along it. Let in
 *  a little by every round, a net shrank 14 mm from the rim of a lens. */
function leaves(from: Vec3, pieces: readonly (readonly Vec3[])[], rim: boolean, edge: number): boolean {
  for (const p of pieces) {
    let size = 0
    for (let i = 0; i < p.length; i++) size = Math.max(size, dist(p[i], p[(i + 1) % p.length]))
    const near = rim ? RIM_SHARE * size + edge / 2 : OFF_SHARE * size + 2 * edge
    for (let i = 2; i < p.length; i++) {
      closestOnTriangle(from[0], from[1], from[2], ...p[0], ...p[i - 1], ...p[i], HIT)
      if (dist(HIT, from) <= near) return false
    }
  }
  return true
}

/** Whether the pieces round a corner face ways so far apart that it is a rim:
 *  of a wedge, or a sheet's. */
function isRim(ways: readonly Vec3[]): boolean {
  const n = unit([0, 1, 2].map((k) => ways.reduce((s, w) => s + w[k], 0)))
  return ways.some((w) => dot(unit(w), n) < RIM)
}

/** How well shaped the triangles round the edge's start stay when it goes
 *  into its end: the least of them, and nought where one turns over or comes
 *  to lie off the scan, or where they leave the place taken away behind: the
 *  top of a rib, whose mouth alone lies near enough to it. */
function keeps(c: CoarseMesh, h: number, ring: number[], on?: OnScan): number {
  const a = c.vert[h]
  const b = c.to(h)
  const at = at3(c.pos, b)
  let least = Infinity
  const pieces: Vec3[][] = []
  for (const x of c.ring(a, ring)) {
    const f = Math.floor(x / 3)
    if (f === Math.floor(h / 3) || f === Math.floor(c.twin[h] / 3)) continue
    const was = c.cross(f)
    const is = c.cross(f, a, at)
    const wl = Math.hypot(...was)
    const il = Math.hypot(...is)
    if (!(il > 0)) return 0
    if (wl > 0 && dot(was, is) < 0.35 * wl * il) return 0
    const p = c.vert[next(x)]
    const q = c.vert[prev(x)]
    if (on?.off([at, at3(c.pos, p), at3(c.pos, q)])) return 0
    const e = dist(at, at3(c.pos, p)) ** 2 + dist(at, at3(c.pos, q)) ** 2 + dist(at3(c.pos, p), at3(c.pos, q)) ** 2
    least = Math.min(least, (3.4641 * il) / e)
    pieces.push([at, at3(c.pos, p), at3(c.pos, q)])
  }
  if (on && leaves(at3(c.pos, a), pieces, isRim(c.ring(a, ring).map((x) => c.cross(Math.floor(x / 3)))), on.edge)) return 0
  return least
}

/** The mesh down to so few vertices that an edge is well over the noise,
 *  each keeping its place and the normal of the scan there. */
interface Middle {
  mesh: CoarseMesh
  normals: Float64Array
  /** The longest a patch may be at each, mm. */
  most: Float64Array
}

function coarsened(fine: CoarseMesh, normals: Float64Array, most?: Float64Array): Middle {
  let area = 0
  let used = 0
  for (let f = 0; f * 3 < fine.half; f++) area += Math.hypot(...fine.cross(f)) / 2
  for (let v = 0; v < fine.vertices; v++) if (fine.out[v] >= 0) used++
  if (used > MIDDLE_VERTICES) {
    // The normals first evened over about the edge to come.
    const edge = Math.sqrt(area / MIDDLE_VERTICES / 0.866)
    let mean = 0
    for (let h = 0; h < fine.half; h++) mean += fine.length(h) / fine.half
    smoothed(fine, normals, Math.min(12, Math.ceil((edge / mean) ** 2 / 2)))
    // Two edges a patch at the least, where patches are to be small.
    takeAway(fine, most ? most.map((x) => Math.min(edge, x / 2)) : edge, 1)
  }
  const p = fine.packed()
  const own = new Float64Array(p.mesh.vertices * 3)
  const longest = new Float64Array(p.mesh.vertices).fill(Infinity)
  p.to.forEach((i, v) => {
    if (i < 0) return
    for (let a = 0; a < 3; a++) own[i * 3 + a] = normals[v * 3 + a]
    if (most) longest[i] = most[v]
  })
  return { mesh: p.mesh, normals: own, most: longest }
}

/** Unit normals evened out over the mesh, so many times; a sharp edge's own,
 *  halfway between its two sides, are not carried into either. */
function smoothed(c: CoarseMesh, n: Float64Array, rounds: number): void {
  const sharp = onFolds(c)
  for (let r = 0; r < rounds; r++) {
    const sum = n.slice()
    for (let h = 0; h < c.half; h++) {
      if (c.vert[h] < 0) continue
      const a = c.vert[h] * 3
      const b = c.to(h) * 3
      if (!sharp[b / 3]) for (let k = 0; k < 3; k++) sum[a + k] += n[b + k]
    }
    for (let v = 0; v < c.vertices; v++) {
      const l = Math.hypot(sum[v * 3], sum[v * 3 + 1], sum[v * 3 + 2]) || 1
      for (let k = 0; k < 3; k++) n[v * 3 + k] = sum[v * 3 + k] / l
    }
  }
}

/** 1 for each vertex on a sharp edge. */
function onFolds(c: CoarseMesh): Uint8Array {
  const on = new Uint8Array(c.vertices)
  for (let h = 0; h < c.half; h++) if (c.vert[h] >= 0 && c.fold[h]) on[c.vert[h]] = 1
  return on
}

/** How long a patch is to be at each vertex, mm. */
function patchSizes({ mesh: c, normals, most }: Middle, m: RegionMesh, lines: FoldLines, asked: number | undefined): Float64Array {
  smoothed(c, normals, 3)
  const n = c.vertices
  const bend = new Float64Array(n)
  const area = new Float64Array(n)
  const sharp = onFolds(c)
  // Along a sharp edge what counts is how it turns itself.
  for (let v = 0; v < n; v++) if (sharp[v]) bend[v] = ((lines.at(at3(c.pos, v), 2 * m.edge)?.bend ?? 0) * BEND_TURN) / FOLD_TURN
  for (let h = 0; h < c.half; h++) {
    const a = c.vert[h]
    const b = c.to(h)
    const l = c.length(h)
    if (l > 0 && !sharp[a] && !sharp[b]) bend[a] = Math.max(bend[a], Math.hypot(normals[a * 3] - normals[b * 3], normals[a * 3 + 1] - normals[b * 3 + 1], normals[a * 3 + 2] - normals[b * 3 + 2]) / l)
  }
  // What the scan's noise bends its flattest parts by is no bend.
  const flat = Array.from(bend).filter((_, v) => !sharp[v]).sort((x, y) => x - y)[Math.floor(n * FLAT_SHARE)] ?? 0
  for (let v = 0; v < n; v++) if (!sharp[v]) bend[v] = Math.sqrt(Math.max(0, bend[v] ** 2 - (NOISE_OVER * flat) ** 2))
  for (let f = 0; f * 3 < c.half; f++) {
    const x = Math.hypot(...c.cross(f)) / 6
    for (let k = 0; k < 3; k++) area[c.vert[f * 3 + k]] += x
  }
  const diagonal = dist(m.min, m.max)
  const least = LEAST_EDGES * m.edge
  const made = (longest: number, turn: number): Float64Array => {
    const h = Float64Array.from(bend, (k) => Math.max(least, Math.min(longest, turn / Math.max(k, 1e-9))))
    graded(c, h)
    return h
  }
  const count = (h: Float64Array) => h.reduce((s, x, v) => s + area[v] / (0.9 * x * x), 0)
  let longest = LONGEST_SHARE * diagonal
  let turn = BEND_TURN
  let h = made(longest, turn)
  const patches = asked ?? Math.min(MOST_PATCHES, count(h))
  // The longest patch, and where that is not enough the turn too, for about
  // the count asked.
  for (let round = 0; round < 12; round++) {
    const have = count(h)
    if (Math.abs(have - patches) < 0.04 * patches) break
    const by = Math.max(0.5, Math.min(2, Math.sqrt(have / patches)))
    longest = Math.min(diagonal, longest * by)
    turn *= by
    h = made(longest, turn)
  }
  // Smaller where a layout went past something, on top of the count: the
  // rest of the part keeps its own.
  if (most.some((x) => x < Infinity)) {
    for (let v = 0; v < n; v++) h[v] = Math.min(h[v], most[v])
    graded(c, h, FINER_GRADE)
  }
  return h
}

/** No size more than `grade` times the way to a smaller one over it. */
function graded(c: CoarseMesh, h: Float64Array, grade = GRADE): void {
  const heap = new MinHeap()
  for (let v = 0; v < h.length; v++) heap.push(v, h[v])
  const ring: number[] = []
  while (heap.size > 0) {
    const [v, d] = heap.pop()
    if (d > h[v]) continue
    if (c.out[v] < 0) continue
    for (const x of c.ring(v, ring)) {
      const to = d + grade * c.length(x)
      const b = c.to(x)
      if (to < h[b]) {
        h[b] = to
        heap.push(b, to)
      }
    }
  }
}

function coarsen({ mesh }: Middle, size: Float64Array, on: OnScan): void {
  takeAway(mesh, size, 0.75, 12, on)
}

/** A place on a mesh. */
interface Place {
  point: Vec3
  normal: Vec3
  triangle: number
}

/** The scan as the coarse mesh's corners and sides are put back onto it:
 *  the nearest place of it facing the way asked, so that a thin wall's other
 *  face is not taken for this one. */
class OnScan {
  private readonly surface: NominalSurface
  private readonly hit = emptyHit()

  constructor(positions: Float32Array, indices: Uint32Array, readonly edge: number) {
    this.surface = new NominalSurface(positions, indices)
  }

  /** The triangles, as the places' numbers count them. */
  get index(): Uint32Array {
    return this.surface.index
  }

  /** The nearest point, whichever way it faces; how far it is. */
  nearest(p: Vec3): { point: Vec3; off: number } {
    const { hit } = this
    this.surface.closest(p[0], p[1], p[2], hit)
    const point: Vec3 = [hit.px, hit.py, hit.pz]
    return { point, off: dist(point, p) }
  }

  /** Whether a flat piece by its corners, the way it faces by the order of
   *  them, lies off the scan: no place facing its way is within reach of its
   *  middle for one its size — it is back to front, or spans the mouth of a
   *  bore. */
  off(p: readonly Vec3[]): boolean {
    const n = p.length
    const m = [0, 1, 2].map((k) => p.reduce((s, x) => s + x[k], 0) / n) as Vec3
    let size = 0
    for (let i = 0; i < n; i++) {
      const q = p[(i + 1) % n]
      const l = dist(p[i], q)
      size = Math.max(size, l)
      // A side straight across a bore's rim as well.
      if (this.nearest([(p[i][0] + q[0]) / 2, (p[i][1] + q[1]) / 2, (p[i][2] + q[2]) / 2]).off > OFF_SHARE * l + 2 * this.edge) return true
    }
    const way = n === 4 ? cross(sub(p[2], p[0]), sub(p[3], p[1])) : cross(sub(p[1], p[0]), sub(p[2], p[0]))
    return this.at(m, unit(way), OFF_SHARE * size + 2 * this.edge) === null
  }

  /** The nearest point facing within some 70° of n, or none within reach. */
  at(p: Vec3, n: Vec3, reach: number): Place | null {
    const { hit } = this
    if (!this.surface.closestFacing(p[0], p[1], p[2], n[0], n[1], n[2], FACING, hit, reach)) return null
    const t = hit.faceIndex * 3
    const [a, b, c] = [0, 1, 2].map((k) => at3(this.surface.positions, this.surface.index[t + k]))
    return { point: [hit.px, hit.py, hit.pz], normal: unit(cross(sub(b, a), sub(c, a))), triangle: hit.faceIndex }
  }
}

interface Coarse {
  mesh: CoarseMesh
  /** The way the scan bends least or most at each vertex, one of the two. */
  bends: Float64Array
}

/** The coarse mesh evened out: long edges split, short ones taken away,
 *  edges turned until six meet at a vertex, and the vertices moved to the
 *  middle of those round them, along the scan. */
function evened(middle: Middle, size: Float64Array, on: OnScan, lines: FoldLines): Coarse {
  // Each vertex keeps the size and the normal it had.
  const p = middle.mesh.packed()
  let sizes: number[] = []
  let normals: number[] = []
  p.to.forEach((i, v) => {
    if (i < 0) return
    sizes[i] = size[v]
    for (let a = 0; a < 3; a++) normals[i * 3 + a] = middle.normals[v * 3 + a]
  })
  let c = p.mesh
  const ring: number[] = []
  // No move lays a triangle off the scan: such a place grows by every
  // round, to two patches back to back across the mouth of a bore.
  const place = (v: number, at: Vec3) => {
    const got = on.at(at, at3(normals, v), sizes[v])
    if (got) put(v, got.point)
  }
  const put = (v: number, to: Vec3) => {
    if (crowds(c, v, to, ring)) return
    const had = at3(c.pos, v)
    const was = offScan(c, on, c.ring(v, ring))
    const rim = isRim(c.ring(v, ring).map((x) => c.cross(Math.floor(x / 3))))
    for (let a = 0; a < 3; a++) c.pos[v * 3 + a] = to[a]
    const pieces = c.ring(v, ring).map((x) => [0, 1, 2].map((k) => at3(c.pos, c.vert[3 * Math.floor(x / 3) + k])))
    if (offScan(c, on, c.ring(v, ring)) > was || leaves(had, pieces, rim, on.edge)) for (let a = 0; a < 3; a++) c.pos[v * 3 + a] = had[a]
  }
  /** The normals read off the coarse triangles round each vertex and the
   *  scan's own where it lies, about half and half. */
  const renormal = () => {
    const own = vertexNormals(c)
    for (let v = 0; v < c.vertices; v++) {
      if (c.out[v] < 0) continue
      const got = on.at(at3(c.pos, v), at3(own, v), sizes[v])
      const n = unit(got ? [0, 1, 2].map((a) => own[v * 3 + a] + got.normal[a]) : at3(own, v))
      for (let a = 0; a < 3; a++) normals[v * 3 + a] = n[a]
    }
  }
  for (let round = 0; round < EVEN_ROUNDS; round++) {
    checkTime()
    renormal()
    // Split.
    const half = c.half
    for (let h = 0; h < half; h++) {
      if (c.vert[h] < 0 || h > c.twin[h]) continue
      const [a, b] = [c.vert[h], c.to(h)]
      const s = (sizes[a] + sizes[b]) / 2
      if (c.length(h) < 1.4 * s) continue
      const at = [0, 1, 2].map((k) => (c.pos[a * 3 + k] + c.pos[b * 3 + k]) / 2) as Vec3
      const sharp = c.fold[h] === 1
      const v = c.split(h, at)
      sizes[v] = s
      for (let k = 0; k < 3; k++) normals[v * 3 + k] = normals[a * 3 + k] + normals[b * 3 + k]
      const n = unit(at3(normals, v))
      for (let k = 0; k < 3; k++) normals[v * 3 + k] = n[k]
      if (sharp) move(c, v, lines.at(at, s)?.point ?? at, ring)
      else place(v, at)
    }
    takeAway(c, sizes, round < EVEN_ROUNDS - 2 ? 0.7 : 0, 12, on)
    turned(c, on)
    // Spread, a vertex on a sharp edge along it.
    const folds = onFolds(c)
    for (let k = 0; k < 3; k++) for (let v = 0; v < c.vertices; v++) {
      if (c.out[v] < 0) continue
      if (folds[v]) {
        if (c.pin[v] || c.folds(v) !== 2) continue
        const [a, b] = c.ring(v, ring).filter((x) => c.fold[x] === 1).map((x) => c.to(x))
        const [p, q] = [at3(c.pos, a), at3(c.pos, b)]
        const got = lines.at([0, 1, 2].map((k) => (p[k] + q[k]) / 2), dist(p, q) / 2)
        if (got && c.ring(v, ring).every((x) => dot(c.cross(Math.floor(x / 3)), c.cross(Math.floor(x / 3), v, got.point)) > 0)) put(v, got.point)
        continue
      }
      const to: Vec3 = [0, 0, 0]
      let sum = 0
      for (const x of c.ring(v, ring)) {
        const b = c.to(x)
        const w = 1 / Math.max(1e-9, sizes[b])
        sum += w
        for (let a = 0; a < 3; a++) to[a] += w * c.pos[b * 3 + a]
      }
      const n = at3(normals, v)
      const d = sub(to.map((x) => x / sum), at3(c.pos, v))
      const off = dot(d, n)
      const at = [0, 1, 2].map((a) => c.pos[v * 3 + a] + 0.7 * (d[a] - off * n[a])) as Vec3
      // Not where it would turn a triangle over.
      const had = at3(c.pos, v)
      place(v, at)
      if (c.ring(v, ring).some((x) => dot(c.cross(Math.floor(x / 3)), n) <= 0)) for (let a = 0; a < 3; a++) c.pos[v * 3 + a] = had[a]
    }
    unfold(c, sizes, on)
    // Packed again, what was taken away gone.
    const q = c.packed()
    const s2: number[] = []
    const n2: number[] = []
    q.to.forEach((i, v) => {
      if (i < 0) return
      s2[i] = sizes[v]
      for (let a = 0; a < 3; a++) n2[i * 3 + a] = normals[v * 3 + a]
    })
    sizes = s2
    normals = n2
    c = q.mesh
  }
  const had = c.vertices
  evenCounts(c, lines)
  for (let v = had; v < c.vertices; v++) {
    sizes[v] = LEAST_EDGES * on.edge
    normals.push(0, 0, 0)
  }
  renormal()
  return { mesh: c, bends: bendsOf(c, normals) }
}

/** How many of the triangles, given by a half-edge of each, lie off the
 *  scan. */
function offScan(c: CoarseMesh, on: OnScan, edges: readonly number[]): number {
  let n = 0
  for (const h of edges) {
    const f = Math.floor(h / 3)
    const p = [0, 1, 2].map((k) => at3(c.pos, c.vert[f * 3 + k]))
    if (on.off(p)) n++
  }
  return n
}

/** Where a few triangles lie off the scan all the same, the vertices
 *  round them drawn flat between their neighbours and put on it again; kept
 *  where that leaves fewer. */
function unfold(c: CoarseMesh, sizes: readonly number[], on: OnScan): void {
  const ring: number[] = []
  const fixed = onFolds(c)
  for (let turn = 1; turn <= UNFOLD_TURNS; turn++) {
    const seen = new Set<number>()
    for (let f = 0; f < c.half / 3; f++) {
      if (c.vert[f * 3] < 0 || seen.has(f) || offScan(c, on, [f * 3]) === 0) continue
      // Wider by every turn it did not come right.
      let at = new Set([0, 1, 2].map((k) => c.vert[f * 3 + k]))
      for (let k = 0; k < turn; k++) {
        const more = new Set(at)
        for (const v of at) for (const h of c.ring(v, ring)) more.add(c.to(h))
        at = more
      }
      const round = new Set<number>()
      for (const v of at) for (const h of c.ring(v, ring)) round.add(Math.floor(h / 3))
      const faces = [...round].map((x) => x * 3)
      const was = offScan(c, on, faces)
      const free = [...at].filter((v) => !fixed[v] && !c.pin[v])
      const had = free.map((v) => at3(c.pos, v))
      for (let k = 0; k < 20; k++) for (const v of free) {
        const to: Vec3 = [0, 0, 0]
        const spokes = c.ring(v, ring)
        for (const h of spokes) for (let a = 0; a < 3; a++) to[a] += c.pos[c.to(h) * 3 + a] / spokes.length
        for (let a = 0; a < 3; a++) c.pos[v * 3 + a] = to[a]
      }
      const landed = free.map((v) => {
        const n: Vec3 = [0, 0, 0]
        for (const h of c.ring(v, ring)) {
          const x = c.cross(Math.floor(h / 3))
          for (let a = 0; a < 3; a++) n[a] += x[a]
        }
        const p = at3(c.pos, v)
        return on.at(p, unit(n), sizes[v])?.point ?? on.nearest(p).point
      })
      free.forEach((v, i) => c.pos.set(landed[i], v * 3))
      if (offScan(c, on, faces) >= was) free.forEach((v, i) => c.pos.set(had[i], v * 3))
      for (const x of round) seen.add(x)
    }
    if (seen.size === 0) return
  }
}

/** Each region between sharp edges given an even count of triangles, so that
 *  it can pair up without crossing one: an edge between a region of an odd
 *  count and the next is split, which adds a triangle to each, and so on to
 *  the nearest other odd one. The mesh being closed there is an even number
 *  of them. */
function evenCounts(c: CoarseMesh, lines: FoldLines): void {
  const n = c.half / 3
  const region = new Int32Array(n).fill(-1)
  const count: number[] = []
  for (let f = 0; f < n; f++) {
    if (region[f] >= 0) continue
    const id = count.length
    const stack = [f]
    region[f] = id
    let size = 0
    while (stack.length > 0) {
      const x = stack.pop()!
      size++
      for (let h = x * 3; h < x * 3 + 3; h++) {
        const y = Math.floor(c.twin[h] / 3)
        if (c.fold[h] || region[y] >= 0) continue
        region[y] = id
        stack.push(y)
      }
    }
    count.push(size)
  }
  if (count.length < 2) return
  // The longest edge between each two regions.
  const between = new Map<number, Map<number, number>>()
  for (let h = 0; h < c.half; h++) {
    if (!c.fold[h]) continue
    const [a, b] = [region[Math.floor(h / 3)], region[Math.floor(c.twin[h] / 3)]]
    if (a === b) continue
    const to = between.get(a) ?? between.set(a, new Map()).get(a)!
    if (!to.has(b) || c.length(h) > c.length(to.get(b)!)) to.set(b, h)
  }
  const odd = new Set(count.flatMap((k, i) => (k % 2 === 1 ? [i] : [])))
  const split = new Map<number, number>()
  for (const from of [...odd]) {
    if (!odd.has(from)) continue
    const back = new Map([[from, -1]])
    const queue = [from]
    let end = -1
    while (queue.length > 0 && end < 0) {
      const a = queue.shift()!
      for (const b of between.get(a)?.keys() ?? []) {
        if (back.has(b)) continue
        back.set(b, a)
        queue.push(b)
        if (odd.has(b)) {
          end = b
          break
        }
      }
    }
    if (end < 0) continue
    odd.delete(from)
    odd.delete(end)
    // Split twice an edge is as well left alone.
    for (let b = end; back.get(b)! >= 0; b = back.get(b)!) {
      const a = back.get(b)!
      const key = Math.min(a, b) * count.length + Math.max(a, b)
      const h = between.get(Math.min(a, b))!.get(Math.max(a, b))!
      if (split.has(key)) split.delete(key)
      else split.set(key, h)
    }
  }
  const ring: number[] = []
  for (const h of split.values()) {
    const [a, b] = [at3(c.pos, c.vert[h]), at3(c.pos, c.to(h))]
    const at = [0, 1, 2].map((k) => (a[k] + b[k]) / 2) as Vec3
    const v = c.split(h, at)
    const got = lines.at(at, dist(a, b) / 2)
    if (got) move(c, v, got.point, ring)
  }
}

/** Edges turned where that brings the vertices nearer to six each, the
 *  surface not folded by it. */
function turned(c: CoarseMesh, on: OnScan): void {
  for (let pass = 0; pass < 3; pass++) {
    let any = false
    for (let h = 0; h < c.half; h++) {
      if (c.vert[h] < 0 || h > c.twin[h]) continue
      const g = c.twin[h]
      const v = [c.vert[h], c.vert[g], c.vert[prev(h)], c.vert[prev(g)]]
      const n = v.map((x) => c.valence(x))
      const was = Math.abs(n[0] - 6) + Math.abs(n[1] - 6) + Math.abs(n[2] - 6) + Math.abs(n[3] - 6)
      const is = Math.abs(n[0] - 7) + Math.abs(n[1] - 7) + Math.abs(n[2] - 5) + Math.abs(n[3] - 5)
      if (is >= was || !c.flips(h)) continue
      // Of the two new triangles neither faces away, nor is the new edge
      // much the longer.
      const p = v.map((x) => at3(c.pos, x))
      const [x, y] = [c.cross(Math.floor(h / 3)), c.cross(Math.floor(g / 3))]
      const way = [x[0] + y[0], x[1] + y[1], x[2] + y[2]]
      if (dot(cross(sub(p[3], p[0]), sub(p[2], p[0])), way) <= 0 || dot(cross(sub(p[2], p[1]), sub(p[3], p[1])), way) <= 0) continue
      if (dist(p[2], p[3]) > 1.6 * dist(p[0], p[1])) continue
      if (on.off([p[0], p[3], p[2]]) || on.off([p[1], p[2], p[3]])) continue
      c.flip(h)
      any = true
    }
    if (!any) return
  }
}

/** The direction each vertex of the coarse mesh bends most by, read off the
 *  normals round it; nought where it bends every way alike. */
function bendsOf(c: CoarseMesh, normals: readonly number[]): Float64Array {
  const out = new Float64Array(c.vertices * 3)
  const ring: number[] = []
  const sharp = onFolds(c)
  for (let v = 0; v < c.vertices; v++) {
    if (c.out[v] < 0 || sharp[v]) continue
    const n = at3(normals, v)
    const u = unit(cross(Math.abs(n[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0], n))
    const w = cross(n, u)
    // The shape operator by least squares: dn ≈ S dx, S symmetric.
    let xx = 1e-9, xy = 0, yy = 1e-9, a1 = 0, a2 = 0, a3 = 0
    for (const h of c.ring(v, ring)) {
      const b = c.to(h)
      const d = sub(at3(c.pos, b), at3(c.pos, v))
      const e = sub(at3(normals, b), n)
      const [x, y, p, q] = [dot(d, u), dot(d, w), dot(e, u), dot(e, w)]
      xx += x * x
      xy += x * y
      yy += y * y
      a1 += p * x
      a2 += p * y + q * x
      a3 += q * y
    }
    // | xx  xy   0 | |s11|   |a1|
    // | xy xx+yy xy| |s12| = |a2|
    // |  0  xy  yy | |s22|   |a3|
    const det = xx * ((xx + yy) * yy - xy * xy) - xy * (xy * yy)
    if (!(Math.abs(det) > 1e-18)) continue
    const s11 = (a1 * ((xx + yy) * yy - xy * xy) - xy * (a2 * yy - xy * a3)) / det
    const s12 = (xx * (a2 * yy - xy * a3) - a1 * xy * yy) / det
    const s22 = (xx * ((xx + yy) * a3 - a2 * xy) - xy * (xy * a3) + a1 * xy * xy) / det
    const angle = Math.atan2(2 * s12, s11 - s22) / 2
    const much = Math.hypot(s11 - s22, 2 * s12)
    const all = Math.abs(s11) + Math.abs(s22) + 1e-12
    // As strong as the bend is one way more than the other.
    const k = Math.min(1, much / all)
    for (let a = 0; a < 3; a++) out[v * 3 + a] = k * (Math.cos(angle) * u[a] + Math.sin(angle) * w[a])
  }
  return out
}

/** Four-sided cells by their corners, the scan on the left as they go. */
export interface Quads {
  corners: [number, number, number, number][]
}

/** A corner only two cells meet at, their two sides there one line: taken
 *  out, the two cells one. */
function withoutDoublets(q: Quads, c: CoarseMesh): Quads {
  let cells = q.corners
  const sharp = onFolds(c)
  for (;;) {
    const at = new Map<number, number[]>()
    cells.forEach((k, i) => k.forEach((v) => at.set(v, [...(at.get(v) ?? []), i])))
    const gone = new Set<number>()
    const made: Quads['corners'] = []
    for (const [v, list] of at) {
      if (list.length !== 2 || sharp[v] || list.some((i) => gone.has(i)) || list[0] === list[1]) continue
      const [a, b] = list.map((i) => cells[i])
      const ka = a.indexOf(v)
      const kb = b.indexOf(v)
      const joined: [number, number, number, number] = [a[(ka + 1) % 4], a[(ka + 2) % 4], a[(ka + 3) % 4], b[(kb + 2) % 4]]
      if (new Set(joined).size !== 4 || cells.length - gone.size <= 6) continue
      gone.add(list[0]).add(list[1])
      made.push(joined)
    }
    if (gone.size === 0) return { corners: cells }
    cells = [...cells.filter((_, i) => !gone.has(i)), ...made]
  }
}

/** The cells' corners moved so that the cells are even and square, along
 *  the scan. */
function spread(q: Quads, c: CoarseMesh, on: OnScan, lines: FoldLines): void {
  const sharp = onFolds(c)
  const isFold = (a: number, b: number) => sharp[a] === 1 && sharp[b] === 1 && c.fold[c.between(a, b)] === 1
  const near = new Map<number, Set<number>>()
  const across = new Map<number, Set<number>>()
  const add = (m: Map<number, Set<number>>, a: number, b: number) => (m.get(a) ?? m.set(a, new Set()).get(a)!).add(b)
  for (const k of q.corners) for (let i = 0; i < 4; i++) {
    add(near, k[i], k[(i + 1) % 4])
    add(near, k[(i + 1) % 4], k[i])
    add(across, k[i], k[(i + 2) % 4])
  }
  const cellsAt = new Map<number, number[][]>()
  for (const k of q.corners) for (const v of k) cellsAt.set(v, [...(cellsAt.get(v) ?? []), k])
  const normalAt = (v: number): Vec3 => {
    const n: Vec3 = [0, 0, 0]
    for (const k of cellsAt.get(v)!) {
      const x = cross(sub(at3(c.pos, k[2]), at3(c.pos, k[0])), sub(at3(c.pos, k[3]), at3(c.pos, k[1])))
      for (let a = 0; a < 3; a++) n[a] += x[a]
    }
    return unit(n)
  }
  // A corner a split left in the air, no place of the scan facing its way
  // near enough, lands on the nearest: every side and cell at it went out
  // with it, 4 mm on a block.
  for (const v of near.keys()) {
    const p = at3(c.pos, v)
    const any = on.nearest(p)
    if (any.off < 1e-3 * on.edge) continue
    const facing = on.at(p, normalAt(v), 2 * any.off)
    const to = facing?.point ?? any.point
    for (let a = 0; a < 3; a++) c.pos[v * 3 + a] = to[a]
  }
  /** How many of the cells at a corner lie off the scan. */
  const wrong = (v: number) => cellsAt.get(v)!.filter((k) => on.off(k.map((x) => at3(c.pos, x)))).length
  for (let round = 0; round < CORNER_ROUNDS; round++) {
    checkTime()
    for (const [v, list] of near) {
      const own = at3(c.pos, v)
      /** Whether it came too near a corner beside it. */
      const tight = (() => {
        const ways = () => [...list].map((b) => dist(at3(c.pos, b), at3(c.pos, v)))
        const was = Math.min(...ways())
        return () => {
          const now = ways()
          return Math.min(...now) < Math.min(was, APART * Math.max(...now))
        }
      })()
      const corner = (k: number[]) => {
        const i = k.indexOf(v)
        return cross(sub(at3(c.pos, k[(i + 1) % 4]), at3(c.pos, v)), sub(at3(c.pos, k[(i + 3) % 4]), at3(c.pos, v)))
      }
      if (sharp[v]) {
        // Along its sharp edge, or where it is.
        const along = [...list].filter((b) => isFold(v, b))
        if (c.pin[v] || along.length !== 2) continue
        const [p, r] = along.map((b) => at3(c.pos, b))
        const got = lines.at([0, 1, 2].map((k) => (p[k] + r[k] + 2 * own[k]) / 4), dist(p, r) / 2)
        if (!got) continue
        const was = cellsAt.get(v)!.map(corner)
        const lay = wrong(v)
        for (let a = 0; a < 3; a++) c.pos[v * 3 + a] = got.point[a]
        if (tight() || cellsAt.get(v)!.some((k, i) => dot(corner(k), was[i]) <= 0) || wrong(v) > lay) for (let a = 0; a < 3; a++) c.pos[v * 3 + a] = own[a]
        continue
      }
      const n = normalAt(v)
      const to: Vec3 = [0, 0, 0]
      let sum = 0
      let reach = 0
      for (const [set, w] of [[list, 1], [across.get(v)!, 0.5]] as const) for (const b of set) {
        sum += w
        const p = at3(c.pos, b)
        reach = Math.max(reach, dist(p, own))
        for (let a = 0; a < 3; a++) to[a] += w * p[a]
      }
      const d = sub(to.map((x) => x / sum), own)
      const off = dot(d, n)
      const got = on.at([0, 1, 2].map((a) => own[a] + 0.6 * (d[a] - off * n[a])) as Vec3, n, reach / 2)
      if (!got) continue
      const folded = () => cellsAt.get(v)!.some((k) => dot(corner(k), n) <= 0)
      const was = folded()
      const lay = wrong(v)
      const rim = isRim(cellsAt.get(v)!.map(corner))
      for (let a = 0; a < 3; a++) c.pos[v * 3 + a] = got.point[a]
      if (tight() || (!was && folded()) || wrong(v) > lay || leaves(own, cellsAt.get(v)!.map((k) => k.map((x) => at3(c.pos, x))), rim, on.edge)) for (let a = 0; a < 3; a++) c.pos[v * 3 + a] = own[a]
    }
  }
}

/** The corners, sides and cells as the build reads them, each cell with its
 *  points of the scan; and the points further off all of them than `limit`. */
function drawn(q: Quads, c: CoarseMesh, full: { positions: Float32Array; indices: Uint32Array }, on: OnScan, lines: FoldLines, limit: number): Laid {
  const { positions: points, indices } = full
  const ids = new Map<number, number>()
  const nodes: NetworkNode[] = []
  // The way each vertex faces: all the cells' there, or on a sharp edge the
  // two's beside the side asked about.
  const facesAt = new Map<number, Vec3>()
  const besides = new Map<string, Vec3>()
  const sharp = onFolds(c)
  for (const k of q.corners) {
    k.forEach((v, i) => {
      if (!ids.has(v)) {
        ids.set(v, nodes.length + 1)
        nodes.push({ id: nodes.length + 1, at: at3(c.pos, v) })
      }
      const [a, b] = [k[(i + 1) % 4], k[(i + 3) % 4]]
      const x = unit(cross(sub(at3(c.pos, a), at3(c.pos, v)), sub(at3(c.pos, b), at3(c.pos, v))))
      const more = <K>(m: Map<K, Vec3>, key: K) => {
        const n = m.get(key) ?? [0, 0, 0]
        m.set(key, [n[0] + x[0], n[1] + x[1], n[2] + x[2]])
      }
      more(facesAt, v)
      more(besides, `${v} ${a}`)
      more(besides, `${v} ${b}`)
    })
  }
  const facing = (v: number, to: number) => unit(sharp[v] ? besides.get(`${v} ${to}`)! : facesAt.get(v)!)
  const curves: LaidCurve[] = []
  const had = new Map<string, number>()
  /** The side from a to b: the curve drawn for it, or for the cell beside. */
  const side = (a: number, b: number): [number, boolean] => {
    const id = had.get(`${b} ${a}`)
    if (id !== undefined) return [id, false]
    const n = curves.length + 1
    const crease = sharp[a] === 1 && sharp[b] === 1 && c.fold[c.between(a, b)] === 1
    const [p, r] = [at3(c.pos, a), at3(c.pos, b)]
    curves.push({ id: n, from: ids.get(a)!, to: ids.get(b)!, points: steady(crease ? sideAlong(p, r, lines) : sideOn(p, r, facing(a, b), facing(b, a), on)), crease })
    had.set(`${a} ${b}`, n)
    return [n, true]
  }
  const raw = q.corners.map((k) => ({ corners: k.map((v) => ids.get(v)!), sides: k.map((v, i) => side(v, k[(i + 1) % 4])) }))
  checkTime()
  // Each cell's surface over its four sides, on the scan.
  const grids = raw.map((r) => gridOver(r.sides.map(([id, forward]) => {
    const p = curves[id - 1].points
    return forward ? p : p.slice().reverse()
  }), on))
  const row = GRID + 1
  const gp = new Float32Array(grids.length * row * row * 3)
  const gt = new Uint32Array(grids.length * GRID * GRID * 6)
  grids.forEach((g, i) => {
    gp.set(g, i * row * row * 3)
    const b = i * row * row
    for (let v = 0; v < GRID; v++) for (let u = 0; u < GRID; u++) {
      const a = b + v * row + u
      gt.set([a, a + 1, a + row + 1, a, a + row + 1, a + row], (i * GRID * GRID + v * GRID + u) * 6)
    }
  })
  // Every point of the scan at the cell's place nearest it, facing its way.
  const near = new OnScan(gp, gt, on.edge)
  const xyz: number[][] = raw.map(() => [])
  const uv: number[][] = raw.map(() => [])
  // A point further off its cell than a round the cell's size stands off its
  // chords is on a wall no cell faces — a groove's, narrower than a patch —
  // and is no cell's: held to it, the patch folded over to reach it, two
  // sheets of the body one on the other.
  const reach = raw.map((r) => OFF_SHARE * Math.max(...r.corners.map((n, k) => dist(nodes[n - 1].at, nodes[r.corners[(k + 1) % 4] - 1].at))) + 2 * on.edge)
  const count = points.length / 3
  const step = Math.max(1, Math.ceil(count / MOST_POINTS))
  const faces = facings(points, indices)
  const off = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    if (i % 4096 === 0) checkTime()
    const p = at3(points, i)
    const got = near.at(p, faces(i), Infinity)
    // Nearer to one that faces another way, at a sharp edge, it is there.
    if (!got || dist(got.point, p) > limit) {
      const any = near.nearest(p).off
      if (any > limit) off[i] = any
    }
    if (!got || i % step !== 0) continue
    const cell = Math.floor(near.index[got.triangle * 3] / (row * row))
    if (dist(got.point, p) > reach[cell]) continue
    const [u, v] = uvOf(got.triangle, got.point, gp, near.index, row)
    xyz[cell].push(p[0], p[1], p[2])
    uv[cell].push(u, v)
  }
  const layout: EvenLayout = {
    nodes,
    curves,
    cells: raw.map((r, i) => {
      const g = grids[i]
      // A cell of few points: its own surface's too, which lie on the scan.
      if (uv[i].length < 2 * FEW_POINTS) {
        for (let v = 1; v < GRID; v++) for (let u = 1; u < GRID; u++) {
          const a = (v * row + u) * 3
          xyz[i].push(g[a], g[a + 1], g[a + 2])
          uv[i].push(u / GRID, v / GRID)
        }
      }
      const m = ((GRID >> 1) * row + (GRID >> 1)) * 3
      return { seed: [g[m], g[m + 1], g[m + 2]], corners: r.corners, sides: r.sides, xyz: Float64Array.from(xyz[i]), uv: Float64Array.from(uv[i]) }
    }),
  }
  return { layout, off }
}

/** The way the scan faces at each of its points: its triangles' round it. */
function facings(points: Float32Array, indices: Uint32Array): (i: number) => Vec3 {
  const n = new Float64Array(points.length)
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t], indices[t + 1], indices[t + 2]]
    const x = cross(sub(at3(points, b), at3(points, a)), sub(at3(points, c), at3(points, a)))
    for (const v of [a, b, c]) for (let k = 0; k < 3; k++) n[v * 3 + k] += x[k]
  }
  return (i) => unit(at3(n, i))
}

/** Where on its cell's square a point of a grid's triangle lies. */
function uvOf(t: number, p: Vec3, gp: Float32Array, gt: Uint32Array, row: number): [number, number] {
  const v = [gt[t * 3], gt[t * 3 + 1], gt[t * 3 + 2]]
  const [a, b, d] = v.map((i) => at3(gp, i))
  const n = cross(sub(b, a), sub(d, a))
  const nn = dot(n, n)
  const w = nn > 0 ? [dot(cross(sub(d, b), sub(p, b)), n) / nn, dot(cross(sub(a, d), sub(p, d)), n) / nn] : [1 / 3, 1 / 3]
  const all = [w[0], w[1], 1 - w[0] - w[1]]
  let u = 0
  let y = 0
  v.forEach((i, k) => {
    const j = i % (row * row)
    u += (all[k] * (j % row)) / GRID
    y += (all[k] * Math.floor(j / row)) / GRID
  })
  return [Math.max(0, Math.min(1, u)), Math.max(0, Math.min(1, y))]
}

/** A side drawn on the scan from a to b: the straight run between them put
 *  on it and evened out, by turns, which comes to a short way along it. */
function sideOn(a: Vec3, b: Vec3, na: Vec3, nb: Vec3, on: OnScan): Vec3[] {
  const l = dist(a, b)
  const p: Vec3[] = []
  for (let i = 0; i <= RUN; i++) p.push([0, 1, 2].map((k) => a[k] + ((b[k] - a[k]) * i) / RUN) as Vec3)
  const normal = p.map((_, i): Vec3 => unit([0, 1, 2].map((k) => na[k] + ((nb[k] - na[k]) * i) / RUN)))
  for (let round = 0; round < 8; round++) {
    for (let i = 1; i < RUN; i++) {
      const got = on.at(p[i], normal[i], 0.6 * l + on.edge)
      if (!got) continue
      p[i] = got.point
      normal[i] = unit([0, 1, 2].map((k) => normal[i][k] + got.normal[k]))
    }
    // Evened: each point to the middle of those either side, all but the
    // last round, which leaves them on the scan.
    if (round < 7) for (let turn = 0; turn < 6; turn++) {
      const was = p.map((q) => q)
      for (let i = 1; i < RUN; i++) p[i] = [0, 1, 2].map((k) => (was[i - 1][k] + was[i + 1][k]) / 2) as Vec3
    }
  }
  return p
}

/** A side along a sharp edge from a to b. */
function sideAlong(a: Vec3, b: Vec3, lines: FoldLines): Vec3[] {
  const l = dist(a, b)
  let p = Array.from({ length: RUN + 1 }, (_, i) => [0, 1, 2].map((k) => a[k] + ((b[k] - a[k]) * i) / RUN) as Vec3)
  for (let round = 0; round < 4; round++) {
    p = p.map((q, i) => (i === 0 || i === RUN ? q : (lines.at(q, 0.4 * l)?.point ?? q)))
    if (round < 3) for (let turn = 0; turn < 4; turn++) p = p.map((q, i) => (i === 0 || i === RUN ? q : ([0, 1, 2].map((k) => (p[i - 1][k] + p[i + 1][k]) / 2) as Vec3)))
  }
  return p
}

/** A side that turns back on itself, its points put on two runs of the scan
 *  by turns, evened out until it does not: a curve fitted to it as it was
 *  swings far out. Evening ends at the straight way between its ends. */
function steady(p: Vec3[]): Vec3[] {
  const back = (q: Vec3[]) => {
    const way = sub(q[RUN], q[0])
    for (let i = 1; i < RUN; i++) {
      const [a, b] = [sub(q[i], q[i - 1]), sub(q[i + 1], q[i])]
      if (dot(a, b) < STEADY * Math.hypot(...a) * Math.hypot(...b)) return true
    }
    return q.reduce((s, x, i) => (i > 0 ? s + dist(x, q[i - 1]) : 0), 0) > STRAYED * Math.hypot(...way)
  }
  let q = p
  for (let turns = 1; back(q) && turns <= 1024; turns *= 2) for (let turn = 0; turn < turns; turn++) q = q.map((x, i) => (i === 0 || i === RUN ? x : ([0, 1, 2].map((k) => (q[i - 1][k] + 2 * x[k] + q[i + 1][k]) / 4) as Vec3)))
  return q
}

/** A cell's surface over its four sides, GRID each way, on the scan: the
 *  sides' own (Coons), put on it and evened out by turns. */
function gridOver(sides: Vec3[][], on: OnScan): Float64Array {
  const row = GRID + 1
  const at = (k: number, i: number): Vec3 => {
    const x = (i / GRID) * RUN
    const j = Math.min(RUN - 1, Math.floor(x))
    const [a, b] = [sides[k][j], sides[k][j + 1]]
    return [0, 1, 2].map((c) => a[c] + (b[c] - a[c]) * (x - j)) as Vec3
  }
  const g = new Float64Array(row * row * 3)
  const put = (u: number, v: number, p: Vec3) => g.set(p, (v * row + u) * 3)
  const get = (u: number, v: number): Vec3 => at3(g, v * row + u)
  for (let v = 0; v <= GRID; v++) for (let u = 0; u <= GRID; u++) {
    const [s, t] = [u / GRID, v / GRID]
    const [b, r, o, l] = [at(0, u), at(1, v), at(2, GRID - u), at(3, GRID - v)]
    const [c0, c1, c2, c3] = [0, 1, 2, 3].map((k) => at(k, 0))
    put(u, v, v === 0 ? b : v === GRID ? o : u === 0 ? l : u === GRID ? r : ([0, 1, 2].map((k) => (1 - t) * b[k] + t * o[k] + (1 - s) * l[k] + s * r[k] - ((1 - s) * (1 - t) * c0[k] + s * (1 - t) * c1[k] + s * t * c2[k] + (1 - s) * t * c3[k])) as Vec3))
  }
  const size = dist(sides[0][0], sides[2][0])
  for (let round = 0; round < 3; round++) {
    for (let v = 1; v < GRID; v++) for (let u = 1; u < GRID; u++) {
      const n = unit(cross(sub(get(u + 1, v), get(u - 1, v)), sub(get(u, v + 1), get(u, v - 1))))
      const got = on.at(get(u, v), n, 0.5 * size + on.edge)
      if (got) put(u, v, got.point)
    }
    if (round < 2) for (let turn = 0; turn < 2; turn++) for (let v = 1; v < GRID; v++) for (let u = 1; u < GRID; u++) {
      const [a, b, c, d] = [get(u - 1, v), get(u + 1, v), get(u, v - 1), get(u, v + 1)]
      put(u, v, [0, 1, 2].map((k) => (a[k] + b[k] + c[k] + d[k]) / 4) as Vec3)
    }
  }
  return g
}
