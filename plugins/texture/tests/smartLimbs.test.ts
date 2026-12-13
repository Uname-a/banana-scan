// SPDX-License-Identifier: AGPL-3.0-only
// T39: the shape diameter reads a rod's diameter; a screwdriver is cut at
// its shoulder into a thick limb and a thin one, by the minima rule and the
// jump in diameter.

import { describe, expect, it } from 'vitest'
import { findLimbs, shapeDiameter } from '../core/parts'
import { smartMesh } from '../core/smartMesh'
import { revolve, screwdriver } from './smartShapes'

describe('limbs (T39)', () => {
  it('reads a rod’s shape diameter as its diameter', () => {
    const rod = revolve([[0, 0], [10, 0], [10, 120], [0, 120]], 64)
    const g = smartMesh(rod, 2).graph
    const d = shapeDiameter(g)
    // Along the middle of the rod, away from its ends.
    const mid: number[] = []
    for (let v = 0; v < g.vertexCount; v++) if (Math.abs(g.positions[v * 3 + 2] - 60) < 30) mid.push(d[v])
    mid.sort((a, b) => a - b)
    expect(mid[mid.length >> 1]).toBeGreaterThan(18)
    expect(mid[mid.length >> 1]).toBeLessThan(22)
  })

  it('cuts a screwdriver at the shoulder into a thick limb and a thin one', () => {
    const g = smartMesh(screwdriver()).graph
    const { limbs, limbOf } = findLimbs(g)
    expect(limbs).toHaveLength(2)
    const [handle, shaft] = limbs
    expect(handle.diameter).toBeGreaterThan(20)
    expect(shaft.diameter).toBeGreaterThan(4.5)
    expect(shaft.diameter).toBeLessThan(7.5)
    expect(handle.neighbours).toHaveLength(1)
    expect(handle.neighbours[0].id).toBe(shaft.id)
    expect(handle.neighbours[0].at[2]).toBeGreaterThan(97)
    expect(handle.neighbours[0].at[2]).toBeLessThan(104)
    // Every vertex below the shoulder is the handle's, above it the shaft's.
    for (let v = 0; v < g.vertexCount; v++) {
      const z = g.positions[v * 3 + 2]
      if (z < 95) expect(limbOf[v]).toBe(handle.id)
      if (z > 106) expect(limbOf[v]).toBe(shaft.id)
    }
  })
})
