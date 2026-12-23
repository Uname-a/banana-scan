// SPDX-License-Identifier: AGPL-3.0-only
// Closed test parts made by formula for the smart tool's tests: solids given
// by a signed distance, turned into a surface by surface nets (Gibson,
// "Constrained elastic surface nets", 1998, without the relaxation), a
// profile turned about an axis as a CAD export would tessellate it, and a
// rod with a helical ridge as a parametric tube. Lengths in mm.

import type { MeshGraph, Vec3 } from '../../../src/core/types'
import { buildMeshGraph } from '../../../src/core/geometry/buildGraph'

export type Sdf = (x: number, y: number, z: number) => number

/** A box about `c` with half-sizes `h`. */
export const box = (c: Vec3, h: Vec3): Sdf => (x, y, z) => {
  const qx = Math.abs(x - c[0]) - h[0], qy = Math.abs(y - c[1]) - h[1], qz = Math.abs(z - c[2]) - h[2]
  const out = Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0))
  return out + Math.min(Math.max(qx, qy, qz), 0)
}

/** A round rod along z from z0 to z1, its top edge rounded by `round`. */
export const rodZ = (cx: number, cy: number, r: number, z0: number, z1: number, round = 0): Sdf => (x, y, z) => {
  const dr = Math.hypot(x - cx, y - cy) - (r - round)
  const dz = Math.max(z0 - z, z - (z1 - round))
  if (round > 0 && dr > 0 && dz > 0) return Math.hypot(dr, dz) - round
  return Math.max(dr - round, Math.max(z0 - z, z - z1))
}

export const union = (...fs: Sdf[]): Sdf => (x, y, z) => {
  let m = Infinity
  for (const f of fs) m = Math.min(m, f(x, y, z))
  return m
}
export const minus = (a: Sdf, b: Sdf): Sdf => (x, y, z) => Math.max(a(x, y, z), -b(x, y, z))

/** The surface where `f` is 0 over the box from `min` to `max` at `cell`,
 *  by surface nets: a vertex in every grid cube the surface passes through,
 *  at the mean of where it crosses the cube's edges, and a quad round every
 *  grid edge it crosses, joining the four cubes about that edge — even
 *  triangles about a cell across, as a scan's are, the outside in front. */
export function polygonize(f: Sdf, min: Vec3, max: Vec3, cell: number): MeshGraph {
  const nx = Math.ceil((max[0] - min[0]) / cell) + 1
  const ny = Math.ceil((max[1] - min[1]) / cell) + 1
  const nz = Math.ceil((max[2] - min[2]) / cell) + 1
  const values = new Float64Array(nx * ny * nz)
  const id = (i: number, j: number, k: number) => (k * ny + j) * nx + i
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const v = f(min[0] + i * cell, min[1] + j * cell, min[2] + k * cell)
        values[id(i, j, k)] = Math.abs(v) < 1e-9 ? 1e-9 : v
      }
  const pos: number[] = []
  const cubeVertex = new Int32Array(nx * ny * nz).fill(-1)
  const sum = [0, 0, 0]
  for (let k = 0; k + 1 < nz; k++)
    for (let j = 0; j + 1 < ny; j++)
      for (let i = 0; i + 1 < nx; i++) {
        let crossings = 0
        sum[0] = sum[1] = sum[2] = 0
        // The cube's twelve edges: from each corner along each axis to the
        // corner one step further, both corners in the cube.
        for (let c = 0; c < 8; c++) {
          const ci = c & 1, cj = (c >> 1) & 1, ck = (c >> 2) & 1
          const fa = values[id(i + ci, j + cj, k + ck)]
          for (let axis = 0; axis < 3; axis++) {
            const step = [ci, cj, ck]
            if (step[axis] === 1) continue
            step[axis] = 1
            const fb = values[id(i + step[0], j + step[1], k + step[2])]
            if (fa < 0 === fb < 0) continue
            const t = fa / (fa - fb)
            const from = [ci, cj, ck]
            for (let q = 0; q < 3; q++) sum[q] += from[q] + (q === axis ? t : 0)
            crossings++
          }
        }
        if (!crossings) continue
        cubeVertex[id(i, j, k)] = pos.length / 3
        pos.push(min[0] + (i + sum[0] / crossings) * cell, min[1] + (j + sum[1] / crossings) * cell, min[2] + (k + sum[2] / crossings) * cell)
      }
  const tris: number[] = []
  const P = (v: number) => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]
  const put = (a: number, b: number, c: number, out: number[]) => {
    const pa = P(a), pb = P(b), pc = P(c)
    const u = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]], w = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]]
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
    if (n[0] * out[0] + n[1] * out[1] + n[2] * out[2] >= 0) tris.push(a, b, c)
    else tris.push(a, c, b)
  }
  const d2 = (a: number, b: number) => { const x = P(a), y = P(b); return (x[0] - y[0]) ** 2 + (x[1] - y[1]) ** 2 + (x[2] - y[2]) ** 2 }
  for (let k = 1; k + 1 < nz; k++)
    for (let j = 1; j + 1 < ny; j++)
      for (let i = 1; i + 1 < nx; i++) {
        const fa = values[id(i, j, k)]
        for (let axis = 0; axis < 3; axis++) {
          const b = axis === 0 ? id(i + 1, j, k) : axis === 1 ? id(i, j + 1, k) : id(i, j, k + 1)
          if (axis === 0 ? i + 1 >= nx : axis === 1 ? j + 1 >= ny : k + 1 >= nz) continue
          const fb = values[b]
          if (fa < 0 === fb < 0) continue
          // The four cubes round the edge, in turn about it.
          const [u, w] = axis === 0 ? [[0, 1, 0], [0, 0, 1]] : axis === 1 ? [[0, 0, 1], [1, 0, 0]] : [[1, 0, 0], [0, 1, 0]]
          const cube = (su: number, sw: number) => cubeVertex[id(i - su * u[0] - sw * w[0], j - su * u[1] - sw * w[1], k - su * u[2] - sw * w[2])]
          const q = [cube(1, 1), cube(0, 1), cube(0, 0), cube(1, 0)]
          if (q.some((v) => v < 0)) continue
          const out = [0, 0, 0]
          out[axis] = fa < 0 ? 1 : -1
          if (d2(q[0], q[2]) <= d2(q[1], q[3])) {
            put(q[0], q[1], q[2], out)
            put(q[0], q[2], q[3], out)
          } else {
            put(q[0], q[1], q[3], out)
            put(q[1], q[2], q[3], out)
          }
        }
      }
  return buildMeshGraph({ kind: 'indexed', positions: Float32Array.from(pos), indices: Uint32Array.from(tris) })
}

/** A profile of (radius, z) points, from the axis at the bottom to the axis
 *  at the top, turned about z in `segments` steps as a CAD export would
 *  tessellate it: long facets, vertices only on the profile's corners. */
export function revolve(profile: [number, number][], segments: number): MeshGraph {
  const pos: number[] = []
  const tris: number[] = []
  const rings: number[] = []
  const bottom = 0
  pos.push(0, 0, profile[0][1])
  for (let i = 1; i + 1 < profile.length; i++) {
    rings.push(pos.length / 3)
    const [r, z] = profile[i]
    for (let s = 0; s < segments; s++) {
      const a = (2 * Math.PI * s) / segments
      pos.push(r * Math.cos(a), r * Math.sin(a), z)
    }
  }
  const top = pos.length / 3
  pos.push(0, 0, profile[profile.length - 1][1])
  for (let s = 0; s < segments; s++) {
    const s1 = (s + 1) % segments
    tris.push(bottom, rings[0] + s1, rings[0] + s)
    const last = rings[rings.length - 1]
    tris.push(top, last + s, last + s1)
  }
  for (let i = 0; i + 1 < rings.length; i++)
    for (let s = 0; s < segments; s++) {
      const s1 = (s + 1) % segments
      const a = rings[i] + s, b = rings[i] + s1, c = rings[i + 1] + s, d = rings[i + 1] + s1
      tris.push(a, b, d, a, d, c)
    }
  return buildMeshGraph({ kind: 'indexed', positions: Float32Array.from(pos), indices: Uint32Array.from(tris) })
}

/** A rod about z, `radius` at the root, with a ridge of `depth` and `pitch`
 *  running round it as a helix (a 60°-ish triangular thread), from z = 0 to
 *  `length`, its ends closed flat. */
export function threadedRod(radius: number, depth: number, pitch: number, length: number, segments = 72, step = 0.25): MeshGraph {
  const rows = Math.round(length / step) + 1
  const pos: number[] = []
  const tris: number[] = []
  for (let j = 0; j < rows; j++) {
    const z = (j * length) / (rows - 1)
    for (let s = 0; s < segments; s++) {
      const a = (2 * Math.PI * s) / segments
      const phase = (((z - (pitch * a) / (2 * Math.PI)) / pitch) % 1 + 1) % 1
      const r = radius + depth * (1 - Math.abs(2 * phase - 1))
      pos.push(r * Math.cos(a), r * Math.sin(a), z)
    }
  }
  const bottom = pos.length / 3
  pos.push(0, 0, 0)
  const top = pos.length / 3
  pos.push(0, 0, length)
  for (let j = 0; j + 1 < rows; j++)
    for (let s = 0; s < segments; s++) {
      const s1 = (s + 1) % segments
      const a = j * segments + s, b = j * segments + s1, c = (j + 1) * segments + s, d = (j + 1) * segments + s1
      tris.push(a, b, d, a, d, c)
    }
  const last = (rows - 1) * segments
  for (let s = 0; s < segments; s++) {
    const s1 = (s + 1) % segments
    tris.push(bottom, s1, s)
    tris.push(top, last + s, last + s1)
  }
  return buildMeshGraph({ kind: 'indexed', positions: Float32Array.from(pos), indices: Uint32Array.from(tris) })
}

// ---- The parts the tests read -------------------------------------------------

/** A screwdriver as CAD exports it: a 30 mm handle 100 mm long tapering to
 *  27 mm at its top, the shaft 6 mm across and 90 mm long above it. */
export function screwdriver(): MeshGraph {
  return revolve([[0, 0], [15, 0], [13.5, 100], [3, 100], [3, 190], [0, 190]], 48)
}

/** A hammer: a 28 mm handle 160 mm long up z into a 110 × 32 × 32 mm head
 *  lying along x. */
export function hammer(cell = 1.25): MeshGraph {
  const f = union(rodZ(0, 0, 14, 0.3, 170), box([0, 0, 176.3], [55, 16, 16]))
  return polygonize(f, [-58, -19, -3], [58, 19, 195], cell)
}

/** A knob 30 mm across and 20 mm tall, its top edge rounded, on an
 *  80 × 80 × 6 mm plate lying on z = 0. */
export function knobOnPlate(cell = 1.1): MeshGraph {
  const f = union(box([0, 0, 3.05], [40, 40, 3]), rodZ(0, 0, 15, 5, 26.05, 3))
  return polygonize(f, [-43, -43, -3], [43, 43, 29], cell)
}

/** An L bracket: a 60 × 40 × 5 base on z = 0 with two 8 mm holes through
 *  it, and a 60 × 5 × 40 upright along its back edge. */
export function lBracket(cell = 0.5): MeshGraph {
  const base = box([0, 0, 2.55], [30, 20, 2.5])
  const upright = box([0, 17.55, 20.05], [30, 2.5, 20])
  const holes = union(rodZ(-15, -5, 4, -5, 10), rodZ(15, -5, 4, -5, 10))
  return polygonize(minus(union(base, upright), holes), [-33, -23, -3], [33, 23, 43], cell)
}

/** A 60 × 40 × 4 mm plate with, when `strokes`, five raised bars 2 mm wide,
 *  12 mm long and 0.6 mm high across the middle of its top — lettering's
 *  strokes. */
export function letteredPlate(strokes = true, cell = 0.4): MeshGraph {
  const parts = [box([0, 0, 2.02], [30, 20, 2])]
  if (strokes) for (let i = -2; i <= 2; i++) parts.push(box([i * 5, 0, 4.02], [1, 6, 0.6]))
  return polygonize(union(...parts), [-32, -22, -1.5], [32, 22, 6], cell)
}
