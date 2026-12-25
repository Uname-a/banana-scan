// SPDX-License-Identifier: AGPL-3.0-only
// The edits that change a scan's shape, each on a made-up mesh whose true
// shape is known: Defeature (core/defeature.ts), Sharpen (core/sharpen.ts)
// and Remesh (core/remesh.ts).
import { describe, expect, it } from 'vitest'
import type { Vec3 } from '../../../src/core/types'
import { gaussian } from '../../../tests/helpers'
import { mulberry32 } from '../../../src/core/fit/ransac'
import { defeatureMesh } from '../core/defeature'
import { sharpenEdge } from '../core/sharpen'
import { remeshMesh } from '../core/remesh'
import { blockMesh, figures, rounded, sheetMesh, verticesWhere, type Made } from './shapeMeshes'

const count = (m: Made) => m.positions.length / 3
const at = (m: Made, v: number): Vec3 => [m.positions[v * 3], m.positions[v * 3 + 1], m.positions[v * 3 + 2]]
const noise = (sigma: number, seed: number) => {
  const rand = mulberry32(seed)
  return () => sigma * gaussian(rand)
}

describe('defeature', () => {
  /** Lettering on a bore's wall: a ball's sheet, radius 60, with a bump. */
  const R = 60
  const ball = (x: number, y: number) => Math.sqrt(R * R - x * x - y * y) - R
  const bump = (x: number, y: number) => (Math.hypot(x, y) < 4 ? 1.5 : Math.hypot(x, y) < 5 ? 1.5 * (5 - Math.hypot(x, y)) : 0)

  it('takes a boss off and carries the ball round it across, nothing else moved', () => {
    const m = sheetMesh(15, 15, 0.5, (x, y) => ball(x, y) + bump(x, y))
    const r = defeatureMesh(m.positions, m.indices, count(m), { vertices: verticesWhere(m, ([x, y]) => Math.hypot(x, y) < 5.8) })
    expect(r.report).toMatchObject({ patches: 1, shutIn: 0 })
    expect(r.report.stood).toBeCloseTo(1.5, 1)
    for (let v = 0; v < count(r); v++) {
      const [x, y, z] = at(r, v)
      expect(Math.abs(z - ball(x, y))).toBeLessThan(2e-3)
    }
    expect(figures(r)).toMatchObject({ open: figures(m).open, bad: 0, flipped: 0 })
    for (let v = 0; v < count(m); v++) if (r.vertexMap[v] >= 0) expect(at(r, r.vertexMap[v])).toEqual(at(m, v))
    // The triangles it says it made are the patch.
    expect(r.changed).toHaveLength(r.report.triangles)
  })

  it('takes what a marking round the foot shuts in, and widens a marking by a margin', () => {
    const m = sheetMesh(15, 15, 0.5, (x, y) => bump(x, y))
    const ring = defeatureMesh(m.positions, m.indices, count(m), { vertices: verticesWhere(m, ([x, y]) => Math.hypot(x, y) < 5.8 && Math.hypot(x, y) > 3) })
    expect(ring.report.shutIn).toBeGreaterThan(20)
    const wide = defeatureMesh(m.positions, m.indices, count(m), { vertices: verticesWhere(m, ([x, y]) => Math.hypot(x, y) < 3), margin: 4 })
    for (const r of [ring, wide]) for (let v = 0; v < count(r); v++) expect(Math.abs(at(r, v)[2])).toBeLessThan(1e-5)
  })

  it('is refused at the open rim, and where it would cut the part in two', () => {
    const m = sheetMesh(15, 15, 1, () => 0)
    expect(() => defeatureMesh(m.positions, m.indices, count(m), { vertices: verticesWhere(m, ([x]) => x > 11) })).toThrow(/open rim/)
    const bar = blockMesh([20, 4, 4], 1)
    expect(() => defeatureMesh(bar.positions, bar.indices, count(bar), { vertices: verticesWhere(bar, ([x]) => Math.abs(x) < 3) })).toThrow(/cuts it in two/)
    expect(() => defeatureMesh(m.positions, m.indices, count(m), { vertices: Uint32Array.of(3) })).toThrow(/No triangle/)
  })
})

describe('sharpen', () => {
  const HALF: Vec3 = [20, 12, 8]
  const SIGMA = 0.01
  /** Two sides of the block's edges, as `[axis, side]` each. */
  const sides = (k: number, s: number, clear = 3) => ([...p]: Vec3) =>
    s * p[k] > HALF[k] - 0.1 && [0, 1, 2].every((i) => i === k || Math.abs(p[i]) < HALF[i] - clear)

  it('makes the twelve edges of a scanned block sharp, within the scan’s scatter of the true ones', () => {
    let m: Made = blockMesh(HALF, 0.5, rounded(HALF, 1, noise(SIGMA, 7)))
    const start = figures(m).volume
    let edges = 0
    for (const [a, b] of [[0, 1], [0, 2], [1, 2]]) for (const sa of [1, -1]) for (const sb of [1, -1]) {
      const r = sharpenEdge(m.positions, m.indices, count(m), { a: verticesWhere(m, sides(a, sa)), b: verticesWhere(m, sides(b, sb)) })
      expect(r.report.convex).toBe(true)
      expect(r.report.turnDeg).toBeCloseTo(90, 0)
      expect(r.report.scatter[0]).toBeLessThan(1.5 * SIGMA)
      expect(r.report.stood).toBeGreaterThan(0.35)
      // Where it runs into the block's corner the rounding stands off more.
      expect(r.report.stood).toBeLessThan(0.75)
      const free = 3 - a - b
      expect(r.report.length).toBeGreaterThan(2 * HALF[free] - 2.5)
      // The edge itself: every mesh point near the true edge, clear of the
      // block's corners, and one at least every triangle along it.
      const along: number[] = []
      for (let v = 0; v < count(r); v++) {
        const p = at(r, v)
        const off = Math.hypot(sa * p[a] - HALF[a], sb * p[b] - HALF[b])
        if (off < 0.05 && Math.abs(p[free]) < HALF[free] - 1.2) {
          along.push(p[free])
          expect(off).toBeLessThan(SIGMA)
        }
      }
      along.sort((p, q) => p - q)
      expect(Math.max(...along.slice(1).map((v, i) => v - along[i]))).toBeLessThan(1)
      m = r
      edges++
    }
    expect(edges).toBe(12)
    const end = figures(m)
    expect(end).toMatchObject({ open: 0, bad: 0, flipped: 0 })
    // Nearly all that the rounding took off is back; the corners stay round.
    const whole = 8 * HALF[0] * HALF[1] * HALF[2]
    expect(whole - end.volume).toBeLessThan(0.08 * (whole - start))
  })

  it('carries a bore’s wall and a face to the circle they meet in, and fills an inside corner', () => {
    // A turned step: radius 10 up to z = 0, a floor out to 20, filleted 1.
    const r0 = 10
    const f = 1
    const n = 160
    const path: [number, number][] = []
    for (let z = 6; z > f; z -= 0.5) path.push([r0, z])
    for (let i = 0; i <= 6; i++) path.push([r0 + f - f * Math.cos((i * Math.PI) / 12), f - f * Math.sin((i * Math.PI) / 12)])
    for (let r = r0 + f + 0.5; r < 18; r += 0.5) path.push([r, 0])
    const positions: number[] = []
    const indices: number[] = []
    for (const [r, z] of path) for (let i = 0; i < n; i++) positions.push(r * Math.cos((2 * Math.PI * i) / n), r * Math.sin((2 * Math.PI * i) / n), z)
    for (let j = 0; j + 1 < path.length; j++) for (let i = 0; i < n; i++) {
      const [a, b, c, d] = [j * n + i, j * n + ((i + 1) % n), (j + 1) * n + ((i + 1) % n), (j + 1) * n + i]
      indices.push(a, d, c, a, c, b)
    }
    const m = { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) }
    const r = sharpenEdge(m.positions, m.indices, count(m), { a: verticesWhere(m, ([, , z]) => z > 1.5), b: verticesWhere(m, ([x, y]) => Math.hypot(x, y) > 12) })
    expect(r.report).toMatchObject({ convex: false, closed: true })
    expect(r.report.length).toBeCloseTo(2 * Math.PI * r0, 0)
    expect(r.report.turnDeg).toBeCloseTo(90, 1)
    for (let v = 0; v < count(r); v++) {
      const [x, y, z] = at(r, v)
      expect(Math.min(Math.abs(Math.hypot(x, y) - r0), Math.abs(z))).toBeLessThan(1e-3)
    }
  })

  it('is refused for regions that meet in no edge', () => {
    const m = blockMesh(HALF, 1, rounded(HALF, 1))
    const run = (a: Uint32Array, b: Uint32Array) => () => sharpenEdge(m.positions, m.indices, count(m), { a, b })
    expect(run(verticesWhere(m, sides(0, 1)), verticesWhere(m, sides(0, -1)))).toThrow(/no rounded edge|do not meet/)
    expect(run(verticesWhere(m, sides(0, 1)), Uint32Array.of(1, 2, 3))).toThrow(/at least/)
  })
})

describe('remesh', () => {
  it('lays even triangles on a block, its edges and corners kept', () => {
    const half: Vec3 = [10, 6, 4]
    const m = blockMesh(half, 4)
    const r = remeshMesh(m.positions, m.indices, count(m), { size: 1, sharpDeg: 30 })
    expect(figures(r)).toMatchObject({ open: 0, bad: 0, flipped: 0 })
    expect(figures(r).volume).toBeCloseTo(8 * 10 * 6 * 4, 2)
    expect(r.report.kept).toBeCloseTo(8 * (10 + 6 + 4), 3)
    expect(r.report.maxOff).toBeLessThan(1e-4)
    expect(r.report.meanEdge).toBeGreaterThan(0.85)
    expect(r.report.meanEdge).toBeLessThan(1.15)
    expect(r.report.longest).toBeLessThan(1.7)
    expect(r.report.shortest).toBeGreaterThan(0.45)
    for (const x of [-10, 10]) for (const y of [-6, 6]) for (const z of [-4, 4]) expect(verticesWhere(r, (p) => Math.hypot(p[0] - x, p[1] - y, p[2] - z) < 1e-4)).toHaveLength(1)
  })

  it('thins a crowded sheet, its rim where it was and its height within the size’s sagitta', () => {
    const z = (x: number, y: number) => (x * x + y * y) / 80
    const m = sheetMesh(10, 8, 0.4, z)
    const r = remeshMesh(m.positions, m.indices, count(m), { size: 1.2, sharpDeg: 30 })
    expect(r.report.triangles).toBeLessThan(m.indices.length / 3 / 5)
    expect(figures(r)).toMatchObject({ bad: 0, flipped: 0 })
    for (let v = 0; v < count(r); v++) {
      const [x, y, h] = at(r, v)
      expect(Math.abs(h - z(x, y))).toBeLessThan(3e-3)
    }
    expect(r.report.maxOff).toBeLessThan(0.02)
    expect(verticesWhere(r, ([x]) => x > 9.9999).length).toBeGreaterThan(10)
    expect(() => remeshMesh(m.positions, m.indices, count(m), { size: 0.005, sharpDeg: 30 })).toThrow(/is the smallest/)
  })

  it('closes no part up until two of its triangles lie on the same three points', () => {
    // A regular tetrahedron a tenth of the size, and a double pyramid.
    const small = [
      { positions: Float32Array.from([1, 1, 1, 1, -1, -1, -1, 1, -1, -1, -1, 1]), indices: Uint32Array.from([0, 1, 2, 0, 3, 1, 0, 2, 3, 1, 3, 2]) },
      { positions: Float32Array.from([1, 0, 0, -0.5, 0.87, 0, -0.5, -0.87, 0, 0, 0, 1, 0, 0, -1]), indices: Uint32Array.from([0, 1, 3, 1, 2, 3, 2, 0, 3, 1, 0, 4, 2, 1, 4, 0, 2, 4]) },
    ]
    for (const m of small) {
      const r = remeshMesh(m.positions, m.indices, count(m), { size: 10, sharpDeg: null })
      const corners = Array.from({ length: r.indices.length / 3 }, (_, t) => [...r.indices.slice(t * 3, t * 3 + 3)].sort((a, b) => a - b).join())
      expect(new Set(corners).size).toBe(corners.length)
      expect(corners.length).toBeGreaterThanOrEqual(4)
      expect(figures(r)).toMatchObject({ open: 0, bad: 0, flipped: 0 })
      expect(figures(r).volume).toBeGreaterThan(0.1)
    }
  })
})
