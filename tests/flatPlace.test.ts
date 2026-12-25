// SPDX-License-Identifier: AGPL-3.0-only
// A cylinder asked for on a flat is refused by a look at the place
// (core/fit/flatPlace) once a fit comes out of scale with the part, in the
// words the whole search ended in. What bends is no flat: a wide round, a
// corrugated sheet, a face that runs into a fillet the click is on.

import { describe, expect, it } from 'vitest'
import { buildMeshGraph } from '../src/core/geometry/buildGraph'
import { fitCylinderFromSeed } from '../src/core/fit/fitCylinderFromSeed'
import { flatAbout } from '../src/core/fit/flatPlace'
import type { MeshGraph } from '../src/core/types'

const SETTINGS = { method: 'gaussian', sigma: 3 } as const

/** A sheet `w` by `l` mm, a point every `step`, lifted by `z` and scattered
 *  by `noise`; the profile may turn, so x and z are both the profile's. */
function sheet(w: number, l: number, step: number, profile: (x: number, y: number) => [number, number], noise = 0): MeshGraph {
  let seed = 5
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff - 0.5
  const nx = Math.round(w / step), ny = Math.round(l / step)
  const positions = new Float32Array((nx + 1) * (ny + 1) * 3)
  const indices = new Uint32Array(nx * ny * 6)
  for (let i = 0, k = 0; i <= nx; i++)
    for (let j = 0; j <= ny; j++) {
      const [x, z] = profile(i * step - w / 2, j * step - l / 2)
      positions[k++] = x
      positions[k++] = j * step - l / 2
      positions[k++] = z + noise * 2 * rnd()
    }
  for (let i = 0, k = 0; i < nx; i++)
    for (let j = 0; j < ny; j++) {
      const a = i * (ny + 1) + j
      for (const v of [a, a + ny + 1, a + 1, a + 1, a + ny + 1, a + ny + 2]) indices[k++] = v
    }
  return buildMeshGraph({ kind: 'indexed', positions, indices } as never)
}

const nearest = (g: MeshGraph, x: number, y: number): number => {
  let best = 0, bestD = Infinity
  for (let v = 0; v < g.vertexCount; v++) {
    const d = (g.positions[v * 3] - x) ** 2 + (g.positions[v * 3 + 1] - y) ** 2
    if (d < bestD) [best, bestD] = [v, d]
  }
  return best
}
const flat = (g: MeshGraph, x = 0, y = 0) => {
  const s = nearest(g, x, y)
  return flatAbout(g, [s], [s, ...g.adjList.slice(g.adjOffsets[s], g.adjOffsets[s + 1])], 4 * 0.8 * g.bboxDiag)
}

describe('a place that is flat', () => {
  it('is one, scattered as a scan is and a little out of true', () => {
    expect(flat(sheet(100, 60, 0.5, (x) => [x, 0]))).toBe(true)
    expect(flat(sheet(100, 60, 0.5, (x) => [x, 0], 0.03), 20, -10)).toBe(true)
    // Bent to a radius of four metres: 0.3 mm over its length.
    expect(flat(sheet(100, 60, 0.5, (x) => [x, -(x * x) / 8000], 0.02))).toBe(true)
  })

  it('is one with its rounded edges, but not on them', () => {
    // A face of 74 mm, rounded off by 3 along either side.
    const edge = (s: number): [number, number] => {
      const a = Math.min((Math.abs(s) - 37) / 3, Math.PI / 2)
      return a < 0 ? [s, 0] : [Math.sign(s) * (37 + 3 * Math.sin(a)), 3 * Math.cos(a) - 3]
    }
    const g = sheet(82, 60, 0.4, edge, 0.004)
    expect(flat(g, 10, 5)).toBe(true)
    expect(flat(g, 37 + 3 * Math.sin(0.6), 5)).toBe(false)
    // Nor so near one that the search has it in reach and finds its radius.
    expect(flat(g, 34, 5)).toBe(false)
  })

  it('is not one where the click is on its rim', () => {
    // A face of 60 mm and the wall that goes down from its sharp edge.
    const g = sheet(100, 60, 0.4, (x) => (x < 10 ? [x, 0] : [10, 10 - x]))
    const s = nearest(g, 10, 0)
    const top = nearest(g, 0, 0)
    expect(flatAbout(g, [top], [top], 4 * 0.8 * g.bboxDiag)).toBe(true)
    expect(flatAbout(g, [s], [top], 4 * 0.8 * g.bboxDiag)).toBe(false)
  })

  it('is not one when it bends to a round the part could hold, or in waves', () => {
    expect(flat(sheet(100, 60, 0.5, (x) => [x, -(x * x) / 400]))).toBe(false)
    expect(flat(sheet(100, 60, 0.5, (x) => [x, 1.2 * Math.sin(x / 4)]))).toBe(false)
  })

  it('refuses a cylinder there in the words it always had', () => {
    const g = sheet(100, 60, 0.4, (x) => [x, -(x * x) / 8000], 0.004)
    expect(() => fitCylinderFromSeed(g, [nearest(g, 5, 5)], SETTINGS)).toThrow(
      /^Couldn't fit a cylinder at this point\. Found R\d+\.\d\d \(out of scale with the part — a flat, not a round\)\. Try clicking/,
    )
  })
})

describe('a round that is nearly flat, or beside a flat', () => {
  it('is still fitted: a wide shallow one', () => {
    const g = sheet(60, 60, 0.4, (x) => [x, Math.sqrt(55 * 55 - x * x) - 55], 0.004)
    const out = fitCylinderFromSeed(g, [nearest(g, 0, 0)], SETTINGS)
    expect(Math.abs(out.radius - 55)).toBeLessThan(0.3)
  })

  it('is still fitted: a fillet of 3 along a flat of 80', () => {
    // The profile runs along the flat, then down round the fillet.
    const g = sheet(84, 40, 0.2, (s) => (s < 37.5 ? [s, 0] : [37.5 + 3 * Math.sin((s - 37.5) / 3), 3 * Math.cos((s - 37.5) / 3) - 3]), 0.002)
    const x = 37.5 + 3 * Math.sin(0.75)
    const out = fitCylinderFromSeed(g, [nearest(g, x, 0)], SETTINGS)
    expect(Math.abs(out.radius - 3)).toBeLessThan(0.05)
  })
})
