// SPDX-License-Identifier: AGPL-3.0-only
// The readouts (T17) of a sine across u, where every one is known: Sa = 2A/π,
// Sq = A/√2, Sz = 2A, the steepest slope atan(2πA/p), and the narrowest
// feature p / (3√2) — the autocorrelation's central peak, cos(2πτ/p), is
// half as high at τ = p/6.

import { describe, expect, it } from 'vitest'
import { surfaceStats } from '../core/stats'
import { makeField, normal, rng } from './tileFields'

describe('surfaceStats', () => {
  it('reads a sine across u', () => {
    const A = 0.2
    // Sixteen periods: the autocorrelation of a few repeats is biased by the
    // part period at its end, about p / (2π · length) of the peak.
    const p = 1.6
    const f = makeField(256, 16, 0.1, (x) => A * Math.sin((2 * Math.PI * x) / p))
    const s = surfaceStats(f)
    // 2A/π, as the mean of |sin| at cell centres has it: n cells to a half
    // period sum to 1 / sin(π / 2n).
    const n = p / 2 / 0.1
    expect(s.sa).toBeCloseTo(A / (n * Math.sin(Math.PI / (2 * n))), 6)
    expect(Math.abs(s.sa - (2 * A) / Math.PI) / ((2 * A) / Math.PI)).toBeLessThan(0.01)
    expect(Math.abs(s.sq - A / Math.SQRT2) / (A / Math.SQRT2)).toBeLessThan(0.001)
    // 2A, less what the cell centres miss of the crest and the trough.
    expect(s.sz).toBeCloseTo(2 * A * Math.cos(Math.PI / (2 * n)), 6)
    expect(s.sp + s.sv).toBeCloseTo(s.sz, 9)
    // atan(2πA/p), as the central difference between cell centres reads it.
    let g = 0
    for (let c = 1; c < 255; c++) g = Math.max(g, Math.abs(f.heights[c + 1] - f.heights[c - 1]) / 0.2)
    const slope = (Math.atan(g) * 180) / Math.PI
    // The difference over two cells reads 2πA/p times sin(kh)/(kh), k = 2π/p,
    // at the cell centre half a cell off the crossing, where the slope is
    // cos(kh/2) of its most.
    const kh = (2 * Math.PI * 0.1) / p
    expect(slope).toBeCloseTo((Math.atan(((2 * Math.PI * A) / p) * (Math.sin(kh) / kh) * Math.cos(kh / 2)) * 180) / Math.PI, 3)
    expect(s.maxSlopeDeg).toBeCloseTo(slope, 4)
    const narrowest = p / (3 * Math.SQRT2)
    expect(Math.abs(s.narrowest - narrowest) / narrowest).toBeLessThan(0.03)
    expect(s.count).toBe(256 * 16)
  })

  it('leaves empty cells out', () => {
    const f = makeField(10, 10, 0.1, () => 1)
    f.heights[3] = Number.NaN
    f.heights[4] = 5
    const s = surfaceStats(f)
    expect(s.count).toBe(99)
    expect(s.sz).toBeCloseTo(4, 6)
  })

  it('reads white noise as features a cell wide or less', () => {
    const g = normal(rng(8))
    const f = makeField(64, 64, 0.1, () => g())
    expect(surfaceStats(f).narrowest).toBeLessThan(0.1)
  })

  it('reads a flat field as all zeros', () => {
    const s = surfaceStats(makeField(8, 8, 0.1, () => 2))
    expect([s.sa, s.sq, s.sz, s.maxSlopeDeg, s.narrowest]).toEqual([0, 0, 0, 0, 0])
  })
})
