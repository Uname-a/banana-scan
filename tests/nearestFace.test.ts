// SPDX-License-Identifier: AGPL-3.0-only
// The search written out names the very triangle three-mesh-bvh names, ties
// between neighbours and triangles of no area included.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { nearestFaceIn } from '../src/core/deviation/nearestFace'
import { emptyHit, NominalSurface } from '../src/core/deviation/surface'
import { buildSolidIndex } from '../src/core/thickness/thickness'

/** A wavy sheet over a grid with flat parts (ties everywhere on them), some
 *  of its triangles with two corners in one place. */
function sheet(n: number): { positions: Float32Array; indices: Uint32Array } {
  const positions = new Float32Array((n + 1) * (n + 1) * 3)
  for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) positions.set([i, j, i > n / 2 ? Math.sin(i) * Math.cos(j) * 2 : 0], (i * (n + 1) + j) * 3)
  const indices: number[] = []
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      const a = i * (n + 1) + j
      indices.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2)
      if ((i + j) % 7 === 0) indices.push(a, a, a + 1, a, a + 1, a + 1)
    }
  return { positions, indices: Uint32Array.from(indices) }
}

describe('the nearest triangle', () => {
  it('is the one the library names, at every reach', () => {
    const { positions, indices } = sheet(60)
    const bvh = buildSolidIndex(positions, indices)
    const find = nearestFaceIn(bvh, positions)!
    const probe = new THREE.Vector3()
    const target = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 }
    let x = 1
    const random = () => (x = (x * 48271) % 2147483647) / 2147483647
    let none = 0
    for (let i = 0; i < 40_000; i++) {
      // Half of them right on vertices and grid lines, where triangles tie.
      const at = i % 2 === 0 ? [random() * 70 - 5, random() * 70 - 5, random() * 8 - 4] : [Math.round(random() * 60), Math.round(random() * 120) / 2, Math.round(random() * 4) / 2]
      for (const reach of [Infinity, 1, 0.1]) {
        const hit = bvh.closestPointToPoint(probe.set(at[0], at[1], at[2]), target, 0, reach)
        const face = find(at[0], at[1], at[2], reach)
        if (!hit) none++
        if (face !== (hit ? hit.faceIndex : -1)) expect([at, reach, face]).toEqual([at, reach, hit ? hit.faceIndex : -1])
      }
    }
    expect(none).toBeGreaterThan(1000)
  })

  it('facing a way is the one the library’s own cast names, at every reach', () => {
    const { positions, indices } = sheet(40)
    const surface = new NominalSurface(positions, indices)
    const slow = new NominalSurface(positions, indices)
    ;(slow as unknown as { facing: null }).facing = null
    let x = 5
    const random = () => (x = (x * 48271) % 2147483647) / 2147483647
    const a = emptyHit(), b = emptyHit()
    let none = 0
    for (let i = 0; i < 20_000; i++) {
      const at = i % 2 === 0 ? [random() * 50 - 5, random() * 50 - 5, random() * 8 - 4] : [Math.round(random() * 40), Math.round(random() * 80) / 2, Math.round(random() * 4) / 2]
      const n = [random() - 0.5, random() - 0.5, random() - 0.3]
      const l = Math.hypot(...n)
      for (const reach of [Infinity, 1, 0.1]) {
        const hit = surface.closestFacing(at[0], at[1], at[2], n[0] / l, n[1] / l, n[2] / l, 0.5, a, reach)
        expect(slow.closestFacing(at[0], at[1], at[2], n[0] / l, n[1] / l, n[2] / l, 0.5, b, reach)).toBe(hit)
        if (!hit) none++
        else if (a.faceIndex !== b.faceIndex || a.signed !== b.signed) expect(a).toEqual(b)
      }
    }
    expect(none).toBeGreaterThan(1000)
  })

  it('names nothing for a point that is no number', () => {
    const { positions, indices } = sheet(8)
    const bvh = buildSolidIndex(positions, indices)
    expect(nearestFaceIn(bvh, positions)!(NaN, 1, 1, Infinity)).toBe(-1)
    expect(bvh.closestPointToPoint(new THREE.Vector3(NaN, 1, 1))).toBeNull()
  })
})
