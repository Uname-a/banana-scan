// SPDX-License-Identifier: AGPL-3.0-only
// The mask helpers (T28): grow, shrink, falloff, the angle mask, the bed,
// the edge guard, off limits.

import { describe, expect, it } from 'vitest'
import {
  angleMask, bedMask, edgeDistance, edgeGuardWeights, falloffCurve, falloffWeights, growMask, shrinkMask,
  surfaceGraph, withoutOffLimits,
} from '../core/masks'
import { refineWhere, type RefineResult } from '../core/refine'
import { all, cube, plate } from './applyShapes'

describe('grow and shrink', () => {
  // A plate 30 mm across, vertices 1 mm apart, centred on the origin.
  const m = plate(31, 31, 1, -15, -15)
  const g = surfaceGraph(m.positions, m.indices)
  const n = m.positions.length / 3
  const r = (v: number) => Math.hypot(m.positions[v * 3], m.positions[v * 3 + 1])
  const disk = (radius: number) => {
    const out = new Float32Array(n)
    for (let v = 0; v < n; v++) out[v] = r(v) <= radius ? 1 : 0
    return out
  }

  it('grows a disk by a distance, right within an edge length', () => {
    const grown = growMask(g, disk(5), 6)
    for (let v = 0; v < n; v++) {
      if (r(v) <= 11 - 1) expect(grown[v]).toBe(1)
      if (grown[v] > 0) expect(r(v)).toBeLessThanOrEqual(11 + 1)
    }
  })

  it('shrinks a disk by a distance, right within an edge length', () => {
    const shrunk = shrinkMask(g, disk(10), 4)
    let left = 0
    for (let v = 0; v < n; v++) {
      if (r(v) <= 6 - 1) expect(shrunk[v]).toBe(1)
      if (shrunk[v] > 0) {
        expect(r(v)).toBeLessThanOrEqual(6 + 1)
        left++
      }
    }
    expect(left).toBeGreaterThan(0)
  })
})

describe('falloff', () => {
  it('fades from the mask’s edge by the curve, at known distances', () => {
    // Vertices 0.5 mm apart; the mask holds x ≤ 0, so the nearest vertex
    // it leaves out is at x = 0.5.
    const m = plate(41, 5, 0.5, -10, -1)
    const g = surfaceGraph(m.positions, m.indices)
    const n = m.positions.length / 3
    const mask = new Float32Array(n)
    for (let v = 0; v < n; v++) mask[v] = m.positions[v * 3] <= 1e-6 ? 1 : 0
    const find = (x: number) => {
      for (let v = 0; v < n; v++) if (Math.abs(m.positions[v * 3] - x) < 1e-6 && Math.abs(m.positions[v * 3 + 1]) < 1e-6) return v
      throw new Error('no vertex')
    }
    const at = find(-2) // 2.5 mm from x = 0.5
    const t = 2.5 / 4
    expect(falloffWeights(g, mask, 4, 'linear')[at]).toBeCloseTo(t, 4)
    expect(falloffWeights(g, mask, 4, 'smooth')[at]).toBeCloseTo(t * t * (3 - 2 * t), 4)
    expect(falloffWeights(g, mask, 4, 'ease')[at]).toBeCloseTo(1 - (1 - t) ** 2, 4)
    expect(falloffWeights(g, mask, 4, 'linear')[find(-6)]).toBe(1)
    expect(falloffWeights(g, mask, 4, 'linear')[find(2)]).toBe(0)
    expect(falloffCurve('smooth', 0.5)).toBeCloseTo(0.5, 9)
    expect(falloffCurve('ease', 1)).toBe(1)
  })
})

describe('masks on a cube', () => {
  // A 10 mm cube cut to 0.7 mm edges or shorter.
  const c = cube(10)
  const fine = refineWhere(c.positions, c.indices, all(c.indices), 0.7) as RefineResult
  const n = fine.positions.length / 3
  const p = fine.positions

  it('the angle mask picks the top face', () => {
    const up = angleMask(p, fine.indices, [0, 0, 1], 10, 'up')
    const down = angleMask(p, fine.indices, [0, 0, 1], 10, 'down')
    for (let v = 0; v < n; v++) {
      expect(up[v]).toBe(Math.abs(p[v * 3 + 2] - 5) < 1e-6 ? 1 : 0)
      expect(down[v]).toBe(Math.abs(p[v * 3 + 2] + 5) < 1e-6 ? 1 : 0)
    }
  })

  it('the bed is the bottom face, at its level', () => {
    const bed = bedMask(p, fine.indices, [0, 0, -1])
    expect(bed.level).toBeCloseTo(5, 6)
    for (let v = 0; v < n; v++) expect(bed.mask[v]).toBe(Math.abs(p[v * 3 + 2] + 5) < 1e-6 ? 1 : 0)
  })

  it('the edge guard keeps the set distance off the cube’s edges', () => {
    const g = surfaceGraph(p, fine.indices)
    const d = edgeDistance(g, fine.indices)
    const guard = edgeGuardWeights(d, 2)
    for (let v = 0; v < n; v++) {
      // The distance to the nearest edge of the face the vertex is on.
      const x = Math.abs(p[v * 3]), y = Math.abs(p[v * 3 + 1]), z = Math.abs(p[v * 3 + 2])
      const sorted = [x, y, z].sort((a, b) => b - a)
      const true_ = 5 - sorted[1]
      expect(d[v]).toBeGreaterThanOrEqual(true_ - 1e-4)
      // Within an edge length: the edges' vertices are 0.625 mm apart.
      expect(d[v]).toBeLessThanOrEqual(true_ + 0.7)
      if (true_ <= 2 - 0.75) expect(guard[v]).toBe(0)
      if (true_ > 2.2) expect(guard[v]).toBe(1)
    }
  })

  it('off limits takes its share out of every layer', () => {
    const a = new Float32Array([1, 0.5, 1]), b = new Float32Array([0.2, 1, 1])
    const [x, y] = withoutOffLimits([a, b], new Float32Array([1, 0.5, 0]))
    expect([...x]).toEqual([0, 0.25, 1])
    expect([...y]).toEqual([0, 0.5, 1])
  })
})
