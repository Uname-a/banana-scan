// SPDX-License-Identifier: AGPL-3.0-only
// An open rim put right (core/rimEdit.ts) and a mesh parted along a curve
// (core/splitMesh.ts), on made-up sheets whose true shape is known.
import { describe, expect, it } from 'vitest'
import type { Vec3 } from '../../../src/core/types'
import { boundaryLoops } from '../core/boundary'
import { editRim } from '../core/rimEdit'
import { splitMesh } from '../core/splitMesh'
import { blockMesh, figures, rounded, sheetMesh, type Made } from './shapeMeshes'

const count = (m: Made) => m.positions.length / 3
const at = (m: Made, v: number): Vec3 => [m.positions[v * 3], m.positions[v * 3 + 1], m.positions[v * 3 + 2]]
const rims = (m: Made) => boundaryLoops(m.indices, count(m)).loops.map((l) => [...l.vertices].map((v) => at(m, v)))
const areaOf = (m: Made) => {
  let sum = 0
  for (let t = 0; t < m.indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => at(m, m.indices[t + k]))
    const u = b.map((v, k) => v - a[k])
    const w = c.map((v, k) => v - a[k])
    sum += Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2
  }
  return sum
}

describe('a rim', () => {
  const holed = (z: (x: number, y: number) => number = () => 0) => sheetMesh(20, 20, 0.7, z, (x, y) => Math.hypot(x - 2, y + 1) < 6)
  const hole = (m: Made) => rims(m).find((r) => r.every(([x, y]) => Math.hypot(x - 2, y + 1) < 9))!
  const edit = (m: Made, s: Parameters<typeof editRim>[3]) => editRim(m.positions, m.indices, count(m), s)

  it('is made the circle it stands for, and one of a diameter given, wider or tighter', () => {
    const m = holed()
    const r = edit(m, { rim: [2, 5, 0], to: 'circle' })
    expect(r.report.circle!.diameter / 2).toBeGreaterThan(5.7)
    expect(r.report.circle!.diameter / 2).toBeLessThan(6.6)
    expect(Math.hypot(r.report.circle!.center[0] - 2, r.report.circle!.center[1] + 1)).toBeLessThan(0.1)
    for (const d of [2 * 6.1, 9, 16]) {
      const s = edit(m, { rim: [2, 5, 0], to: 'circle', diameter: d })
      const [cx, cy] = s.report.circle!.center
      const rim = hole(s)
      for (const [x, y, z] of rim) {
        expect(Math.hypot(x - cx, y - cy)).toBeCloseTo(d / 2, 4)
        expect(z).toBeCloseTo(0, 5)
      }
      expect(figures(s)).toMatchObject({ bad: 0, flipped: 0 })
      // The sheet less a polygon of that many sides.
      const n = rim.length
      expect(areaOf(s)).toBeCloseTo(1600 - (n / 2) * (d / 2) ** 2 * Math.sin((2 * Math.PI) / n), 1)
      expect(rims(s)).toHaveLength(2)
    }
  })

  it('tells the triangles added from those of the old mesh, a circle come to ring by ring or by rows carried on', () => {
    // So far from round that a circle cuts into the mesh here and lies well
    // out past it there: what was laid on the way to it is trimmed again.
    const ragged = sheetMesh(20, 20, 0.7, () => 0, (x, y) => Math.hypot(x - 2, y + 1) < 7 + 2.5 * Math.sin(3 * Math.atan2(y + 1, x - 2)))
    const oval = sheetMesh(20, 20, 0.7, () => 0, (x, y) => Math.hypot(x, y) > 14 + 2.5 * Math.sin(2 * Math.atan2(y, x)))
    const corners = (x: Made, t: number) => [0, 1, 2].map((k) => at(x, x.indices[t * 3 + k]).map((v) => v.toFixed(5)).join()).sort().join(' ')
    for (const [m, s] of [[ragged, { to: 'circle', diameter: 12 }], [ragged, { to: 'circle', diameter: 15.6 }], [oval, { to: 'circle', diameter: 27 }], [oval, { to: 'circle', diameter: 28.6 }], [oval, { to: 'smooth', size: 20 }]] as const) {
      const old = new Set(Array.from({ length: m.indices.length / 3 }, (_, t) => corners(m, t)))
      const r = edit(m, { rim: [2, 5, 0], ...s })
      const fresh = Array.from({ length: r.indices.length / 3 }, (_, t) => t).filter((t) => !old.has(corners(r, t)))
      const what = JSON.stringify(s)
      expect([...r.changed], what).toEqual(fresh)
      expect(r.report.added, what).toBe(fresh.length)
      expect(r.report.trimmed, what).toBe(m.indices.length / 3 - (r.indices.length / 3 - fresh.length))
    }
  })

  it('is smoothed: a ragged hole in a bent sheet ends within a third of a triangle of the true one', () => {
    const z = (x: number) => Math.sqrt(50 * 50 - x * x) - 50
    const m = holed(z)
    const off = (r: Vec3[]) => {
      const d = r.map(([x, y]) => Math.hypot(x - 2, y + 1))
      const mean = d.reduce((a, b) => a + b) / d.length
      return Math.max(...d.map((v) => Math.abs(v - mean)))
    }
    expect(off(hole(m))).toBeGreaterThan(0.35)
    const r = edit(m, { rim: [2, 5, 0], to: 'smooth', size: 6 })
    expect(off(hole(r))).toBeLessThan(0.25)
    for (const [x, , h] of hole(r)) expect(Math.abs(h - z(x))).toBeLessThan(0.02)
    expect(r.report.length).toBeLessThan(0.95 * r.report.lengthBefore)
    expect(figures(r)).toMatchObject({ bad: 0, flipped: 0 })
  })

  it('has a stretch of it made straight, the rest left', () => {
    const ragged = sheetMesh(20, 10, 0.7, () => 0, (x, y) => x > 15 + 0.5 * Math.sin(3 * y))
    const r = edit(ragged, { rim: 1, to: 'line', between: [[15, -8, 0], [15, 8, 0]] })
    const { from, to } = r.report.line!
    expect(Math.abs(from[0] - 15)).toBeLessThan(0.5)
    expect(Math.abs(from[1] - to[1])).toBeGreaterThan(14)
    const straight = rims(r)[0].filter(([x, y]) => x > 13 && Math.abs(y) < 7)
    expect(straight.length).toBeGreaterThan(15)
    for (const [x, y] of straight) {
      const at = from[0] + ((to[0] - from[0]) * (y - from[1])) / (to[1] - from[1])
      expect(x).toBeCloseTo(at, 4)
    }
    expect(rims(r)).toHaveLength(1)
    expect(figures(r)).toMatchObject({ bad: 0, flipped: 0 })
    expect(() => edit(ragged, { rim: 1, to: 'line' })).toThrow(/two ends/)
  })

  it('is carried on by a distance, along the surface it leaves', () => {
    // A tube, radius 10, open at both ends.
    const n = 80
    const positions: number[] = []
    const indices: number[] = []
    for (let j = 0; j <= 20; j++) for (let i = 0; i < n; i++) positions.push(10 * Math.cos((2 * Math.PI * i) / n), 10 * Math.sin((2 * Math.PI * i) / n), j * 0.8)
    for (let j = 0; j < 20; j++) for (let i = 0; i < n; i++) {
      const [a, b, c, d] = [j * n + i, j * n + ((i + 1) % n), (j + 1) * n + ((i + 1) % n), (j + 1) * n + i]
      indices.push(a, b, c, a, c, d)
    }
    const m = { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) }
    const r = edit(m, { rim: [10, 0, 16], to: 'extend', distance: 5 })
    const z = Array.from({ length: count(r) }, (_, v) => at(r, v))
    expect(Math.max(...z.map((p) => p[2]))).toBeCloseTo(21, 3)
    expect(Math.min(...z.map((p) => p[2]))).toBe(0)
    for (const [x, y] of z) expect(Math.hypot(x, y)).toBeCloseTo(10, 2)
    expect(figures(r)).toMatchObject({ bad: 0, flipped: 0, open: 160 })
    const inner = holed()
    expect(() => edit(inner, { rim: [2, 5, 0], to: 'extend', distance: 9 })).toThrow(/runs into itself/)
    const block = blockMesh([5, 5, 5], 1)
    expect(() => edit(block, { rim: 1, to: 'smooth' })).toThrow(/closed/)
  })
})

describe('a mesh parted', () => {
  const split = (m: Made, s: Parameters<typeof splitMesh>[3]) => splitMesh(m.positions, m.indices, count(m), s)

  it('comes apart along a closed curve, each side open along it, and keeps the one asked for', () => {
    const m = sheetMesh(12, 12, 0.6, (x, y) => (x * x + y * y) / 100)
    const curve = Array.from({ length: 24 }, (_, i): Vec3 => {
      const [x, y] = [5 * Math.cos((i * Math.PI) / 12), 5 * Math.sin((i * Math.PI) / 12)]
      return [x, y, (x * x + y * y) / 100]
    })
    const r = split(m, { line: { curve, closed: true } })
    expect(r.report.pieces).toHaveLength(2)
    expect(r.report.length).toBeCloseTo(24 * 10 * Math.sin(Math.PI / 24), 0)
    expect(figures(r)).toMatchObject({ bad: 0, flipped: 0 })
    expect(areaOf(r)).toBeCloseTo(areaOf(m), 3)
    expect(boundaryLoops(r.indices, count(r)).loops).toHaveLength(3)
    const disc = split(m, { line: { curve, closed: true }, keep: [0, 0, 0] })
    expect(disc.report.pieces.map((p) => p.kept)).toEqual([false, true])
    for (const p of rims(disc)[0]) {
      expect(Math.hypot(p[0], p[1])).toBeLessThan(5.02)
      expect(Math.hypot(p[0], p[1])).toBeGreaterThan(4.93)
    }
    expect(areaOf(disc)).toBeCloseTo(r.report.pieces[1].area, 3)
  })

  it('comes apart along a line from rim to rim, and by a plane; a line that ends inside is refused', () => {
    const m = sheetMesh(10, 10, 0.5, () => 0)
    const r = split(m, { line: { curve: [[-10, -2, 0], [0, 3, 0], [10, 1, 0]], closed: false } })
    expect(r.report.pieces.map((p) => Math.round(p.area)).reduce((a, b) => a + b)).toBe(400)
    // Below the line: 200, and the two trapezia under it.
    expect(Math.min(...r.report.pieces.map((p) => p.area))).toBeCloseTo(400 - (200 + 5 + 20), 0)
    expect(() => split(m, { line: { curve: [[-10, 0, 0], [2, 0, 0]], closed: false } })).toThrow(/does not part/)
    const half: Vec3 = [8, 6, 5]
    const block = blockMesh(half, 1, rounded(half, 1))
    const p = split(block, { line: { origin: [3, 0, 0], normal: [1, 0, 0] }, keep: [-8, 0, 0] })
    expect(Math.max(...Array.from({ length: count(p) }, (_, v) => at(p, v)[0]))).toBeCloseTo(3, 0)
    expect(rims(p)).toHaveLength(1)
    expect(() => split(block, { line: { origin: [30, 0, 0], normal: [1, 0, 0] } })).toThrow(/misses/)
  })
})
