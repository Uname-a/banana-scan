// SPDX-License-Identifier: AGPL-3.0-only
// The finer copy of a coarse part (T24): how it is cut, that it lies on the
// part and is as closed, that the recipe outlives a move, and what is
// painted goes along.
import { describe, expect, it } from 'vitest'
import { cutPositions, cutTriangles, cutVertices, makeCut, maskOntoCut, meshPrint, nearestOf, planCut, soundCut } from '../core/partCut'
import { box, cube, plate } from './applyShapes'

const area = (p: Float32Array, idx: Uint32Array) => {
  let sum = 0
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t] * 3, idx[t + 1] * 3, idx[t + 2] * 3]
    const u = [0, 1, 2].map((k) => p[b + k] - p[a + k]), v = [0, 1, 2].map((k) => p[c + k] - p[a + k])
    sum += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2
  }
  return sum
}

describe('reading how coarse a part is', () => {
  it('calls a CAD box coarse and a scan-like plate fine', () => {
    const c = cube(40)
    const plan = planCut(c.positions, c.indices, 40 * Math.sqrt(3))
    expect(plan.coarse).toBe(1)
    expect(plan.spacing).toBeCloseTo(40, 5)
    expect(plan.edge).toBeGreaterThan(0.1)
    expect(plan.edge).toBeLessThan(1)
    const p = plate(101, 101, 0.3)
    expect(planCut(p.positions, p.indices, Math.hypot(30, 30)).coarse).toBe(0)
  })
  it('makes the edge asked for longer where it would take too many triangles', () => {
    const c = cube(400)
    const plan = planCut(c.positions, c.indices, 700, 0.1)
    expect(plan.held).toBe(true)
    expect(plan.triangles).toBeLessThanOrEqual(1_500_000)
    expect(plan.edge).toBeGreaterThan(0.1)
  })
})

describe('the copy', () => {
  const b = box(0, 0, 0, 40, 20, 5)
  const cut = makeCut(b.positions, b.indices, 1)!

  it('keeps the part’s vertices and surface, closed, no edge longer than asked', () => {
    const p = cutPositions(cut, b.positions)
    expect([...p.subarray(0, 24)]).toEqual([...b.positions])
    expect(p.length / 3).toBe(cutVertices(cut))
    expect(area(p, cut.indices)).toBeCloseTo(area(b.positions, b.indices), 2)
    const edges = new Map<string, number>()
    for (let t = 0; t < cut.indices.length; t += 3) for (let k = 0; k < 3; k++) {
      const i = cut.indices[t + k], j = cut.indices[t + ((k + 1) % 3)]
      expect(Math.hypot(...[0, 1, 2].map((d) => p[i * 3 + d] - p[j * 3 + d]))).toBeLessThanOrEqual(1 + 1e-6)
      const key = i < j ? `${i},${j}` : `${j},${i}`
      edges.set(key, (edges.get(key) ?? 0) + (i < j ? 1 : -1))
    }
    expect([...edges.values()].every((n) => n === 0)).toBe(true)
  })
  it('is the same copy once the part has moved', () => {
    const moved = b.positions.map((x, i) => (i % 3 === 0 ? -b.positions[i + 1] + 100 : i % 3 === 1 ? b.positions[i - 1] - 7 : x))
    const here = cutPositions(cut, b.positions), there = cutPositions(cut, moved)
    for (let v = 0; v < here.length; v += 3) {
      expect(there[v]).toBeCloseTo(-here[v + 1] + 100, 4)
      expect(there[v + 1]).toBeCloseTo(here[v] - 7, 4)
    }
  })
  it('is none where nothing is longer, and tells another mesh from its own', () => {
    expect(makeCut(b.positions, b.indices, 100)).toBeNull()
    expect(meshPrint(cube(3).indices)).toBe(cut.print) // the same box, another size
    const flipped = b.indices.slice()
    ;[flipped[0], flipped[1]] = [flipped[1], flipped[0]]
    expect(meshPrint(flipped)).not.toBe(cut.print)
  })
  it('refuses a recipe a file made up', () => {
    expect(soundCut(cut)).toBe(true)
    const late = cut.parents.slice()
    late[0] = cutVertices(cut) - 1
    expect(soundCut({ ...cut, parents: late })).toBe(false)
    const wild = cut.indices.slice()
    wild[3] = cutVertices(cut)
    expect(soundCut({ ...cut, indices: wild })).toBe(false)
  })
  it('takes a mask along: a painted face is painted all over, and no other', () => {
    const top = new Uint8Array(8)
    for (const v of [4, 5, 6, 7]) top[v] = 1
    const on = maskOntoCut(top, cut)
    const p = cutPositions(cut, b.positions)
    let covered = 0
    for (let v = 0; v < on.length; v++) {
      expect(on[v]).toBe(Math.abs(p[v * 3 + 2] - 5) < 1e-6 ? 1 : 0)
      covered += on[v]
    }
    expect(covered).toBeGreaterThan(500)
    expect(cutTriangles(cut)).toBeGreaterThan(2000)
  })
  it('finds the nearest point of another copy, and none beyond the reach', () => {
    const p = cutPositions(cut, b.positions)
    const near = nearestOf(p, Float32Array.of(10.02, 10.01, 5, 10, 10, 9), 0.9)
    expect(Math.hypot(p[near[0] * 3] - 10.02, p[near[0] * 3 + 1] - 10.01, p[near[0] * 3 + 2] - 5)).toBeLessThan(0.75)
    expect(near[1]).toBe(-1)
  })
})
