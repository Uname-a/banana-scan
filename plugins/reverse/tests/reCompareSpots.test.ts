// SPDX-License-Identifier: AGPL-3.0-only
// The worst places of a comparison, picked out one look at a time instead of
// from the whole reading put in order: the same places, in the same order,
// and none gathered when none is asked for.

import { describe, expect, it } from 'vitest'
import { compareBodies } from '../core/compareDetail'
import type { KernelMesh } from '../core/kernel'

/** A flat square of 40 mm on z = 0, facing up, in two faces — each with its
 *  own vertices, as the kernel meshes them. */
const plate: KernelMesh = {
  positions: Float32Array.from([-20, -20, 0, 20, -20, 0, 20, 20, 0, -20, -20, 0, 20, 20, 0, -20, 20, 0]),
  normals: Float32Array.from([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
  indices: Uint32Array.from([0, 1, 2, 3, 4, 5]),
  faceHash: Int32Array.from([11, 12]),
} as KernelMesh

let seed = 3
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
const n = 4000
// Heights in steps, so that many are alike: the first of two alike is taken.
const scan = Float32Array.from({ length: n * 3 }, (_, i) => (i % 3 === 2 ? Math.round((rnd() - 0.5) * 40) / 40 : (rnd() - 0.5) * 38))

/** The places by putting the whole reading in order. */
function inOrder(count: number, apart: number, keep: (v: number) => boolean): number[] {
  const at = (v: number) => [scan[v * 3], scan[v * 3 + 1], scan[v * 3 + 2]]
  const order = Array.from({ length: n }, (_, v) => v).filter(keep).sort((a, b) => Math.abs(scan[b * 3 + 2]) - Math.abs(scan[a * 3 + 2]) || a - b)
  const out: number[] = []
  for (const v of order) {
    if (out.length >= count) break
    const p = at(v)
    if (out.every((o) => at(o).reduce((s, x, c) => s + (x - p[c]) ** 2, 0) >= apart * apart)) out.push(v)
  }
  return out
}

describe('the worst places of a comparison', () => {
  it('are those the whole reading put in order gives, apart from each other', () => {
    for (const [count, apart] of [[1, 5], [8, 3], [40, 1], [500, 6]]) {
      const r = compareBodies([{ id: 5, mesh: plate }], scan, null, 0.1, 2, count, apart)
      expect(r.field.subset.length).toBe(n)
      expect(r.spots.map((s) => s.vertex)).toEqual(inOrder(count, apart, () => true))
      for (const s of r.spots) {
        expect(s.value).toBeCloseTo(scan[s.vertex * 3 + 2], 6)
        expect(s.body).toBe(5)
      }
    }
  })

  it('are kept to the faces named, and none is gathered when none is asked for', () => {
    const r = compareBodies([{ id: 5, mesh: plate }], scan, null, 0.1, 2, 6, 4, { count: 0, tolerance: 0.1, faces: [{ body: 5, hashes: [12] }] } as never)
    expect(r.spots.map((s) => s.vertex)).toEqual(inOrder(6, 4, (v) => scan[v * 3 + 1] > scan[v * 3]))
    expect(r.spots.every((s) => s.faceHash === 12)).toBe(true)
    expect(r.patches).toEqual([])
    const none = compareBodies([{ id: 5, mesh: plate }], scan, null, 0.1, 2, 0, 4)
    expect(none.spots).toEqual([])
    expect(none.faces.reduce((s, f) => s + f.read, 0)).toBe(n)
  })
})
