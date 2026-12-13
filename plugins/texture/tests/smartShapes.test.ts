// SPDX-License-Identifier: AGPL-3.0-only
// The smart tool's test parts are closed surfaces, wound outward, of the
// size they are made to: a test of a part finder on a leaking part would
// test the leak.

import { describe, expect, it } from 'vitest'
import type { MeshGraph } from '../../../src/core/types'
import { hammer, knobOnPlate, lBracket, screwdriver, threadedRod } from './smartShapes'

/** Edges not shared by exactly two triangles. */
function openEdgeCount(g: MeshGraph): number {
  const seen = new Map<number, number>()
  const n = g.vertexCount
  for (let t = 0; t < g.indices.length; t += 3)
    for (let e = 0; e < 3; e++) {
      const a = g.indices[t + e], b = g.indices[t + ((e + 1) % 3)]
      const key = a < b ? a * n + b : b * n + a
      seen.set(key, (seen.get(key) ?? 0) + 1)
    }
  let open = 0
  for (const c of seen.values()) if (c !== 2) open++
  return open
}

function extent(g: MeshGraph): number[] {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < g.positions.length; i++) {
    lo[i % 3] = Math.min(lo[i % 3], g.positions[i])
    hi[i % 3] = Math.max(hi[i % 3], g.positions[i])
  }
  return hi.map((h, k) => h - lo[k])
}

/** Signed volume by the divergence theorem: positive when wound outward. */
function volume(g: MeshGraph): number {
  const p = g.positions
  let v = 0
  for (let t = 0; t < g.indices.length; t += 3) {
    const a = g.indices[t] * 3, b = g.indices[t + 1] * 3, c = g.indices[t + 2] * 3
    v += (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) / 6
  }
  return v
}

describe('the smart tool’s test parts', () => {
  const cases: [string, () => MeshGraph, number[], number][] = [
    ['screwdriver', screwdriver, [30, 30, 190], Math.PI * (100 * (15 * 15 + 15 * 13.5 + 13.5 * 13.5)) / 3 + Math.PI * 9 * 90],
    ['hammer', () => hammer(), [110, 32, 192], Math.PI * 196 * 160 + 110 * 32 * 32],
    ['knob on a plate', () => knobOnPlate(), [80, 80, 26], 80 * 80 * 6 + Math.PI * 225 * 20],
    ['L bracket', () => lBracket(), [60, 40, 40], 60 * 40 * 5 + 60 * 5 * 35 - 2 * Math.PI * 16 * 5],
    ['threaded rod', () => threadedRod(8, 1, 2.5, 40), [18, 18, 40], Math.PI * 8.5 * 8.5 * 40],
  ]
  for (const [name, make, size, vol] of cases) {
    it(`${name}: closed, outward, its size`, () => {
      const g = make()
      expect(openEdgeCount(g)).toBe(0)
      const e = extent(g)
      for (let k = 0; k < 3; k++) expect(Math.abs(e[k] - size[k])).toBeLessThan(1.5)
      expect(Math.abs(volume(g) - vol) / vol).toBeLessThan(0.04)
    })
  }
})
