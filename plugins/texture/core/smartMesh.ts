// SPDX-License-Identifier: AGPL-3.0-only
// What the smart tool's readings share: the part cut fine enough to be read
// vertex by vertex, each triangle's normal and area, each vertex's share of
// the surface, the principal axes of a set of points, and the small sums
// the scores are built from.
//
// A CAD export has vertices only on its edges and rims: a 100 mm handle is a
// ring of long facets with nothing between its ends, and a reading per
// vertex sees two circles. Such a part is densified first (core/mesh/densify,
// every new vertex an edge's middle, so the surface is unchanged and stays
// closed); the part's own vertices keep their numbers, the new ones follow,
// so what is found on the fine mesh is said of the part's own vertices by
// keeping those below its count.

import type { MeshGraph, Vec3 } from '../../../src/core/types'
import { buildMeshGraph } from '../../../src/core/geometry/buildGraph'
import { densifyEdgeFor, tessellationOf } from '../../../src/core/geometry/scanQa'
import { densifyMesh } from '../../../src/core/mesh/densify'
import { symmetricEigen3 } from '../../../src/core/fit/linalg'

/** A mesh is cut finer when its longest edges (the 90th percentile) pass this
 *  many times the edge densify would cut it to: a CAD export's long facets,
 *  not a scan's even triangles. */
const COARSE_OVER = 2.5

/** The mesh the smart tool reads: `graph` itself when it is fine enough,
 *  else a densified copy whose first `ownCount` vertices are the graph's. */
export interface SmartMesh {
  graph: MeshGraph
  ownCount: number
  densified: boolean
  /** The edge it was cut to, mm, when it was. */
  maxEdge?: number
}

/** The part as the smart tool reads it — cut to `maxEdge` mm when given, to
 *  densify's edge for its size when `maxEdge` is 'auto' and the mesh is a
 *  sparse or long-faceted tessellation, or left as it is with `false`. */
export function smartMesh(g: MeshGraph, maxEdge: number | 'auto' | false = 'auto'): SmartMesh {
  const own = { graph: g, ownCount: g.vertexCount, densified: false }
  if (maxEdge === false) return own
  let edge: number
  if (maxEdge === 'auto') {
    const t = tessellationOf(g)
    edge = densifyEdgeFor(g.bboxDiag)
    if (!t.sparse && !(t.edgeP90 > COARSE_OVER * edge)) return own
  } else edge = maxEdge
  const d = densifyMesh(g.positions, g.indices, g.vertexCount, edge)
  if (d.report.added === 0) return own
  const graph = buildMeshGraph({ kind: 'indexed', positions: d.positions, indices: d.indices })
  return { graph, ownCount: g.vertexCount, densified: true, maxEdge: edge }
}

/** Each triangle's unit normal (three per triangle) and area. */
export function triangleFrames(g: MeshGraph): { normals: Float32Array; areas: Float32Array } {
  const p = g.positions, idx = g.indices
  const tn = g.triangleCount
  const normals = new Float32Array(tn * 3)
  const areas = new Float32Array(tn)
  for (let t = 0; t < tn; t++) {
    const a = idx[t * 3] * 3, b = idx[t * 3 + 1] * 3, c = idx[t * 3 + 2] * 3
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2]
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2]
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx
    const l = Math.hypot(cx, cy, cz)
    areas[t] = l / 2
    if (l > 0) {
      normals[t * 3] = cx / l
      normals[t * 3 + 1] = cy / l
      normals[t * 3 + 2] = cz / l
    }
  }
  return { normals, areas }
}

/** Each vertex's share of the surface, a third of each triangle round it. */
export function vertexShares(g: MeshGraph, areas: Float32Array): Float32Array {
  const out = new Float32Array(g.vertexCount)
  for (let t = 0; t < g.triangleCount; t++) {
    const s = areas[t] / 3
    out[g.indices[t * 3]] += s
    out[g.indices[t * 3 + 1]] += s
    out[g.indices[t * 3 + 2]] += s
  }
  return out
}

/** The median edge length, from a spread of triangles, mm. */
export function edgeSpacing(g: MeshGraph): number {
  const p = g.positions, idx = g.indices
  const step = Math.max(1, Math.floor(g.triangleCount / 5000))
  const lengths: number[] = []
  for (let t = 0; t < g.triangleCount; t += step) {
    const a = idx[t * 3] * 3, b = idx[t * 3 + 1] * 3
    lengths.push(Math.hypot(p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]))
  }
  lengths.sort((x, y) => x - y)
  return lengths.length ? lengths[lengths.length >> 1] : 0
}

/** The principal axes of a set of vertices weighed by `weight` (their share
 *  of the surface): the centroid, and the three axes the points spread
 *  along most, then less, then least, with the spreads (variances, mm²). */
export function principalAxes(p: Float32Array, vs: ArrayLike<number>, weight: Float32Array): { centroid: Vec3; axes: [Vec3, Vec3, Vec3]; spreads: [number, number, number] } {
  let w = 0, mx = 0, my = 0, mz = 0
  for (let i = 0; i < vs.length; i++) {
    const v = vs[i], s = weight[v] || 1e-12
    w += s
    mx += s * p[v * 3]
    my += s * p[v * 3 + 1]
    mz += s * p[v * 3 + 2]
  }
  mx /= w
  my /= w
  mz /= w
  const c = new Float64Array(6)
  for (let i = 0; i < vs.length; i++) {
    const v = vs[i], s = (weight[v] || 1e-12) / w
    const x = p[v * 3] - mx, y = p[v * 3 + 1] - my, z = p[v * 3 + 2] - mz
    c[0] += s * x * x
    c[1] += s * x * y
    c[2] += s * x * z
    c[3] += s * y * y
    c[4] += s * y * z
    c[5] += s * z * z
  }
  const { values, vectors } = symmetricEigen3([c[0], c[1], c[2], c[1], c[3], c[4], c[2], c[4], c[5]])
  return {
    centroid: [mx, my, mz],
    axes: [vectors[2], vectors[1], vectors[0]],
    spreads: [values[2], values[1], values[0]],
  }
}

/** The direction a set's normals scatter least along: the axis a surface
 *  turned about has every normal square to (or meeting at one angle), and
 *  how little they scatter along it against the most, 0 to 1. */
export function normalAxis(n: Float32Array, vs: ArrayLike<number>, weight: Float32Array): { axis: Vec3; ratio: number } {
  const c = new Float64Array(6)
  for (let i = 0; i < vs.length; i++) {
    const v = vs[i], s = weight[v] || 1e-12
    const x = n[v * 3], y = n[v * 3 + 1], z = n[v * 3 + 2]
    c[0] += s * x * x
    c[1] += s * x * y
    c[2] += s * x * z
    c[3] += s * y * y
    c[4] += s * y * z
    c[5] += s * z * z
  }
  const { values, vectors } = symmetricEigen3([c[0], c[1], c[2], c[1], c[3], c[4], c[2], c[4], c[5]])
  return { axis: vectors[0], ratio: values[2] > 0 ? Math.max(0, values[0]) / values[2] : 1 }
}

/** 0 at or below `a`, 1 at or above `b`, straight between (falling when
 *  b < a). */
export function ramp(x: number, a: number, b: number): number {
  if (!Number.isFinite(x)) return 0
  const t = (x - a) / (b - a)
  return t <= 0 ? 0 : t >= 1 ? 1 : t
}

/** 1 inside [lo, hi], falling to 0 `soft` beyond either end. */
export function band(x: number, lo: number, hi: number, soft: number): number {
  return Math.min(ramp(x, lo - soft, lo), ramp(x, hi + soft, hi))
}

/** A set of vertex numbers, sorted and without repeats. */
export function sortedSet(vs: ArrayLike<number>): Uint32Array {
  const out = Uint32Array.from(vs).sort()
  let k = 0
  for (let i = 0; i < out.length; i++) if (i === 0 || out[i] !== out[i - 1]) out[k++] = out[i]
  return out.slice(0, k)
}

/** Whether a sorted set holds `v`. */
export function holds(set: Uint32Array, v: number): boolean {
  let lo = 0, hi = set.length - 1
  while (lo <= hi) {
    const m = (lo + hi) >> 1
    if (set[m] === v) return true
    if (set[m] < v) lo = m + 1
    else hi = m - 1
  }
  return false
}

export const dot3 = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

export function unit3(a: Vec3): Vec3 {
  const l = Math.hypot(a[0], a[1], a[2])
  return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 1]
}

/** `a` with its part along unit `d` taken out. */
export function across(a: Vec3, d: Vec3): Vec3 {
  const t = dot3(a, d)
  return [a[0] - t * d[0], a[1] - t * d[1], a[2] - t * d[2]]
}
