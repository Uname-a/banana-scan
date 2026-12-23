// SPDX-License-Identifier: AGPL-3.0-only
// A tile from the repeat (T14): the smallest rectangle the lattice closes,
// for a square, a turned and an oblique lattice and for ribs; the tile
// closing on itself (its last column carrying on into its first, its top
// into its bottom) and matching the pattern it came from; and the repeats
// stacked, so noise and a dent in the field fall out of the tile.

import { describe, expect, it } from 'vitest'
import { findPeriod } from '../core/period'
import { makeTile, median, tileSides, type TileResult } from '../core/tile'
import { lattice, makeField, normal, pyramids, ribs, rng, sineGrid, type V2 } from './tileFields'

/** RMS of the tile against the formula at the place each cell was taken
 *  from. */
function errorToTruth(t: TileResult, f: (x: number, y: number) => number): number {
  const { cols, rows, heights } = t.field
  let s = 0
  let n = 0
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const h = heights[r * cols + c]
      if (Number.isNaN(h)) continue
      const a = (c + 0.5) / cols
      const b = (r + 0.5) / rows
      const x = t.origin[0] + a * t.u[0] + b * t.v[0]
      const y = t.origin[1] + a * t.u[1] + b * t.v[1]
      s += (h - f(x, y)) ** 2
      n++
    }
  }
  return Math.sqrt(s / n)
}

/** The tile carries on past its last column into its first and past its
 *  top row into its bottom: its first column matches the formula one u
 *  side on, and its first row one v side on, as closely (`bound`, RMS) as
 *  the tile matches the formula where it was taken. */
function expectCloses(t: TileResult, f: (x: number, y: number) => number, bound: number): void {
  const { cols, rows, heights } = t.field
  const at = (a: number, b: number): number => f(t.origin[0] + a * t.u[0] + b * t.v[0], t.origin[1] + a * t.u[1] + b * t.v[1])
  let su = 0
  for (let r = 0; r < rows; r++) su += (heights[r * cols] - at(1 + 0.5 / cols, (r + 0.5) / rows)) ** 2
  let sv = 0
  for (let c = 0; c < cols; c++) sv += (heights[c] - at((c + 0.5) / cols, 1 + 0.5 / rows)) ** 2
  expect(Math.sqrt(su / rows)).toBeLessThan(bound)
  expect(Math.sqrt(sv / cols)).toBeLessThan(bound)
}

describe('median', () => {
  it('is the middle value, or the mean of the middle two', () => {
    expect(median(Float64Array.from([5, 1, 4, 2, 3]), 5)).toBe(3)
    expect(median(Float64Array.from([4, 1, 3, 2]), 4)).toBe(2.5)
    expect(median(Float64Array.from([7, 7, 7, 1, 9, 7]), 6)).toBe(7)
  })
})

describe('tileSides', () => {
  it('takes the lattice itself when it is square', () => {
    const s = tileSides({ a: [1, 0], b: [0, 1.5], confidence: 1 }, 10)
    expect(s).toEqual({ u: [1, 0], v: [0, 1.5] })
  })

  it('takes the smallest rectangle of an oblique lattice', () => {
    const s = tileSides({ a: [1.25, 2], b: [1.25, -2], confidence: 1 }, 20)
    expect(s).not.toBeNull()
    expect(s?.u[0]).toBeCloseTo(2.5, 9)
    expect(s?.u[1]).toBeCloseTo(0, 9)
    expect(s?.v[0]).toBeCloseTo(0, 9)
    expect(s?.v[1]).toBeCloseTo(4, 9)
  })

  it('turns with a turned lattice, or keeps to the field axes when asked', () => {
    const a = (30 * Math.PI) / 180
    const period = { a: [Math.cos(a), Math.sin(a)] as V2, b: [-Math.sin(a), Math.cos(a)] as V2, confidence: 1 }
    const free = tileSides(period, 20)
    expect(Math.hypot(...(free?.u ?? [0, 0]))).toBeCloseTo(1, 9)
    const axes = tileSides(period, 20, 'field', 0.005)
    expect(axes).not.toBeNull()
    if (!axes) return
    expect(Math.abs(axes.u[1]) / Math.hypot(...axes.u)).toBeLessThanOrEqual(0.005)
    expect(Math.abs(axes.v[0]) / Math.hypot(...axes.v)).toBeLessThanOrEqual(0.005)
    // Both are whole combinations of the lattice.
    for (const s of [axes.u, axes.v]) {
      const i = s[0] * Math.cos(a) + s[1] * Math.sin(a)
      const j = -s[0] * Math.sin(a) + s[1] * Math.cos(a)
      expect(Math.abs(i - Math.round(i))).toBeLessThan(1e-9)
      expect(Math.abs(j - Math.round(j))).toBeLessThan(1e-9)
    }
  })

  it('gives nothing when no rectangle fits the limit', () => {
    expect(tileSides({ a: [1, 0], b: [0, 3], confidence: 1 }, 2)).toBeNull()
  })

  it('cuts ribs one spacing across, and along the field axes by a whole number of ribs', () => {
    const p = 0.8
    const th = (20 * Math.PI) / 180
    const a: V2 = [-Math.sin(th) * p, Math.cos(th) * p]
    const free = tileSides({ a, b: [0, 0], confidence: 1, oneWay: true }, 10)
    expect(free?.u).toEqual(a)
    const axes = tileSides({ a, b: [0, 0], confidence: 1, oneWay: true }, 10, 'field')
    expect(axes?.u[0]).toBeCloseTo(p / Math.sin(th), 9)
    expect(axes?.v[1]).toBeCloseTo(p / Math.cos(th), 9)
  })
})

describe('makeTile', () => {
  it('cuts a sine grid into a tile that closes both ways and matches the pattern', () => {
    const f = sineGrid(1, 0)
    const field = makeField(128, 128, 0.1, f)
    const t = makeTile(field, findPeriod(field))
    expect(t.field.cols).toBe(10)
    expect(t.field.rows).toBe(10)
    expect(t.empty).toBe(0)
    expect(errorToTruth(t, f)).toBeLessThan(0.002)
    expectCloses(t, f, 0.002)
  })

  for (const deg of [0, 30]) {
    it(`cuts a knurl turned ${deg}° into a closed tile`, () => {
      const f = pyramids(1.6, deg)
      const field = makeField(128, 128, 0.1, f)
      const t = makeTile(field, findPeriod(field))
      expect(Math.abs(t.shear)).toBeLessThan(0.005)
      expect(Math.abs(t.repeats - 1)).toBeLessThan(0.01)
      expect(errorToTruth(t, f)).toBeLessThan(0.01)
      expectCloses(t, f, 0.01)
    })
  }

  it('cuts an oblique lattice into its smallest rectangle, two repeats', () => {
    const a: V2 = [2.5, 0]
    const b: V2 = [1.25, 2]
    const f = lattice(a, b)
    const field = makeField(160, 160, 0.1, f)
    const t = makeTile(field, findPeriod(field))
    const lu = Math.hypot(...t.u)
    const lv = Math.hypot(...t.v)
    expect(Math.abs(lu - 2.5) / 2.5).toBeLessThan(0.01)
    expect(Math.abs(lv - 4) / 4).toBeLessThan(0.01)
    expect(Math.abs(t.repeats - 2)).toBeLessThan(0.02)
    expect(errorToTruth(t, f)).toBeLessThan(0.005)
    expectCloses(t, f, 0.005)
  })

  it('cuts ribs into a tile that closes', () => {
    const f = ribs(0.8, 20)
    const field = makeField(128, 128, 0.1, f)
    const t = makeTile(field, findPeriod(field))
    // Linear interpolation between cells takes up to A·(2π·cell/p)²/8 off
    // a sine's crest, and every repeat is read the same way, so stacking
    // keeps it: the bound is that, not the scatter.
    const bound = 0.1 * (2 * Math.PI * 0.1 / 0.8) ** 2 / 8
    expect(errorToTruth(t, f)).toBeLessThan(bound)
    expectCloses(t, f, bound)
  })

  it('stacks the repeats so noise and a dent drop out', () => {
    const f = sineGrid(1, 10)
    const g = normal(rng(5))
    const field = makeField(128, 128, 0.1, (x, y) => f(x, y) + 0.06 * g())
    // A dent half a millimetre deep right where a single repeat is taken.
    for (let r = 58; r < 70; r++) for (let c = 58; c < 70; c++) field.heights[r * 128 + c] -= 0.5
    const period = findPeriod(field)
    const one = makeTile(field, period, { stack: false })
    const all = makeTile(field, period)
    const e1 = errorToTruth(one, f)
    const eAll = errorToTruth(all, f)
    expect(eAll).toBeLessThan(e1 / 5)
    expect(eAll).toBeLessThan(0.02)
    let least = Infinity
    for (const n of all.counts) least = Math.min(least, n)
    expect(least).toBeGreaterThan(100)
    expect(Math.max(...one.counts)).toBe(1)
  })
})
