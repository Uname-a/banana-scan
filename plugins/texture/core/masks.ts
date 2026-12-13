// SPDX-License-Identifier: AGPL-3.0-only
// The helpers a layer's mask is shaped with: grown or shrunk by a distance
// over the surface, faded in from its edge, faces near the top or the bottom,
// the bed face kept flat, sharp edges and open rims kept clear, and an off
// limits mask taken out of every layer. A mask is one weight per vertex,
// 0 to 1.
//
// Distances over the surface are Dijkstra's shortest paths along the mesh's
// edges (Dijkstra, "A note on two problems in connexion with graphs", 1959),
// with one refinement: each vertex remembers which seed its path came from,
// and its distance is the straight line to that seed. Along edges alone a
// distance across a triangulated flat runs long wherever no edge runs its
// way — √2 times on a grid cut by one diagonal, square to that diagonal —
// where the straight line to the nearest seed is exact. Round a fold the
// straight line cuts the corner, so it is never let fall under 0.7 of the
// path, which on a flat it cannot (the path is at most √2 times it) and
// round a right-angled fold it barely does.

import type { Vec3 } from '../../../src/core/types'
import { buildAdjacency } from '../../../src/core/geometry/adjacency'
import { CREASE_ANGLE_DEG } from '../../../src/core/geometry/crease'
import { edgeKey } from '../../../src/core/geometry/openEdges'
import type { FalloffCurve } from './types'

/** A mesh's vertex graph, built once and shared by the distances on it. */
export interface SurfaceGraph {
  positions: Float32Array
  offsets: Uint32Array
  list: Uint32Array
}

export function surfaceGraph(positions: Float32Array, indices: Uint32Array): SurfaceGraph {
  const { offsets, list } = buildAdjacency(indices, positions.length / 3)
  return { positions, offsets, list }
}

/** How far under the path along edges the straight line to the seed may
 *  read: just under 1/√2, the shortest it reads on a flat. */
const CHORD_FLOOR = 0.7

/** A binary min-heap of vertices by distance, stale entries skipped when
 *  popped. Typed arrays, grown by doubling. */
class Heap {
  keys = new Float64Array(1024)
  ids = new Uint32Array(1024)
  size = 0
  push(id: number, key: number): void {
    if (this.size === this.keys.length) {
      const k = new Float64Array(this.size * 2)
      k.set(this.keys)
      this.keys = k
      const i = new Uint32Array(this.size * 2)
      i.set(this.ids)
      this.ids = i
    }
    let at = this.size++
    while (at > 0) {
      const up = (at - 1) >> 1
      if (this.keys[up] <= key) break
      this.keys[at] = this.keys[up]
      this.ids[at] = this.ids[up]
      at = up
    }
    this.keys[at] = key
    this.ids[at] = id
  }
  /** The nearest vertex, its key left in `top`. */
  top = 0
  pop(): number {
    const id = this.ids[0]
    this.top = this.keys[0]
    const lastKey = this.keys[--this.size]
    const lastId = this.ids[this.size]
    let at = 0
    for (;;) {
      let child = at * 2 + 1
      if (child >= this.size) break
      if (child + 1 < this.size && this.keys[child + 1] < this.keys[child]) child++
      if (this.keys[child] >= lastKey) break
      this.keys[at] = this.keys[child]
      this.ids[at] = this.ids[child]
      at = child
    }
    this.keys[at] = lastKey
    this.ids[at] = lastId
    return id
  }
}

/**
 * Every vertex's distance over the surface to the nearest seed (`seeds[v]`
 * non-zero), mm; Infinity for one no seed reaches within `maxDistance`.
 */
export function surfaceDistance(g: SurfaceGraph, seeds: ArrayLike<number>, maxDistance = Infinity): Float32Array {
  const { positions: p, offsets, list } = g
  const n = p.length / 3
  const dist = new Float64Array(n).fill(Infinity)
  const path = new Float64Array(n)
  const seedOf = new Int32Array(n).fill(-1)
  const done = new Uint8Array(n)
  const heap = new Heap()
  for (let v = 0; v < n; v++) {
    if (!seeds[v]) continue
    dist[v] = 0
    seedOf[v] = v
    heap.push(v, 0)
  }
  while (heap.size > 0) {
    const u = heap.pop()
    if (done[u] || heap.top > dist[u]) continue
    done[u] = 1
    const s = seedOf[u]
    for (let k = offsets[u]; k < offsets[u + 1]; k++) {
      const w = list[k]
      if (done[w]) continue
      const step = Math.hypot(p[w * 3] - p[u * 3], p[w * 3 + 1] - p[u * 3 + 1], p[w * 3 + 2] - p[u * 3 + 2])
      const along = path[u] + step
      const chord = Math.hypot(p[w * 3] - p[s * 3], p[w * 3 + 1] - p[s * 3 + 1], p[w * 3 + 2] - p[s * 3 + 2])
      // Never nearer than the vertex it was reached from: Dijkstra's order
      // holds only while distances grow along a path.
      const d = Math.max(dist[u], chord, CHORD_FLOOR * along)
      if (d < dist[w] && d <= maxDistance) {
        dist[w] = d
        path[w] = along
        seedOf[w] = s
        heap.push(w, d)
      }
    }
  }
  return Float32Array.from(dist)
}

/** A weight counts as in the mask from this on. */
export const INSIDE = 0.5

/** The mask grown by `distance` mm over the surface: every vertex that
 *  near the mask taken in whole, those in it kept as they were. */
export function growMask(g: SurfaceGraph, mask: Float32Array, distance: number): Float32Array {
  const seeds = new Uint8Array(mask.length)
  for (let v = 0; v < mask.length; v++) seeds[v] = mask[v] >= INSIDE ? 1 : 0
  const d = surfaceDistance(g, seeds, distance)
  const out = mask.slice()
  for (let v = 0; v < mask.length; v++) if (d[v] <= distance) out[v] = Math.max(out[v], 1)
  return out
}

/** The mask shrunk by `distance` mm: every vertex of it that near a vertex
 *  outside it let go. A mask with nothing outside it does not shrink. */
export function shrinkMask(g: SurfaceGraph, mask: Float32Array, distance: number): Float32Array {
  const seeds = new Uint8Array(mask.length)
  for (let v = 0; v < mask.length; v++) seeds[v] = mask[v] < INSIDE ? 1 : 0
  const d = surfaceDistance(g, seeds, distance)
  const out = mask.slice()
  for (let v = 0; v < mask.length; v++) if (d[v] <= distance) out[v] = 0
  return out
}

export function invertMask(mask: Float32Array): Float32Array {
  const out = new Float32Array(mask.length)
  for (let v = 0; v < mask.length; v++) out[v] = 1 - Math.min(1, Math.max(0, mask[v]))
  return out
}

/** A falloff curve at `t`, 0 at the mask's edge to 1 at the falloff's
 *  distance: straight; the smoothstep S, flat at both ends; or an ease that
 *  leaves the edge straight and arrives at full depth flat, so no ring shows
 *  where the fade ends. */
export function falloffCurve(curve: FalloffCurve, t: number): number {
  const x = t <= 0 ? 0 : t >= 1 ? 1 : t
  switch (curve) {
    case 'linear':
      return x
    case 'smooth':
      return x * x * (3 - 2 * x)
    case 'ease':
      return 1 - (1 - x) * (1 - x)
  }
}

/**
 * The mask faded in from its edge: each weight times the curve at its
 * distance from the nearest vertex the mask leaves out (weight 0 or less)
 * over `distance` mm. A mask that leaves nothing out is not faded.
 */
export function falloffWeights(g: SurfaceGraph, mask: Float32Array, distance: number, curve: FalloffCurve): Float32Array {
  if (!(distance > 0)) return mask.slice()
  const seeds = new Uint8Array(mask.length)
  for (let v = 0; v < mask.length; v++) seeds[v] = mask[v] <= 0 ? 1 : 0
  const d = surfaceDistance(g, seeds, distance)
  const out = new Float32Array(mask.length)
  for (let v = 0; v < mask.length; v++) out[v] = mask[v] <= 0 ? 0 : mask[v] * (d[v] >= distance ? 1 : falloffCurve(curve, d[v] / distance))
  return out
}

/** Each triangle's unit normal (zero for one with no area). */
function faceNormals(positions: Float32Array, indices: Uint32Array): Float32Array {
  const out = new Float32Array(indices.length)
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2]
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2]
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const len = Math.hypot(nx, ny, nz)
    if (len > 0) {
      out[t] = nx / len
      out[t + 1] = ny / len
      out[t + 2] = nz / len
    }
  }
  return out
}

function unit(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2])
  if (!(len > 0)) throw new Error('Give a direction that is not zero.')
  return [v[0] / len, v[1] / len, v[2] / len]
}

/**
 * The vertices of the faces that face within `angleDeg` of `up` (`side`
 * 'up'), of straight down ('down'), or either: 1 each, 0 the rest. A vertex
 * on the rim of such a face is in it — it is that face's corner.
 */
export function angleMask(
  positions: Float32Array, indices: Uint32Array, up: Vec3, angleDeg: number, side: 'up' | 'down' | 'both' = 'up',
): Float32Array {
  const u = unit(up)
  const cos = Math.cos((angleDeg * Math.PI) / 180)
  const fn = faceNormals(positions, indices)
  const out = new Float32Array(positions.length / 3)
  for (let t = 0; t < indices.length; t += 3) {
    const d = fn[t] * u[0] + fn[t + 1] * u[1] + fn[t + 2] * u[2]
    if (fn[t] === 0 && fn[t + 1] === 0 && fn[t + 2] === 0) continue
    const hit = (side !== 'down' && d >= cos) || (side !== 'up' && -d >= cos)
    if (!hit) continue
    out[indices[t]] = out[indices[t + 1]] = out[indices[t + 2]] = 1
  }
  return out
}

/** The faces that count as the bed lie within this of square to down, in
 *  degrees. */
const BED_ANGLE_DEG = 1

/**
 * The part's bed: the vertices of the faces that face `down` (within a
 * degree) and lie on its lowest level, within `tolerance` mm of it (a
 * thousandth of the part's size when not given). `level` is that level as
 * the largest position · down; nothing moved by a texture should end past
 * it. The mask is empty when the lowest point is not on a flat face.
 */
export function bedMask(
  positions: Float32Array, indices: Uint32Array, down: Vec3 = [0, 0, -1], tolerance?: number,
): { mask: Float32Array; level: number; normal: Vec3 } {
  const d = unit(down)
  const n = positions.length / 3
  let level = -Infinity, low = Infinity
  for (let v = 0; v < n; v++) {
    const h = positions[v * 3] * d[0] + positions[v * 3 + 1] * d[1] + positions[v * 3 + 2] * d[2]
    if (h > level) level = h
    if (h < low) low = h
  }
  const tol = tolerance ?? Math.max(1e-6, (level - low) * 1e-3)
  const cos = Math.cos((BED_ANGLE_DEG * Math.PI) / 180)
  const fn = faceNormals(positions, indices)
  const mask = new Float32Array(n)
  const depth = (v: number) => positions[v * 3] * d[0] + positions[v * 3 + 1] * d[1] + positions[v * 3 + 2] * d[2]
  for (let t = 0; t < indices.length; t += 3) {
    if (fn[t] * d[0] + fn[t + 1] * d[1] + fn[t + 2] * d[2] < cos) continue
    const a = indices[t], b = indices[t + 1], c = indices[t + 2]
    if (level - depth(a) > tol || level - depth(b) > tol || level - depth(c) > tol) continue
    mask[a] = mask[b] = mask[c] = 1
  }
  return { mask, level, normal: d }
}

/**
 * Every vertex's distance over the surface to the nearest sharp edge — an
 * edge whose two faces turn by `creaseAngleDeg` or more, the app's crease
 * angle by default — and, with `rims`, to the nearest open rim; Infinity
 * past `maxDistance`.
 */
export function edgeDistance(
  g: SurfaceGraph, indices: Uint32Array,
  options: { creaseAngleDeg?: number; rims?: boolean; maxDistance?: number } = {},
): Float32Array {
  const n = g.positions.length / 3
  const cos = Math.cos(((options.creaseAngleDeg ?? CREASE_ANGLE_DEG) * Math.PI) / 180)
  const rims = options.rims ?? true
  const fn = faceNormals(g.positions, indices)
  // Each undirected edge's first face, and whether a second was seen.
  const first = new Map<number, number>()
  const seeds = new Uint8Array(n)
  const key = edgeKey(n)
  const pairs = new Map<number, number>()
  for (let t = 0; t < indices.length / 3; t++) {
    for (let k = 0; k < 3; k++) {
      const a = indices[t * 3 + k], b = indices[t * 3 + ((k + 1) % 3)]
      const e = key(a, b)
      const other = first.get(e)
      if (other === undefined) {
        first.set(e, t)
        continue
      }
      pairs.set(e, (pairs.get(e) ?? 0) + 1)
      const d = fn[t * 3] * fn[other * 3] + fn[t * 3 + 1] * fn[other * 3 + 1] + fn[t * 3 + 2] * fn[other * 3 + 2]
      if (d <= cos) seeds[a] = seeds[b] = 1
    }
  }
  if (rims) {
    for (const [e] of first) {
      if (pairs.has(e)) continue
      const a = Math.floor(e / n)
      seeds[a] = seeds[e - a * n] = 1
    }
  }
  return surfaceDistance(g, seeds, options.maxDistance ?? Infinity)
}

/** The edge guard as weights: nothing within `guard` mm of an edge, then
 *  up to full over `ramp` mm by the curve (at once without a ramp). */
export function edgeGuardWeights(distance: Float32Array, guard: number, ramp = 0, curve: FalloffCurve = 'smooth'): Float32Array {
  const out = new Float32Array(distance.length)
  for (let v = 0; v < distance.length; v++) {
    const d = distance[v]
    out[v] = d <= guard ? 0 : ramp > 0 ? falloffCurve(curve, (d - guard) / ramp) : 1
  }
  return out
}

/** Each layer's weights with the off-limits mask taken out — a weight
 *  times one less the off-limits weight there — and clipped to 0–1. */
export function withoutOffLimits(weights: Float32Array[], offLimits: Float32Array): Float32Array[] {
  return weights.map((w) => {
    const out = new Float32Array(w.length)
    for (let v = 0; v < w.length; v++) {
      const keep = 1 - Math.min(1, Math.max(0, offLimits[v] ?? 0))
      out[v] = Math.min(1, Math.max(0, w[v])) * keep
    }
    return out
  })
}
