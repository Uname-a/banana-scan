// SPDX-License-Identifier: AGPL-3.0-only
// The triangles of a closed mesh taken two by two for four-sided cells, none
// left over. Joined over their edges the triangles make a graph with three
// edges at each and no bridge, which has always such a pairing (Petersen);
// it is found by a cheapest-first pairing, those left over paired by
// augmenting paths through odd cycles (Edmonds), and then bettered: pairs
// are changed round a ring of triangles wherever that makes the cells
// squarer, brings the cells at a corner nearer to four, or turns their sides
// nearer to the way the surface bends.

import type { Vec3 } from '../../../src/core/types'
import { type CoarseMesh, prev } from './coarseMesh'
import { checkTime } from './timeLimit'

/** What a corner of three or five cells costs against a cell's shape, by the
 *  square of how many it is off four; and one of two cells more. */
const VALENCE = 0.35
const TWO = 6
/** What a cell's sides lying across the way of the bends costs. */
const ALONG = 0.6
/** What a cell lying over a sharp edge costs. */
const FOLD = 60
/** The rings of triangles tried are of at most so many pairs. */
const RING = 7
const PASSES = 30

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2])

/** The cells, each by its corners with it on their left, or why there is no
 *  pairing. `bends` is the way each vertex bends most, as long as it does so
 *  more that way than the other. */
export function pairTriangles(c: CoarseMesh, bends: Float64Array): { corners: [number, number, number, number][] } | string {
  // The mesh is packed: every triangle there is one.
  const n = c.half / 3
  if (n % 2 !== 0) return 'The scan’s coarse mesh does not close.'
  const cost = new Float64Array(c.half)
  for (let h = 0; h < c.half; h++) cost[h] = h < c.twin[h] ? cellCost(c, h, bends) + (c.fold[h] ? FOLD : 0) : 0
  for (let h = 0; h < c.half; h++) if (h > c.twin[h]) cost[h] = cost[c.twin[h]]
  // The half-edge of each triangle its pair lies across; −1 for none yet.
  const over = new Int32Array(n).fill(-1)
  const order = Array.from({ length: c.half }, (_, h) => h).filter((h) => h < c.twin[h]).sort((a, b) => cost[a] - cost[b] || a - b)
  const face = (h: number) => Math.floor(h / 3)
  for (const h of order) {
    if (c.fold[h]) break
    const g = c.twin[h]
    if (over[face(h)] >= 0 || over[face(g)] >= 0) continue
    over[face(h)] = h
    over[face(g)] = g
  }
  // Those left over within their own faces first, and only then over a
  // sharp edge.
  for (let f = 0; f < n; f++) if (over[f] < 0) augment(c, over, f, false)
  for (let f = 0; f < n; f++) if (over[f] < 0 && !augment(c, over, f, true)) return 'The scan’s coarse mesh does not pair up.'
  better(c, over, cost)
  const corners: [number, number, number, number][] = []
  for (let f = 0; f < n; f++) {
    const h = over[f]
    const g = c.twin[h]
    if (h > g) continue
    corners.push([c.vert[h], c.vert[prev(g)], c.vert[g], c.vert[prev(h)]])
  }
  return { corners }
}

/** What the cell of the two triangles either side of an edge costs. */
function cellCost(c: CoarseMesh, h: number, bends: Float64Array): number {
  const at = (v: number): Vec3 => [c.pos[v * 3], c.pos[v * 3 + 1], c.pos[v * 3 + 2]]
  const g = c.twin[h]
  const v = [c.vert[h], c.vert[prev(g)], c.vert[g], c.vert[prev(h)]]
  const p = v.map(at)
  const n = cross(sub(p[2], p[0]), sub(p[3], p[1]))
  let square = 0
  for (let k = 0; k < 4; k++) {
    const a = sub(p[(k + 1) % 4], p[k])
    const b = sub(p[(k + 3) % 4], p[k])
    const x = cross(a, b)
    const w = len(a) * len(b)
    if (!(w > 0)) return 1e3
    const cos = dot(a, b) / w
    square += cos * cos
    // Straight on or turned in at a corner: no four-sided cell at all.
    if (dot(x, n) <= 0) square += 4
  }
  let along = 0
  let much = 0
  for (let k = 0; k < 4; k++) {
    const b: Vec3 = [bends[v[k] * 3], bends[v[k] * 3 + 1], bends[v[k] * 3 + 2]]
    const w = len(b)
    if (!(w > 0)) continue
    for (const j of [(k + 1) % 4, (k + 3) % 4]) {
      const a = sub(p[j], p[k])
      const cos = dot(a, b) / (w * (len(a) || 1))
      // Nought along the bend or square to it, one halfway.
      along += (w * 4 * cos * cos * (1 - cos * cos)) / 8
      much += w / 8
    }
  }
  return square / 2 + ALONG * along * Math.min(1, much * 2)
}

/** The pairs changed round rings of triangles while that costs less. */
function better(c: CoarseMesh, over: Int32Array, cost: Float64Array): void {
  const n = over.length
  // How many cells meet at each vertex: its edges but those within a cell.
  const cells = new Int32Array(c.vertices)
  for (let h = 0; h < c.half; h++) cells[c.vert[h]]++
  for (let f = 0; f < n; f++) cells[c.vert[over[f]]]--
  const corner = (k: number) => VALENCE * (k - 4) * (k - 4) + (k <= 2 ? TWO : 0)
  const face = (h: number) => Math.floor(h / 3)
  const change = new Map<number, number>()
  const bump = (v: number, by: number) => change.set(v, (change.get(v) ?? 0) + by)
  const taken = new Uint8Array(n)
  // The ring so far: the half-edges it leaves each pair by.
  const path: number[] = []
  let best = -1e-9
  let found: number[] = []
  const gain = () => {
    let sum = 0
    change.clear()
    for (const h of path) {
      const g = c.twin[h]
      // h joins now; the edge within the pair it leaves does no more.
      sum += cost[h]
      bump(c.vert[h], -1)
      bump(c.vert[g], -1)
      const e = over[face(h)]
      sum -= cost[e]
      bump(c.vert[e], 1)
      bump(c.vert[c.twin[e]], 1)
    }
    for (const [v, by] of change) if (by !== 0) sum += corner(cells[v] + by) - corner(cells[v])
    return sum
  }
  const walk = (f: number, first: number) => {
    // Out of f by an edge that is not its pair's, into the next pair, and
    // out of that one's other triangle.
    const start = f * 3
    for (let h = start; h < start + 3; h++) {
      if (h === over[f]) continue
      const g = c.twin[h]
      const to = face(g)
      if (to === first) {
        if (path.length < 1) continue
        path.push(h)
        const now = gain()
        if (now < best) {
          best = now
          found = path.slice()
        }
        path.pop()
        continue
      }
      if (taken[to] || path.length + 1 >= RING) continue
      const other = face(c.twin[over[to]])
      if (taken[other]) continue
      taken[to] = taken[other] = 1
      path.push(h)
      walk(other, first)
      path.pop()
      taken[to] = taken[other] = 0
    }
  }
  for (let pass = 0; pass < PASSES; pass++) {
    checkTime()
    let any = false
    for (let f = 0; f < n; f++) {
      best = -1e-9
      found = []
      const mate = face(c.twin[over[f]])
      taken[f] = taken[mate] = 1
      walk(mate, f)
      taken[f] = taken[mate] = 0
      if (found.length === 0) continue
      path.length = 0
      path.push(...found)
      gain()
      for (const [v, by] of change) cells[v] += by
      path.length = 0
      for (const h of found) {
        over[face(h)] = h
        over[face(c.twin[h])] = c.twin[h]
      }
      any = true
    }
    if (!any) return
  }
}

/** One more pair made, from a triangle without: a path from it to another
 *  without, by turns over an edge that does not pair and one that does,
 *  found through odd rings by taking each for one (Edmonds' blossoms);
 *  over a sharp edge only where `folds` lets it. */
function augment(c: CoarseMesh, over: Int32Array, root: number, folds: boolean): boolean {
  const n = over.length
  const face = (h: number) => Math.floor(h / 3)
  const mate = (f: number) => (over[f] < 0 ? -1 : face(c.twin[over[f]]))
  const base = Int32Array.from({ length: n }, (_, i) => i)
  // The half-edge each odd triangle was come to by, from the even one.
  const by = new Int32Array(n).fill(-1)
  const even = new Uint8Array(n)
  const queue = [root]
  even[root] = 1
  const meet = (a: number, b: number): number => {
    const seen = new Set<number>()
    for (let x = a; ; ) {
      x = base[x]
      seen.add(x)
      if (mate(x) < 0) break
      const m = mate(x)
      if (by[m] < 0) break
      x = face(by[m])
    }
    for (let x = b; ; ) {
      x = base[x]
      if (seen.has(x)) return x
      x = face(by[mate(x)])
    }
  }
  const mark = (from: number, stem: number, child: number, inside: Set<number>) => {
    // From `from` down to the stem, each even one come to again through the
    // edge `child` the ring was closed by.
    let v = from
    let h = child
    while (base[v] !== stem) {
      const m = mate(v)
      inside.add(base[v]).add(base[m])
      by[v] = h
      h = c.twin[by[m]]
      v = face(by[m])
    }
  }
  while (queue.length > 0) {
    const v = queue.shift()!
    for (let h = v * 3; h < v * 3 + 3; h++) {
      const w = face(c.twin[h])
      if (base[v] === base[w] || h === over[v] || (!folds && c.fold[h])) continue
      if (even[w]) {
        const stem = meet(v, w)
        const inside = new Set<number>()
        mark(v, stem, c.twin[h], inside)
        mark(w, stem, h, inside)
        for (let i = 0; i < n; i++) {
          if (!inside.has(base[i])) continue
          base[i] = stem
          if (!even[i]) {
            even[i] = 1
            queue.push(i)
          }
        }
      } else if (by[w] < 0) {
        by[w] = h
        if (mate(w) < 0) {
          // The path's end: paired back along it.
          let e = h
          for (;;) {
            const f = face(e)
            const had = over[f]
            over[f] = e
            over[face(c.twin[e])] = c.twin[e]
            if (had < 0) return true
            e = by[face(c.twin[had])]
          }
        }
        even[mate(w)] = 1
        queue.push(mate(w))
      }
    }
  }
  return false
}
