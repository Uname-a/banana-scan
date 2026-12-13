// SPDX-License-Identifier: AGPL-3.0-only
// The height field's helpers on grids made by formula: a plane read back
// exactly between cells, an empty cell read round and not through, the
// statistics of a known grid, a copy at a coarser cell that averages a fine
// pattern away rather than aliasing it, and a turned crop.

import { describe, expect, it } from 'vitest'
import { centredField, cropField, emptyShare, fieldQuantiles, fieldStats, holeCells, makeField, resampleField, sampleField } from '../core/heightField'
import type { HeightField } from '../core/types'

/** A field of `cols` × `rows` cells of `cell` mm whose height at each cell
 *  centre is f(u, v). */
function fieldOf(cols: number, rows: number, cell: number, f: (u: number, v: number) => number): HeightField {
  const out = makeField(cols, rows, cell)
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out.heights[r * cols + c] = f((c + 0.5) * cell, (r + 0.5) * cell)
  return out
}

const plane = (u: number, v: number) => 2 + 0.5 * u - 0.25 * v

describe('making and counting', () => {
  it('makes an empty field and counts what it holds', () => {
    const f = makeField(4, 3, 0.5)
    expect(f.heights.length).toBe(12)
    expect(emptyShare(f)).toBe(1)
    expect(fieldStats(f).count).toBe(0)
    f.heights.set([1, 2, 3, 4], 0)
    const s = fieldStats(f)
    expect(s.count).toBe(4)
    expect(s.min).toBe(1)
    expect(s.max).toBe(4)
    expect(s.mean).toBeCloseTo(2.5, 12)
    expect(s.rms).toBeCloseTo(Math.sqrt(1.25), 12)
    expect(emptyShare(f)).toBeCloseTo(8 / 12, 12)
    expect(fieldQuantiles(f, [0, 1])).toEqual([1, 4])
  })

  it('takes the mean off, keeping the empty cells empty', () => {
    const f = makeField(2, 1, 1)
    f.heights[0] = 3
    const c = centredField(f)
    expect(c.heights[0]).toBe(0)
    expect(Number.isNaN(c.heights[1])).toBe(true)
  })
})

describe('reading between cells', () => {
  const f = fieldOf(10, 8, 0.25, plane)

  it('reads a plane back exactly, and nothing outside the field', () => {
    for (const [u, v] of [[0.3, 0.4], [1.11, 1.73], [2.3, 0.2], [0.125, 0.125]]) expect(sampleField(f, u, v)).toBeCloseTo(plane(u, v), 6)
    expect(Number.isNaN(sampleField(f, -0.01, 1))).toBe(true)
    expect(Number.isNaN(sampleField(f, 1, 2.01))).toBe(true)
  })

  it('reads round an empty cell, and not at all where most of the weight is empty', () => {
    const g = fieldOf(10, 8, 0.25, () => 1)
    g.heights[3 * 10 + 4] = Number.NaN
    // Between the empty cell and three with heights: theirs, not dragged
    // towards zero.
    expect(sampleField(g, 4.75 * 0.25, 4 * 0.25)).toBeCloseTo(1, 12)
    // On the empty cell's centre: nothing.
    expect(Number.isNaN(sampleField(g, 4.5 * 0.25, 3.5 * 0.25))).toBe(true)
  })
})

describe('resampling', () => {
  it('keeps a plane finer, and coarser by whole cells', () => {
    const f = fieldOf(40, 24, 0.1, plane)
    const fine = resampleField(f, 0.05)
    expect(fine.cols).toBe(80)
    expect(fine.rows).toBe(48)
    for (const [c, r] of [[5, 5], [40, 20], [70, 40]]) expect(fine.heights[r * 80 + c]).toBeCloseTo(plane((c + 0.5) * 0.05, (r + 0.5) * 0.05), 5)
    const coarse = resampleField(f, 0.4)
    expect(coarse.cols).toBe(10)
    expect(coarse.rows).toBe(6)
    for (let r = 0; r < 6; r++) for (let c = 0; c < 10; c++) expect(coarse.heights[r * 10 + c]).toBeCloseTo(plane((c + 0.5) * 0.4, (r + 0.5) * 0.4), 5)
  })

  it('averages a pattern finer than the new cell away instead of aliasing it', () => {
    // Two cells a wave: every cell +1 or -1 by its column.
    const f = fieldOf(64, 16, 0.1, (u) => Math.sin((2 * Math.PI * u) / 0.2))
    const coarse = resampleField(f, 0.4)
    for (const h of coarse.heights) expect(Math.abs(h)).toBeLessThan(1e-6)
  })

  it('leaves a coarse cell empty when most of what it covers is', () => {
    const f = fieldOf(8, 8, 0.1, () => 1)
    for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) f.heights[r * 8 + c] = Number.NaN
    const coarse = resampleField(f, 0.4)
    expect(Number.isNaN(coarse.heights[0])).toBe(true)
    expect(coarse.heights[1]).toBe(1)
  })
})

describe('cropping', () => {
  const f = fieldOf(40, 40, 0.1, plane)

  it('cuts a rectangle out square to the field', () => {
    const crop = cropField(f, { centre: [2, 2], width: 1, height: 0.6, angleDeg: 0 })
    expect(crop.cols).toBe(10)
    expect(crop.rows).toBe(6)
    // Its cell (0, 0) stands at the rectangle's low corner plus half a cell.
    expect(crop.heights[0]).toBeCloseTo(plane(1.55, 1.75), 5)
  })

  it('cuts a turned rectangle out with its own u and v', () => {
    const g = fieldOf(40, 40, 0.1, (_u, v) => v)
    const crop = cropField(g, { centre: [2, 2], width: 1, height: 1, angleDeg: 90 })
    // Turned a quarter, the crop's u runs up the field's v: one mm a mm.
    const row = 5
    for (let c = 1; c < crop.cols; c++) expect(crop.heights[row * crop.cols + c] - crop.heights[row * crop.cols + c - 1]).toBeCloseTo(0.1, 5)
    expect(crop.heights[row * crop.cols + 5] - crop.heights[(row + 1) * crop.cols + 5]).toBeCloseTo(0, 5)
  })

  it('leaves what falls outside the field empty', () => {
    const crop = cropField(f, { centre: [0, 2], width: 1, height: 1, angleDeg: 30 })
    expect(emptyShare(crop)).toBeGreaterThan(0.3)
    expect(emptyShare(crop)).toBeLessThan(0.7)
  })
})

describe('holes', () => {
  it('tells a hole inside the outline from the outside round it', () => {
    const f = fieldOf(10, 10, 1, () => 0)
    // An empty band down the left side, open to the border, and an island
    // of two empty cells inside.
    for (let r = 0; r < 10; r++) f.heights[r * 10] = Number.NaN
    f.heights[5 * 10 + 5] = Number.NaN
    f.heights[5 * 10 + 6] = Number.NaN
    const hole = holeCells(f)
    expect(hole.reduce((s, x) => s + x, 0)).toBe(2)
    expect(hole[5 * 10 + 5]).toBe(1)
    expect(hole[3 * 10]).toBe(0)
  })
})
