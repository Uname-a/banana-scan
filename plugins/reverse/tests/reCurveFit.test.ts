// SPDX-License-Identifier: AGPL-3.0-only
// Runs of points as curves (core/curveFit.ts): a smooth curve through points,
// lines and arcs known for what they are, a run cut at its corners, a loop
// closed with one tangent, a scan's scatter not followed.
import { describe, expect, it } from 'vitest'
import type { Vec3 } from '../../../src/core/types'
import { dot, len, sub } from '../../../src/core/vec'
import { curveThrough, shapeOf } from '../core/curveFit'
import { curveOfPieces, type PathCurve } from '../core/pathPlanes'

const pathOf = (pieces: Parameters<typeof curveOfPieces>[0]): PathCurve => {
  const c = curveOfPieces(pieces)
  if (typeof c === 'string') throw new Error(c)
  return c
}
const through = (points: Vec3[], closed: boolean) => {
  const piece = curveThrough(points, closed)
  if (!piece) throw new Error('no curve')
  return [piece]
}
const lengthOf = (pieces: Parameters<typeof curveOfPieces>[0]) => pathOf(pieces).spans.reduce((s, x) => s + x.length, 0)
const helix = (t: number): Vec3 => [20 * Math.cos(t), 20 * Math.sin(t), 5 * t]
/** The same scatter every run: a sine too fast to be a shape. */
const noise = (i: number) => 0.03 * Math.sin(i * 12.9898 + 1) * Math.cos(i * 78.233)

describe('a curve through points', () => {
  it('passes every point and bends evenly between them', () => {
    const points = Array.from({ length: 9 }, (_, i) => helix(i * 0.4))
    const path = pathOf(through(points, false))
    expect(path.spans.reduce((s, x) => s + x.length, 0)).toBeCloseTo(3.2 * Math.hypot(20, 5), 1)
    for (const p of points) {
      let best = Infinity
      for (const span of path.spans) for (let k = 0; k <= 800; k++) best = Math.min(best, len(sub(span.at((span.length * k) / 800).point, p)))
      expect(best).toBeLessThan(0.05)
    }
  })

  it('is a line through two, and closes round with one tangent', () => {
    expect(curveThrough([[0, 0, 0], [10, 0, 0]])).toEqual({ kind: 'line', a: [0, 0, 0], b: [10, 0, 0] })
    const ring = Array.from({ length: 12 }, (_, i): Vec3 => [10 * Math.cos((i * Math.PI) / 6), 10 * Math.sin((i * Math.PI) / 6), 0])
    const path = pathOf(through(ring, true))
    expect(path.closed).toBe(true)
    const first = path.spans[0]
    const last = path.spans[path.spans.length - 1]
    expect(dot(first.at(0).tangent, last.at(last.length).tangent)).toBeGreaterThan(0.99999)
    expect(path.spans.reduce((s, x) => s + x.length, 0)).toBeCloseTo(20 * Math.PI, 1)
  })
})

describe('a run read as what it is', () => {
  it('knows a line, an arc and a circle under a scan’s scatter', () => {
    const line = Array.from({ length: 200 }, (_, i): Vec3 => [i * 0.2, noise(i), noise(i + 500)])
    const l = shapeOf(line, { closed: false, tolerance: 0.02 })!
    expect(l.pieces.map((p) => p.kind)).toEqual(['line'])
    const arc = Array.from({ length: 200 }, (_, i): Vec3 => [(30 + noise(i)) * Math.cos(i * 0.01), (30 + noise(i)) * Math.sin(i * 0.01), noise(i + 300)])
    const a = shapeOf(arc, { closed: false, tolerance: 0.02 })!
    expect(a.pieces.map((p) => p.kind)).toEqual(['arc'])
    expect(lengthOf(a.pieces)).toBeCloseTo(30 * 1.99, 1)
    const ring = Array.from({ length: 200 }, (_, i): Vec3 => [12 * Math.cos((i * Math.PI) / 100), 12 * Math.sin((i * Math.PI) / 100), 3])
    const c = shapeOf(ring, { closed: true, tolerance: 0.02 })!
    expect(c.pieces).toHaveLength(1)
    expect(c.pieces[0]).toMatchObject({ kind: 'circle', radius: expect.closeTo(12, 3) })
  })

  it('cuts at a corner and keeps it sharp', () => {
    const run: Vec3[] = [...Array.from({ length: 50 }, (_, i): Vec3 => [i * 0.4, 0, 0]), ...Array.from({ length: 51 }, (_, i): Vec3 => [20, i * 0.4, 0])]
    const s = shapeOf(run, { closed: false, tolerance: 0.02, corners: true })!
    expect(s.pieces.map((p) => p.kind)).toEqual(['line', 'line'])
    expect(s.corners).toBe(1)
    expect(lengthOf(s.pieces)).toBeCloseTo(40, 2)
  })

  it('leaves a small round a round, where the two sides of a corner would meet far off it', () => {
    // A rectangle of 30 by 20 with two corners rounded by 3, the other two
    // sharp, its points 0.6 apart: six of them either side span the round.
    const quarter = (cx: number, cy: number, from: number) => Array.from({ length: 8 }, (_, i): Vec3 => [cx + 3 * Math.cos(from + (i * Math.PI) / 16), cy + 3 * Math.sin(from + (i * Math.PI) / 16), 0])
    const side = (a: Vec3, b: Vec3) => {
      const n = Math.round(len(sub(b, a)) / 0.6)
      return Array.from({ length: n }, (_, i): Vec3 => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n, 0])
    }
    const run = [...side([0, 0, 0], [30, 0, 0]), ...side([30, 0, 0], [30, 17, 0]), ...quarter(27, 17, 0), ...side([27, 20, 0], [3, 20, 0]), ...quarter(3, 17, Math.PI / 2), ...side([0, 17, 0], [0, 0, 0])]
    const s = shapeOf(run, { closed: true, tolerance: 0.02, corners: true })!
    expect(s.corners).toBe(2)
    expect(s.max).toBeLessThan(0.05)
    expect(lengthOf(s.pieces)).toBeCloseTo(100 - 6 * (2 - Math.PI / 2), 1)
  })

  it('follows a bent run within the tolerance, and one smooth spline when asked', () => {
    const run = Array.from({ length: 300 }, (_, i) => helix(i * 0.01))
    const s = shapeOf(run, { closed: false, tolerance: 0.02 })!
    expect(s.max).toBeLessThan(0.02)
    expect(s.pieces[0].kind).toBe('spline')
    const flat = shapeOf(Array.from({ length: 100 }, (_, i): Vec3 => [i * 0.2, 0, 0]), { closed: false, tolerance: 0.02, plain: true })!
    expect(flat.pieces[0].kind).toBe('spline')
  })
})
