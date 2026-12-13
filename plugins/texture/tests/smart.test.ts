// SPDX-License-Identifier: AGPL-3.0-only
// The smart tool end to end, on parts made by formula: a screwdriver's
// handle is found and named, its shaft is not; a hammer's handle is found
// and its head is not taken for one; a knob on a plate is a knob and the
// plate's underside the bed; an L bracket offers no handle and its two holes
// are bores; a rod with a helical ridge is a thread; and the handle's
// wrapped mapping closes on a whole number of tiles.

import { describe, expect, it } from 'vitest'
import type { MeshGraph } from '../../../src/core/types'
import { KEEP_CLEAR, type SmartPart } from '../core/types'
import { findParts, findPartsReading, partAt } from '../core/smart'
import { wholeRepeats, wrappedAt } from '../core/smartMap'
import { hammer, knobOnPlate, lBracket, screwdriver, threadedRod } from './smartShapes'

/** The vertices of a part, as points. */
function centroid(g: MeshGraph, vs: Uint32Array): number[] {
  const c = [0, 0, 0]
  for (const v of vs) for (let k = 0; k < 3; k++) c[k] += g.positions[v * 3 + k] / vs.length
  return c
}

function zRange(g: MeshGraph, vs: Uint32Array): [number, number] {
  let lo = Infinity, hi = -Infinity
  for (const v of vs) {
    lo = Math.min(lo, g.positions[v * 3 + 2])
    hi = Math.max(hi, g.positions[v * 3 + 2])
  }
  return [lo, hi]
}

const kinds = (parts: SmartPart[]) => parts.map((p) => p.kind)

describe('the smart tool finds the parts of a model', () => {
  it('names a screwdriver’s handle and not its shaft, and wraps it closed', () => {
    const g = screwdriver()
    const parts = findParts(g, { tileWidth: 10 })
    const handles = parts.filter((p) => p.kind === 'handle')
    expect(handles).toHaveLength(1)
    const h = handles[0]
    // Best candidate first.
    expect(parts[0]).toBe(h)
    expect(h.score).toBeGreaterThan(0.8)
    expect(h.girth!).toBeGreaterThan(26)
    expect(h.girth!).toBeLessThan(31)
    expect(h.length!).toBeGreaterThan(95)
    expect(h.length!).toBeLessThan(106)
    expect(Math.abs(h.axis!.direction[2])).toBeGreaterThan(0.99)
    // The handle's own vertices: the lower 100 mm, none of the shaft's.
    const [lo, hi] = zRange(g, h.vertices)
    expect(lo).toBeCloseTo(0, 3)
    expect(hi).toBeLessThanOrEqual(100.001)
    // The shaft is a limb of its own, not a handle: 6 mm is no grip.
    const shaft = parts.find((p) => p.kind === 'other' && Math.abs((p.girth ?? 0) - 6) < 1)
    expect(shaft).toBeDefined()
    expect(zRange(g, shaft!.vertices)[1]).toBeCloseTo(190, 3)
    expect(h.note).toMatch(/^handle length=\d/)

    // Wrapped about its own axis, a whole number of repeats round, the
    // tile stretched by under half a tile to close.
    const m = h.mapping!
    expect(m.kind).toBe('wrapped')
    if (m.kind !== 'wrapped') return
    expect(Number.isInteger(m.repeats)).toBe(true)
    expect(m.repeats).toBe(wholeRepeats(h.girth!, 10))
    expect(Math.abs(m.repeats - (Math.PI * h.girth!) / 10)).toBeLessThanOrEqual(0.5)
    expect(h.fadeEnds!).toBeGreaterThan(1)
    expect(h.fadeEnds!).toBeLessThanOrEqual(10)
    // Round the handle at its middle, u climbs from the seam to a whole
    // number of tiles and starts again at nothing: it closes.
    const us: number[] = []
    for (let k = 0; k <= 720; k++) {
      const a = (2 * Math.PI * k) / 720
      us.push(wrappedAt(m, 10, [14.2 * Math.cos(a), 14.2 * Math.sin(a), 50]).u)
    }
    let jumps = 0
    for (let k = 1; k < us.length; k++) {
      const d = us[k] - us[k - 1]
      if (Math.abs(d) > 5) {
        jumps++
        expect(Math.abs(Math.abs(d) - m.repeats * 10)).toBeLessThan(0.5)
      }
    }
    expect(jumps).toBe(1)
    // The seam lies square to the axis, at the back of an upright handle.
    expect(Math.abs(m.seam![0] * m.axis[0] + m.seam![1] * m.axis[1] + m.seam![2] * m.axis[2])).toBeLessThan(1e-6)
    expect(m.seam![1]).toBeGreaterThan(0.99)
  })

  it('finds a hammer’s handle and does not take its head for one', () => {
    const g = hammer()
    const reading = findPartsReading(g)
    const parts = reading.parts
    expect(reading.limbs.limbs.length).toBe(2)
    const handles = parts.filter((p) => p.kind === 'handle')
    expect(handles).toHaveLength(1)
    const h = handles[0]
    expect(h.girth!).toBeGreaterThan(26)
    expect(h.girth!).toBeLessThan(30)
    const [lo, hi] = zRange(g, h.vertices)
    expect(lo).toBeLessThan(1)
    expect(hi).toBeLessThan(162)
    expect(hi).toBeGreaterThan(150)
    // The head: long, of a girth a hand could hold, but met in its middle.
    const head = parts.find((p) => p.kind === 'other')!
    expect(head.note).toMatch(/handle=0\.00/)
    expect(centroid(g, head.vertices)[2]).toBeGreaterThan(165)
  })

  it('finds a knob on a plate, and the plate’s underside as the bed', () => {
    const g = knobOnPlate()
    const parts = findParts(g)
    const knobs = parts.filter((p) => p.kind === 'knob')
    expect(knobs).toHaveLength(1)
    const k = knobs[0]
    expect(k.girth!).toBeGreaterThan(28)
    expect(k.girth!).toBeLessThan(32)
    expect(Math.abs(k.axis!.direction[2])).toBeGreaterThan(0.99)
    expect(Math.hypot(k.axis!.origin[0], k.axis!.origin[1])).toBeLessThan(0.5)
    expect(zRange(g, k.vertices)[1]).toBeGreaterThan(25.5)
    expect(zRange(g, k.vertices)[0]).toBeGreaterThan(5)
    expect(k.mapping?.kind).toBe('wrapped')
    expect(kinds(parts)).not.toContain('handle')
    const bed = parts.filter((p) => p.kind === 'bed')
    expect(bed).toHaveLength(1)
    expect(bed[0].area).toBeGreaterThan(6000)
    expect(bed[0].area).toBeLessThan(6500)
    expect(zRange(g, bed[0].vertices)[1]).toBeLessThan(0.5)
    expect(KEEP_CLEAR).toContain('bed')
    // A flat face is mapped square onto it.
    const top = parts.find((p) => p.kind === 'face' && p.area > 4000)!
    expect(top.mapping?.kind).toBe('planar')
    if (top.mapping?.kind === 'planar') expect(top.mapping.normal[2]).toBeGreaterThan(0.99)
    // The texture candidates come before the parts to keep clear.
    const firstClear = parts.findIndex((p) => KEEP_CLEAR.includes(p.kind))
    const lastTextured = parts.map((p) => !KEEP_CLEAR.includes(p.kind) && p.kind !== 'other').lastIndexOf(true)
    expect(lastTextured).toBeLessThan(firstClear)
  })

  it('offers no handle on an L bracket, and keeps its two holes clear as bores', () => {
    const g = lBracket()
    const parts = findParts(g)
    expect(kinds(parts)).not.toContain('handle')
    expect(kinds(parts)).not.toContain('knob')
    const bores = parts.filter((p) => p.kind === 'bore')
    expect(bores).toHaveLength(2)
    const xs = bores.map((b) => b.axis!.origin[0]).sort((a, b) => a - b)
    expect(xs[0]).toBeCloseTo(-15, 0)
    expect(xs[1]).toBeCloseTo(15, 0)
    for (const b of bores) {
      expect(b.girth!).toBeGreaterThan(7.6)
      expect(b.girth!).toBeLessThan(8.4)
      expect(Math.abs(b.axis!.direction[2])).toBeGreaterThan(0.99)
      expect(b.axis!.origin[1]).toBeCloseTo(-5, 0)
      expect(b.mapping).toBeUndefined()
    }
    // Hover inside a hole names the bore, not the bracket round it.
    const inHole = bores[0].vertices[bores[0].vertices.length >> 1]
    expect(partAt(parts, inHole)?.kind).toBe('bore')
  })

  it('reads a rod with a helical ridge as a thread', () => {
    const g = threadedRod(8, 1, 2.5, 40)
    const parts = findParts(g)
    const threads = parts.filter((p) => p.kind === 'thread')
    expect(threads.length).toBeGreaterThanOrEqual(1)
    expect(threads[0].note).toMatch(/pitch=2\.(4[5-9]|5[0-5])/)
    expect(threads[0].vertices.length).toBeGreaterThan(0.8 * g.vertexCount)
    expect(threads[0].mapping).toBeUndefined()
    expect(kinds(parts)).not.toContain('handle')
    expect(kinds(parts)).not.toContain('knob')
  })
})

describe('whole repeats (T42)', () => {
  it('rounds the tiles round a girth to the nearest whole number, one at least', () => {
    expect(wholeRepeats(30, 10)).toBe(9)
    expect(wholeRepeats(28, 10)).toBe(9)
    expect(wholeRepeats(3, 10)).toBe(1)
    expect(wholeRepeats(30, 7.5)).toBe(13)
    expect(wholeRepeats(0, 10)).toBe(1)
  })
})
