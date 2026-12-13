// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { finishTexture } from '../core/finish'
import type { HeightField } from '../core/types'

/** A field of bumps on a square lattice of `pitch` mm, `n` cells a side. */
function bumps(n: number, cell: number, pitch: number, noise = 0): HeightField {
  const heights = new Float32Array(n * n)
  let seed = 7
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const x = (c + 0.5) * cell
      const y = (r + 0.5) * cell
      heights[r * n + c] = 0.2 * Math.cos((2 * Math.PI * x) / pitch) * Math.cos((2 * Math.PI * y) / pitch) + noise * rand()
    }
  }
  return { cols: n, rows: n, cell, heights }
}

describe('finishing a texture', () => {
  it('stacks a regular texture into the smallest tile its lattice closes', () => {
    const f = finishTexture(bumps(160, 0.1, 2, 0.02), { recipe: [], mode: 'repeat' })
    expect(f.fellBack).toBeFalsy()
    expect(f.tiles).toEqual({ u: true, v: true })
    const w = f.field.cols * f.field.cell
    // cos·cos repeats on a lattice turned 45°, p/√2 a side: one repeat.
    expect(Math.abs(Math.abs(f.angleDeg ?? 0) % 90 - 45)).toBeLessThan(1)
    expect(w).toBeCloseTo(2 / Math.SQRT2, 1)
    expect(f.field.heights.every((h) => Number.isFinite(h))).toBe(true)
  })

  it('quilts a crop into a tile with no empty cells, even one reaching past the relief', () => {
    const f = finishTexture(bumps(120, 0.1, 2.7), { recipe: [], mode: 'quilt', crop: { centre: [7, 6], width: 9, height: 9, angleDeg: 20 } })
    expect(f.seam).toBeDefined()
    expect(f.field.heights.every((h) => Number.isFinite(h))).toBe(true)
  })

  it('leaves a crop as it is, not tiling, when asked', () => {
    const f = finishTexture(bumps(60, 0.1, 2), { recipe: [{ step: 'depth', peakToValley: 1 }], mode: 'none' })
    expect(f.tiles).toEqual({ u: false, v: false })
    expect(f.stats.sz).toBeCloseTo(1, 1)
  })
})
