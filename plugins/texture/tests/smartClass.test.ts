// SPDX-License-Identifier: AGPL-3.0-only
// T40: the sizes in one table; a rod's sections; a helix's pitch, hand and
// depth, and none on a plain rod; raised lettering read as detail, none on
// a plain plate.

import { describe, expect, it } from 'vitest'
import { findFaces } from '../core/faces'
import { SMART_LIMITS, faceCandidates, readThread, sectionsAlong } from '../core/partClass'
import { smartMesh } from '../core/smartMesh'
import { letteredPlate, revolve, threadedRod } from './smartShapes'

describe('what each part is (T40)', () => {
  it('keeps every size in one table, each range the right way round', () => {
    for (const [key, value] of Object.entries(SMART_LIMITS)) {
      if (Array.isArray(value)) expect(value[0], key).not.toBe(value[1])
      else expect(Number.isFinite(value), key).toBe(true)
    }
    expect(SMART_LIMITS.handleGirth).toEqual([15, 45])
  })

  it('sections a rod into its girth, steady and round', () => {
    const g = smartMesh(revolve([[0, 0], [10, 0], [10, 120], [0, 120]], 64), 2).graph
    const all = Uint32Array.from({ length: g.vertexCount }, (_, i) => i)
    const s = sectionsAlong(g, all, [0, 0, 1], [0, 0, 60])
    expect(s.length).toBeCloseTo(120, 3)
    expect(s.girth).toBeGreaterThan(19.8)
    expect(s.girth).toBeLessThanOrEqual(20.01)
    expect(s.girthSpread).toBeLessThan(0.01)
    expect(s.roundness).toBeLessThan(0.01)
    expect(s.flatness).toBeGreaterThan(0.95)
    expect(s.coverage).toBe(1)
    expect(Math.hypot(s.origin[0], s.origin[1])).toBeLessThan(0.05)
    expect(s.origin[2]).toBeCloseTo(60, 3)
  })

  it('reads a helix’s pitch, hand and depth, and no thread on a plain rod', () => {
    const g = threadedRod(8, 1, 2.5, 40)
    const all = Uint32Array.from({ length: g.vertexCount }, (_, i) => i)
    const t = readThread(g, all, [0, 0, 1])!
    expect(t.pitch).toBeGreaterThan(2.45)
    expect(t.pitch).toBeLessThan(2.55)
    expect(t.hand).toBe(1)
    expect(t.depth).toBeGreaterThan(0.6)
    expect(t.depth).toBeLessThan(1.05)
    expect(t.score).toBeGreaterThan(0.9)
    // Turned the other way up, a right-handed thread is still right-handed.
    expect(readThread(g, all, [0, 0, -1])!.hand).toBe(1)
    const plain = threadedRod(8, 0, 2.5, 40)
    const p = readThread(plain, all, [0, 0, 1])
    expect(p === null || p.score === 0).toBe(true)
  })

  it('finds raised lettering on a face as detail, and none on a plain one', () => {
    const facesOf = (g: ReturnType<typeof letteredPlate>) => faceCandidates(g, findFaces(g), [0, 0, 1])
    const lettered = facesOf(letteredPlate(true))
    const detail = lettered.filter((p) => p.kind === 'detail')
    expect(detail).toHaveLength(1)
    expect(detail[0].area).toBeGreaterThan(100)
    expect(detail[0].area).toBeLessThan(400)
    expect(detail[0].note).toMatch(/depth=0\.[3-7]/)
    expect(facesOf(letteredPlate(false)).some((p) => p.kind === 'detail')).toBe(false)
  })
})
