// SPDX-License-Identifier: AGPL-3.0-only
// Refining only where a texture goes (T32).

import { describe, expect, it } from 'vitest'
import { estimateRefine, fitEdge, refineWhere, suggestEdge, textured, type RefineResult, type RefineStopped } from '../core/refine'
import { box, cube, layerOf, openEdges, plate, textureOf } from './applyShapes'

/** The length of a mesh's open edges, mm. */
function openLength(positions: Float32Array, indices: Uint32Array): number {
  const seen = new Map<string, number>()
  for (let t = 0; t < indices.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = indices[t + k], b = indices[t + ((k + 1) % 3)]
      const key = a < b ? `${a},${b}` : `${b},${a}`
      seen.set(key, (seen.get(key) ?? 0) + 1)
    }
  }
  let length = 0
  for (const [key, count] of seen) {
    if (count !== 1) continue
    const [a, b] = key.split(',').map(Number)
    length += Math.hypot(positions[a * 3] - positions[b * 3], positions[a * 3 + 1] - positions[b * 3 + 1], positions[a * 3 + 2] - positions[b * 3 + 2])
  }
  return length
}

describe('refineWhere', () => {
  it('cuts the textured faces fine, the rest only to close, and stays closed', () => {
    const c = cube(10)
    const n = c.positions.length / 3
    // The top face's four corners weighed; ring 0, so the bottom face is
    // left to be cut only along the middles its neighbours make.
    const w = new Float32Array(n)
    for (let v = 0; v < n; v++) if (c.positions[v * 3 + 2] > 0) w[v] = 1
    const active = textured(c.indices, n, [w], 0)
    expect([...active]).toEqual([0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1])
    // x carried as an attribute: every middle must read its own x.
    const xs = new Float32Array(n)
    for (let v = 0; v < n; v++) xs[v] = c.positions[v * 3]
    const r = refineWhere(c.positions, c.indices, active, 0.8, { attributes: [{ data: w, size: 1 }, { data: xs, size: 1 }] }) as RefineResult
    expect(openEdges(r.indices)).toBe(0)
    const tris = r.indices.length / 3
    expect(Math.abs(r.report.estimate - tris) / tris).toBeLessThan(0.1)
    expect(r.report.longest).toBeLessThanOrEqual(0.8)
    // The bottom stays coarse: a fan from its corners along its cut rim.
    let bottom = 0
    for (let t = 0; t < tris; t++) if (r.triangleMap[t] < 2) bottom++
    expect(bottom).toBeLessThan(200)
    for (let v = 0; v < r.positions.length / 3; v++) expect(r.attributes[1][v]).toBeCloseTo(r.positions[v * 3], 5)
    // The volume is the cube's: every new vertex lies on the face it cut.
    let vol = 0
    for (let t = 0; t < r.indices.length; t += 3) {
      const a = r.indices[t] * 3, b = r.indices[t + 1] * 3, cc = r.indices[t + 2] * 3
      const p = r.positions
      vol += p[a] * (p[b + 1] * p[cc + 2] - p[b + 2] * p[cc + 1]) - p[a + 1] * (p[b] * p[cc + 2] - p[b + 2] * p[cc]) + p[a + 2] * (p[b] * p[cc + 1] - p[b + 1] * p[cc])
    }
    expect(vol / 6).toBeCloseTo(1000, 3)
    expect(r.vertexMap.slice(0, n)).toEqual(Int32Array.from({ length: n }, (_, i) => i))
    expect(r.vertexMap[n]).toBe(-1)
  })

  it('estimates the triangles within 10 % on a part only partly textured', () => {
    const p = plate(9, 7, 2.5, 0, 0)
    const n = p.positions.length / 3
    const w = new Float32Array(n)
    for (let v = 0; v < n; v++) if (p.positions[v * 3] < 6 && p.positions[v * 3 + 1] > 4) w[v] = 0.6
    const active = textured(p.indices, n, [w], 1)
    for (const edge of [0.9, 0.31, 0.17]) {
      const r = refineWhere(p.positions, p.indices, active, edge) as RefineResult
      const made = r.indices.length / 3
      expect(Math.abs(estimateRefine(p.positions, p.indices, active, edge) - made) / made).toBeLessThan(0.1)
      // No T-junction: the open edges are the plate's rim, cut, and no more.
      expect(openLength(r.positions, r.indices)).toBeCloseTo(2 * (20 + 15), 4)
    }
  })

  it('stops a run past the budget and says what edge would fit', () => {
    const b = box(0, 0, 0, 40, 30, 5)
    const active = new Uint8Array(12).fill(1)
    const estimate = estimateRefine(b.positions, b.indices, active, 0.2)
    const budget = Math.floor(estimate / 7)
    const stopped = refineWhere(b.positions, b.indices, active, 0.2, { budget }) as RefineStopped
    expect(stopped.code).toBe('budget')
    expect(stopped.estimate).toBe(estimate)
    expect(stopped.fitEdge).toBeGreaterThan(0.2)
    expect(estimateRefine(b.positions, b.indices, active, stopped.fitEdge)).toBeLessThanOrEqual(budget)
    expect(fitEdge(b.positions, b.indices, active, 0.2, budget)).toBe(stopped.fitEdge)
    const run = refineWhere(b.positions, b.indices, active, stopped.fitEdge, { budget }) as RefineResult
    expect(run.indices.length / 3).toBeLessThanOrEqual(budget * 1.1)
  })

  it('suggests an edge from the texture’s cell and steepest slope', () => {
    // A sine of period 2 mm, 0.4 deep, cells of 0.05: slope π·0.4/2 ≈ 0.63,
    // depth over twice it ≈ 0.32 — past four cells, so four.
    const tex = textureOf(40, 40, 0.05, (u) => 0.2 * Math.sin(Math.PI * u))
    const layer = layerOf(tex, { kind: 'triplanar' })
    const s = suggestEdge([layer])
    expect(s).toBeCloseTo(0.2, 9)
    // A step from cell to cell — the steepest a grid holds — asks for the
    // finest, one cell; deeper or shallower, the same.
    const steps = layerOf(textureOf(40, 40, 0.05, (u) => (Math.floor(u / 0.1) % 2 ? 0.3 : 0)), { kind: 'triplanar' })
    expect(suggestEdge([steps])).toBeCloseTo(0.05, 9)
    expect(suggestEdge([{ ...steps, depth: 2 }])).toBeCloseTo(0.05, 9)
    // Laid on twice as large, the cell on the part doubles.
    expect(suggestEdge([{ ...steps, placement: { scale: [2, 2], rotationDeg: 0, offset: [0, 0] } }])).toBeCloseTo(0.1, 9)
    // The finest of the layers wins.
    expect(suggestEdge([layer, steps])).toBeCloseTo(0.05, 9)
  })
})
