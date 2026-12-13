// SPDX-License-Identifier: AGPL-3.0-only
// The cleanup steps (T16), each against a small grid worked out by hand or
// a field whose right answer is known: levelling takes a tilt and a bow
// out exactly and the Gaussian high-pass passes half of a wave as long as
// its cut-off; the three smoothings; percentile clipping; holes filled
// with no step at their rim; depth, resize and turn; and the recipe run in
// order without touching the raw grid.

import { describe, expect, it } from 'vitest'
import { GAUSS_SIGMA_PER_CUTOFF, denoise, depth, holes, level, percentile, resize, runRecipe, spikes, turn } from '../core/clean'
import type { HeightField } from '../core/types'
import { makeField, smoothNoise, sineGrid } from './tileFields'

function grid(cols: number, rows: number, values: number[], cell = 1): HeightField {
  return { cols, rows, cell, heights: Float32Array.from(values) }
}

function maxAbs(f: HeightField): number {
  let m = 0
  for (const v of f.heights) if (!Number.isNaN(v)) m = Math.max(m, Math.abs(v))
  return m
}

describe('level', () => {
  it('takes a tilt out exactly, leaving empty cells empty', () => {
    const f = makeField(20, 12, 0.1, (x, y) => 0.3 + 0.02 * x - 0.05 * y)
    f.heights[37] = Number.NaN
    const out = level(f)
    expect(maxAbs(out)).toBeLessThan(1e-6)
    expect(Number.isNaN(out.heights[37])).toBe(true)
  })

  it('takes a bow out exactly at order 2, and not at order 1', () => {
    const bow = (x: number, y: number): number => 0.1 - 0.03 * x + 0.02 * y + 0.04 * x * x - 0.01 * x * y + 0.025 * y * y
    const f = makeField(24, 16, 0.25, bow)
    expect(maxAbs(level(f, { order: 2 }))).toBeLessThan(1e-5)
    expect(maxAbs(level(f, { order: 1 }))).toBeGreaterThan(0.1)
  })

  it('leaves a texture on a tilt and a bow as it leaves the texture alone', () => {
    // Levelling is linear and takes the surface out whole, so the texture
    // comes back the same with or without it.
    const tex = sineGrid(1, 0, 0.05)
    const f = makeField(100, 100, 0.1, (x, y) => tex(x, y) + 0.2 * x - 0.1 * y + 0.03 * x * x)
    const out = level(f, { order: 2 })
    const alone = level(makeField(100, 100, 0.1, tex), { order: 2 })
    for (let i = 0; i < out.heights.length; i++) expect(Math.abs(out.heights[i] - alone.heights[i])).toBeLessThan(2e-6)
  })

  it('passes half of a wave as long as the Gaussian cut-off, all of a short one', () => {
    // The share of the wave left, read away from the ends against the wave
    // as sampled.
    const run = (lambda: number): number => {
      const f = makeField(256, 4, 0.1, (x) => Math.sin((2 * Math.PI * x) / lambda))
      const out = level(f, { cutoff: 4 })
      let m = 0
      let w = 0
      for (let c = 80; c < 176; c++) {
        m = Math.max(m, Math.abs(out.heights[c]))
        w = Math.max(w, Math.abs(f.heights[c]))
      }
      return m / w
    }
    expect(run(4)).toBeCloseTo(0.5, 2)
    expect(run(0.8)).toBeCloseTo(1, 2)
  })

  it('takes the same high-pass by the transform when the cut-off is wide', () => {
    // Reach over 24 cells goes through the transform; a wave 4× the cut-off
    // keeps 1 − exp(−π α² / 16) of itself.
    const g = makeField(512, 8, 0.05, (x) => Math.sin((2 * Math.PI * x) / 16))
    const wide = level(g, { cutoff: 4 })
    let m = 0
    for (let c = 200; c < 312; c++) m = Math.max(m, Math.abs(wide.heights[c]))
    const alpha = Math.sqrt(Math.log(2) / Math.PI)
    expect(m).toBeCloseTo(1 - Math.exp(-Math.PI * alpha * alpha * (4 / 16) ** 2), 2)
  })
})

describe('denoise', () => {
  it('Gaussian: a single raised cell spreads by the normalised kernel', () => {
    const n = 15
    const values = new Array(n * n).fill(0)
    values[7 * n + 7] = 1
    const f = grid(n, n, values)
    const out = denoise(f, { kind: 'gaussian', width: 1 / GAUSS_SIGMA_PER_CUTOFF })
    const k = [-3, -2, -1, 0, 1, 2, 3].map((i) => Math.exp(-(i * i) / 2))
    const sum = k.reduce((a, b) => a + b)
    expect(out.heights[7 * n + 7]).toBeCloseTo((k[3] * k[3]) / (sum * sum), 6)
    expect(out.heights[8 * n + 9]).toBeCloseTo((k[4] * k[5]) / (sum * sum), 6)
  })

  it('median: the middle of the window, the corner of a 3 × 3', () => {
    const f = grid(3, 3, [1, 2, 3, 4, 100, 6, 7, 8, 9])
    const out = denoise(f, { kind: 'median', width: 2 })
    expect(out.heights[4]).toBe(6)
    expect(out.heights[0]).toBe(3)
    expect(out.heights[8]).toBe(8.5)
  })

  it('bilateral: keeps a step taller than its range, and is the Gaussian when the range is wide', () => {
    const step = makeField(12, 6, 1, (x) => (x > 6 ? 1 : 0))
    const kept = denoise(step, { kind: 'bilateral', width: 6, range: 0.05 })
    for (let i = 0; i < step.heights.length; i++) expect(kept.heights[i]).toBeCloseTo(step.heights[i], 9)
    const noise = smoothNoise(24, 24, 1, 6)
    const a = denoise(noise, { kind: 'bilateral', width: 0.6, range: 1e6 })
    const b = denoise(noise, { kind: 'gaussian', width: 0.6 })
    for (let i = 0; i < a.heights.length; i++) expect(a.heights[i]).toBeCloseTo(b.heights[i], 5)
  })
})

describe('spikes', () => {
  it('clips to the percentiles by linear interpolation of the order statistics', () => {
    expect(percentile([0, 10], 25)).toBe(2.5)
    const f = grid(11, 1, [100, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
    const out = spikes(f, { low: 10, high: 90 })
    expect(Array.from(out.heights)).toEqual([9, 1, 1, 2, 3, 4, 5, 6, 7, 8, 9])
  })
})

describe('holes', () => {
  it('fills a hole in a tilted plane with the plane', () => {
    const plane = (x: number, y: number): number => 0.5 + 0.3 * x - 0.2 * y
    const f = makeField(15, 15, 1, plane)
    for (let r = 4; r < 10; r++) for (let c = 5; c < 11; c++) f.heights[r * 15 + c] = Number.NaN
    const out = holes(f)
    const truth = makeField(15, 15, 1, plane)
    for (let i = 0; i < out.heights.length; i++) expect(out.heights[i]).toBeCloseTo(truth.heights[i], 4)
  })

  it('fills a hole in a saddle, which the membrane holds too, exactly', () => {
    const saddle = (x: number, y: number): number => 0.02 * ((x - 7) ** 2 - (y - 6) ** 2)
    const f = makeField(15, 15, 1, saddle)
    for (let r = 3; r < 11; r++) for (let c = 4; c < 12; c++) f.heights[r * 15 + c] = Number.NaN
    const out = holes(f)
    const truth = makeField(15, 15, 1, saddle)
    for (let i = 0; i < out.heights.length; i++) expect(out.heights[i]).toBeCloseTo(truth.heights[i], 4)
  })

  it('meets the rim of a hole in a texture with no step', () => {
    // A step at the rim stays as tall however fine the grid; a fill that
    // meets the rim changes there only as fast as the surface does, so the
    // largest change across the rim halves with the cell.
    const rimChange = (cell: number): number => {
      const n = Math.round(6 / cell)
      const f = makeField(n, n, cell, sineGrid(2, 0, 0.1))
      const hole = (r: number, c: number): boolean => ((r + 0.5) * cell - 3) ** 2 + ((c + 0.5) * cell - 2.5) ** 2 < 0.8 ** 2
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (hole(r, c)) f.heights[r * n + c] = Number.NaN
      const out = holes(f)
      for (const v of out.heights) expect(Number.isNaN(v)).toBe(false)
      let rim = 0
      for (let r = 1; r < n - 1; r++) {
        for (let c = 1; c < n - 1; c++) {
          if (!hole(r, c)) continue
          for (const [dr, dc] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
            if (hole(r + dr, c + dc)) continue
            rim = Math.max(rim, Math.abs(out.heights[r * n + c] - out.heights[(r + dr) * n + c + dc]))
          }
        }
      }
      return rim
    }
    const coarse = rimChange(0.1)
    const fine = rimChange(0.05)
    expect(fine).toBeLessThan(0.6 * coarse)
  })

  it('fills a field with nothing read with zeros', () => {
    const out = holes(grid(2, 2, [Number.NaN, Number.NaN, Number.NaN, Number.NaN]))
    expect(Array.from(out.heights)).toEqual([0, 0, 0, 0])
  })
})

describe('depth', () => {
  const f = grid(4, 1, [0, 1, 2, 3])
  it('scales, sets the peak to valley, inverts', () => {
    expect(Array.from(depth(f, { scale: 2 }).heights)).toEqual([0, 2, 4, 6])
    expect(Array.from(depth(f, { peakToValley: 1.5 }).heights)).toEqual([0, 0.5, 1, 1.5])
    expect(Array.from(depth(f, { invert: true }).heights)).toEqual([-0, -1, -2, -3])
  })
  it('sets the zero at the mean, the floor or the peak, then clamps', () => {
    expect(Array.from(depth(f, { zero: 'mean' }).heights)).toEqual([-1.5, -0.5, 0.5, 1.5])
    expect(Array.from(depth(f, { zero: 'floor', scale: 2 }).heights)).toEqual([0, 2, 4, 6])
    expect(Array.from(depth(f, { zero: 'peak' }).heights)).toEqual([-3, -2, -1, 0])
    expect(Array.from(depth(f, { zero: 'mean', clamp: [-1, 1] }).heights)).toEqual([-1, -0.5, 0.5, 1])
  })
})

describe('resize', () => {
  it('stretches a 2 × 2 grid to 4 × 4 bilinearly between cell centres', () => {
    const out = resize(grid(2, 2, [0, 1, 2, 3]), { width: 4, height: 4 })
    expect(out.cols).toBe(4)
    expect(out.rows).toBe(4)
    expect(out.cell).toBe(1)
    const u = [0, 0.25, 0.75, 1]
    const v = [0, 0.5, 1.5, 2]
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) expect(out.heights[r * 4 + c]).toBeCloseTo(u[c] + v[r], 6)
  })
})

describe('turn', () => {
  const f = grid(3, 2, [1, 2, 3, 4, 5, 6])
  it('turns by quarter turns anticlockwise', () => {
    const q1 = turn(f, { quarter: 1 })
    expect([q1.cols, q1.rows]).toEqual([2, 3])
    expect(Array.from(q1.heights)).toEqual([4, 1, 5, 2, 6, 3])
    expect(Array.from(turn(f, { quarter: 2 }).heights)).toEqual([6, 5, 4, 3, 2, 1])
    expect(Array.from(turn(f, { quarter: 3 }).heights)).toEqual([3, 6, 2, 5, 1, 4])
    expect(Array.from(turn(turn(f, { quarter: 1 }), { quarter: 3 }).heights)).toEqual([1, 2, 3, 4, 5, 6])
  })
  it('mirrors', () => {
    expect(Array.from(turn(f, { quarter: 0, mirrorU: true }).heights)).toEqual([3, 2, 1, 6, 5, 4])
    expect(Array.from(turn(f, { quarter: 0, mirrorV: true }).heights)).toEqual([4, 5, 6, 1, 2, 3])
  })
})

describe('runRecipe', () => {
  it('runs the steps in order from the raw grid and leaves the raw grid as it was', () => {
    const raw = makeField(64, 64, 0.1, (x, y) => sineGrid(1.6, 0, 0.05)(x, y) + 0.1 * x)
    raw.heights[100] = Number.NaN
    raw.heights[2000] = 5
    const before = raw.heights.slice()
    const done = runRecipe(raw, [
      { step: 'level', order: 1 },
      { step: 'spikes', low: 0.5, high: 99.5 },
      { step: 'holes' },
      { step: 'denoise', kind: 'gaussian', width: 0.2 },
      { step: 'seams', width: 0.8 },
      { step: 'depth', peakToValley: 0.3, zero: 'floor' },
      { step: 'turn', quarter: 1 },
    ])
    expect(raw.heights).toEqual(before)
    expect(done.field.cols).toBe(56)
    expect(done.field.rows).toBe(56)
    expect(done.seam?.u.kind).toBeDefined()
    let lo = Infinity
    let hi = -Infinity
    for (const v of done.field.heights) {
      expect(Number.isNaN(v)).toBe(false)
      lo = Math.min(lo, v)
      hi = Math.max(hi, v)
    }
    expect(lo).toBeCloseTo(0, 6)
    expect(hi).toBeCloseTo(0.3, 5)
  })
})
