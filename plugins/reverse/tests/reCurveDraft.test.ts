// SPDX-License-Identifier: AGPL-3.0-only
// The Curve box's clicks (state/reCurveDraft.ts), and the places a pattern
// along a path takes (core/patternPath.ts), by themselves.
import { describe, expect, it } from 'vitest'
import type { Vec3 } from '../../../src/core/types'
import type { CurveSource } from '../core/features'
import type { LoopPiece } from '../core/kernelTypes'
import { motionsAlong } from '../core/patternPath'
import { clickedOn, emptySource, nextClick, spotMoved, spotRemoved, spotsOf } from '../state/reCurveDraft'

const UP: Vec3 = [0, 0, 1]
const click = (s: CurveSource, ...at: Vec3[]) => at.reduce<CurveSource>((x, p) => clickedOn(x, p, UP)!, s)

describe('the Curve box by clicks', () => {
  it('takes a point a click, moved and taken out again', () => {
    let s = emptySource('points')
    expect(nextClick(s)).toMatch(/a point a click/)
    s = click(s, [0, 0, 0], [5, 0, 0], [9, 0, 0])
    expect(nextClick(s)).toBeNull()
    s = spotRemoved(spotMoved(s, 1, [5, 1, 0]), 0)
    expect(spotsOf(s)).toEqual([{ index: 0, at: [5, 1, 0] }, { index: 1, at: [9, 0, 0] }])
  })
  it('takes the two faces that meet one after the other, then puts the last elsewhere', () => {
    const s = click(emptySource('meet'), [1, 0, 0])
    expect(nextClick(s)).toBe('Click the other face.')
    const both = click(s, [0, 1, 0])
    expect(nextClick(both)).toBeNull()
    expect(spotsOf(click(both, [2, 0, 0]))).toEqual([
      { index: 0, at: [1, 0, 0] },
      { index: 1, at: [2, 0, 0] },
    ])
    // Beside a plane chosen for the second, a click is the first's.
    const plane = { ...both, sides: [{ at: [1, 0, 0] }, { plane: { kind: 'plane', id: 7 } }] } as CurveSource
    expect(click(plane, [2, 0, 0])).toMatchObject({ sides: [{ at: [2, 0, 0] }, { plane: { id: 7 } }] })
  })
  it('takes a tube by where it is, then the way it goes along the wall', () => {
    const s = click(emptySource('tube'), [0, 0, 4], [10, 0, 6])
    expect(s).toMatchObject({ dir: [1, 0, 0] })
    expect((s as { start: Vec3 }).start[2]).toBeLessThan(4)
  })
})

describe('a pattern along a path', () => {
  const l: LoopPiece[] = [{ kind: 'line', a: [0, 0, 0], b: [30, 0, 0] }]
  const quarter: LoopPiece[] = [{ kind: 'arc', a: [10, 0, 0], m: [10 * Math.SQRT1_2, 10 * Math.SQRT1_2, 0], b: [0, 10, 0] }]
  it('spreads to the end or goes by the step, from the end nearer the original', () => {
    const even = motionsAlong({ what: 'L', pieces: l, turn: false }, 4, 0, [0, 1, 0])
    if (typeof even === 'string') throw new Error(even)
    expect(even.motions.map((m) => Math.round(m.t[0] * 1e6) / 1e6)).toEqual([0, 10, 20, 30])
    const back = motionsAlong({ what: 'L', pieces: l, turn: false }, 3, 5, [29, 1, 0])
    if (typeof back === 'string') throw new Error(back)
    expect(back.motions.map((m) => Math.round(m.t[0] * 1e6) / 1e6 || 0)).toEqual([0, -5, -10])
    expect(motionsAlong({ what: 'L', pieces: l, turn: false }, 5, 10, [0, 0, 0])).toMatch(/at most 4 copies/)
  })
  it('turns with the path, or not', () => {
    const turned = motionsAlong({ what: 'Q', pieces: quarter, turn: true }, 2, 0, [10, 0, 0])
    const kept = motionsAlong({ what: 'Q', pieces: quarter, turn: false }, 2, 0, [10, 0, 0])
    if (typeof turned === 'string' || typeof kept === 'string') throw new Error('refused')
    // A quarter turn about the arc's own axis: its middle stays.
    expect(turned.motions[1].t.every((x) => Math.abs(x) < 1e-6)).toBe(true)
    kept.motions[1].t.forEach((x, i) => expect(x).toBeCloseTo([-10, 10, 0][i], 6))
  })
})
