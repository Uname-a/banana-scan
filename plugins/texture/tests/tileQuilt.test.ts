// SPDX-License-Identifier: AGPL-3.0-only
// Closing a tile with no repeat (T15): a smooth random texture, whose
// edges have nothing to do with each other, closed by the cut of least
// difference both ways — the step left at the seam small against the
// texture's spread and against the step of the field wrapped as it was —
// and the cross-fade, and the seam measure itself on a tile that closes.

import { describe, expect, it } from 'vitest'
import { quiltTile, wrapStep } from '../core/quilt'
import { makeField, smoothNoise } from './tileFields'

describe('wrapStep', () => {
  it('reads no more step on a sine that closes than inside it, and the jump on one that does not', () => {
    const closed = makeField(40, 8, 0.1, (x) => Math.sin((2 * Math.PI * x) / 2))
    const w = wrapStep(closed)
    expect(w.u.rms).toBeLessThanOrEqual(w.u.inside + 1e-5)
    const open = makeField(40, 8, 0.1, (x) => x)
    expect(wrapStep(open).u.rms).toBeCloseTo(4, 5)
  })
})

describe('quiltTile', () => {
  it('closes a random texture both ways with a small step at the seam', () => {
    const field = smoothNoise(128, 128, 3, 9)
    const naive = wrapStep(field)
    expect(naive.u.rms).toBeGreaterThan(0.5)
    // An overlap a few features wide, so the cut has room to wind.
    const q = quiltTile(field, { width: 3.2 })
    expect(q.field.cols).toBe(96)
    expect(q.field.rows).toBe(96)
    expect(q.u.kind).toBe('quilt')
    expect(q.v.kind).toBe('quilt')
    // Spread of the field is 1.
    expect(q.u.rms).toBeLessThan(0.15)
    expect(q.v.rms).toBeLessThan(0.15)
    expect(q.u.rms).toBeLessThan(naive.u.rms / 5)
    // Where the copies meet, the tile runs on as it did in the field.
    const w = wrapStep(q.field)
    expect(w.u.rms).toBeLessThanOrEqual(w.u.inside + 1e-5)
    expect(w.v.rms).toBeLessThanOrEqual(w.v.inside + 1e-5)
    for (const v of q.field.heights) expect(Number.isNaN(v)).toBe(false)
  })

  it('cross-fades when asked, also with a small step', () => {
    const field = smoothNoise(96, 96, 3, 4)
    const q = quiltTile(field, { width: 1.6, kind: 'fade' })
    expect(q.u.kind).toBe('fade')
    expect(q.v.kind).toBe('fade')
    expect(q.u.rms).toBeLessThan(0.15)
    expect(q.v.rms).toBeLessThan(0.15)
  })

  it('falls back to the fade when no cut matches well enough', () => {
    const q = quiltTile(smoothNoise(64, 64, 3, 3), { width: 1.6, fadeAbove: 0 })
    expect(q.u.kind).toBe('fade')
    expect(q.v.kind).toBe('fade')
  })

  it('leaves a field too narrow for the overlap as it was', () => {
    const field = makeField(4, 4, 0.1, (x, y) => x + y)
    const q = quiltTile(field, { width: 1 })
    expect(q.u.kind).toBe('none')
    expect(q.field.cols).toBe(4)
  })

  it('does not change the field it is given', () => {
    const field = smoothNoise(64, 64, 3, 2)
    const before = field.heights.slice()
    quiltTile(field, { width: 0.8 })
    expect(field.heights).toEqual(before)
  })
})
