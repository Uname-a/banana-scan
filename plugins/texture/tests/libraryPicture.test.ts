// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { entryOf, textureDepth, THUMB } from '../app/library'
import type { HeightField, Texture } from '../core/types'
import { fieldRange, fieldRgba } from '../ui/fieldPicture'

/** A 40 × 20 tile of 0.1 mm cells, rising 0.2 mm from left to right. */
function ramp(): HeightField {
  const cols = 40
  const rows = 20
  const heights = new Float32Array(cols * rows)
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) heights[r * cols + c] = (0.2 * c) / (cols - 1)
  return { cols, rows, cell: 0.1, heights }
}

describe('a height field as a picture', () => {
  it('colours by height across the range', () => {
    const f = ramp()
    const [lo, hi] = fieldRange(f)
    expect(lo).toBeCloseTo(0, 6)
    expect(hi).toBeCloseTo(0.2, 3)
    const px = fieldRgba(f, 40, 20, 'ramp')
    // The low end and the high end take the ramp's two ends: different colours.
    const left = [px[0], px[1], px[2]].join()
    const right = [px[39 * 4], px[39 * 4 + 1], px[39 * 4 + 2]].join()
    expect(left).not.toBe(right)
    expect(px[3]).toBe(255)
  })

  it('shades a constant slope evenly, and an empty cell grey', () => {
    const f = ramp()
    f.heights[10 * 40 + 20] = NaN
    const px = fieldRgba(f, 40, 20, 'shade')
    // Row 5 from the top is field row 14, far from the empty cell.
    const a = px[(5 * 40 + 5) * 4]
    const b = px[(5 * 40 + 30) * 4]
    expect(Math.abs(a - b)).toBeLessThanOrEqual(1)
    // The empty cell (field row 10) is pixel row 9.
    const o = (9 * 40 + 20) * 4
    expect([px[o], px[o + 1], px[o + 2]]).toEqual([126, 131, 138])
  })

  it('repeats a tile when asked, and leaves outside it empty when not', () => {
    const f = ramp()
    const once = fieldRgba(f, 120, 60, 'ramp', { span: [12, 6] })
    const thrice = fieldRgba(f, 120, 60, 'ramp', { span: [12, 6], repeat: 3 })
    // The right two thirds are outside the tile drawn once, inside it drawn thrice.
    const o = (30 * 120 + 100) * 4
    expect([once[o], once[o + 1], once[o + 2]]).toEqual([126, 131, 138])
    expect([thrice[o], thrice[o + 1], thrice[o + 2]]).not.toEqual([126, 131, 138])
  })
})

describe('the library’s entry for a texture', () => {
  it('has the tile’s size, its depth and a thumbnail', () => {
    const t: Texture = { name: 'Ramp', field: ramp(), tiles: { u: false, v: false } }
    expect(textureDepth(t)).toBeCloseTo(0.2, 6)
    const e = entryOf('x', t, 5)
    expect(e).toMatchObject({ id: 'x', name: 'Ramp', savedAt: 5 })
    expect(e.width).toBeCloseTo(4, 9)
    expect(e.height).toBeCloseTo(2, 9)
    expect(e.thumb.length).toBe(THUMB * THUMB * 4)
  })
})
