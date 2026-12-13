// SPDX-License-Identifier: AGPL-3.0-only
// The repeat found from the autocorrelation (T13): a sine grid and a
// pyramid knurl at several turns, an oblique lattice, ribs, a noisy field
// with holes in it — each lattice within 1 % and sure of itself — and
// random noise, which must not be taken for a pattern.

import { describe, expect, it } from 'vitest'
import { autocorrelation, findPeriod } from '../core/period'
import { latticeError, lattice, makeField, normal, pyramids, ribs, rng, sineGrid, smoothNoise, type V2 } from './tileFields'

function square(p: number, deg: number): [V2, V2] {
  const a = (deg * Math.PI) / 180
  return [
    [p * Math.cos(a), p * Math.sin(a)],
    [-p * Math.sin(a), p * Math.cos(a)],
  ]
}

describe('autocorrelation', () => {
  it('is 1 at lag zero and at a whole period, −1 half a period across a sine', () => {
    const f = makeField(64, 8, 0.1, (x) => Math.sin((2 * Math.PI * x) / 1.6))
    const ac = autocorrelation(f)
    const w = 2 * ac.lx + 1
    const at = (x: number, y: number): number => ac.values[(y + ac.ly) * w + x + ac.lx]
    expect(at(0, 0)).toBeCloseTo(1, 12)
    expect(at(16, 0)).toBeCloseTo(1, 2)
    expect(at(8, 0)).toBeCloseTo(-1, 2)
    expect(at(0, 3)).toBeCloseTo(1, 6)
  })

  it('counts nothing for empty cells', () => {
    const f = makeField(64, 8, 0.1, (x) => Math.sin((2 * Math.PI * x) / 1.6))
    for (let i = 0; i < f.heights.length; i += 3) f.heights[i] = Number.NaN
    const ac = autocorrelation(f)
    const w = 2 * ac.lx + 1
    expect(ac.values[ac.ly * w + ac.lx + 16]).toBeCloseTo(1, 2)
  })
})

describe('findPeriod', () => {
  for (const deg of [0, 17, 30, 45]) {
    it(`finds a sine grid turned ${deg}° within 1 %`, () => {
      const p = 1
      const f = makeField(128, 128, 0.1, sineGrid(p, deg))
      const found = findPeriod(f)
      expect(found.oneWay).toBe(false)
      expect(latticeError(found, square(p, deg))).toBeLessThan(0.01)
      expect(found.confidence).toBeGreaterThan(0.8)
    })
  }

  for (const deg of [0, 30, 60]) {
    it(`finds a pyramid knurl turned ${deg}° within 1 %`, () => {
      const p = 1.6
      const f = makeField(128, 128, 0.1, pyramids(p, deg))
      const found = findPeriod(f)
      expect(latticeError(found, square(p, deg))).toBeLessThan(0.01)
      expect(found.confidence).toBeGreaterThan(0.8)
    })
  }

  it('finds an oblique lattice and gives its two shortest vectors', () => {
    const a: V2 = [2.5, 0]
    const b: V2 = [1.25, 2]
    const found = findPeriod(makeField(160, 160, 0.1, lattice(a, b)))
    expect(latticeError(found, [a, b])).toBeLessThan(0.01)
    expect(Math.hypot(...found.a)).toBeCloseTo(Math.hypot(...b), 1)
    expect(found.confidence).toBeGreaterThan(0.8)
  })

  it('finds ribs as a one-way repeat square to them', () => {
    const p = 0.8
    const deg = 20
    const found = findPeriod(makeField(128, 128, 0.1, ribs(p, deg)))
    expect(found.oneWay).toBe(true)
    const la = Math.hypot(...found.a)
    expect(Math.abs(la - p) / p).toBeLessThan(0.01)
    // Square to crests running at 20°.
    const along = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)]
    expect(Math.abs(found.a[0] * along[0] + found.a[1] * along[1]) / la).toBeLessThan(0.02)
    expect(found.confidence).toBeGreaterThan(0.8)
  })

  it('finds the repeat through noise and holes', () => {
    const p = 1.2
    const g = normal(rng(3))
    const f = makeField(128, 128, 0.1, sineGrid(p, 12))
    for (let i = 0; i < f.heights.length; i++) f.heights[i] += 0.08 * g()
    for (let r = 40; r < 70; r++) for (let c = 30; c < 55; c++) f.heights[r * 128 + c] = Number.NaN
    const found = findPeriod(f)
    expect(latticeError(found, square(p, 12))).toBeLessThan(0.01)
    expect(found.confidence).toBeGreaterThan(0.6)
  })

  it('is not sure of a pattern in random noise', () => {
    for (const seed of [1, 2, 3]) {
      const found = findPeriod(smoothNoise(128, 128, 1.5, seed))
      expect(found.confidence).toBeLessThan(0.3)
    }
  })

  it('searches a large field on a crop and a coarsened copy', () => {
    const p = 1
    const f = makeField(300, 200, 0.1, sineGrid(p, 25))
    const found = findPeriod(f, { maxCells: 128 })
    expect(latticeError(found, square(p, 25))).toBeLessThan(0.01)
  })
})
