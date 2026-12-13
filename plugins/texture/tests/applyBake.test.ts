// SPDX-License-Identifier: AGPL-3.0-only
// Displacing (T33), the guards (T34), reducing (T35) and the bake in one
// call.

import { describe, expect, it } from 'vitest'
import { prepareLayer, layerHeightAt } from '../core/mapping'
import { composeHeights, displaceMesh, vertexSpacing } from '../core/displace'
import { refineWhere, type RefineResult } from '../core/refine'
import { roundFinding, wallFinding } from '../core/guards'
import { reduceBaked } from '../core/reduce'
import { bakeTextures } from '../core/bake'
import { all, box, cube, layerOf, openEdges, plate, textureOf, trough, volume } from './applyShapes'

/** A tile of 5 mm, cells of 0.25, holding a sine product that is nought on
 *  the tile's edges and averages nought over it. */
const sines = textureOf(20, 20, 0.25, (u, v) => 0.3 * Math.sin((2 * Math.PI * u) / 5) * Math.sin((2 * Math.PI * v) / 5))

describe('displace', () => {
  it('a flat plate textured with a known tile has the tile’s heights at its vertices', () => {
    // Vertices at the tile's cell centres; the rim stays where it is.
    const cols = 16, cell = 0.5
    const tex = textureOf(cols, cols, cell, (u, v) => Math.sin(u * 1.3) * 0.2 + Math.cos(v * 2.1) * 0.1 + 0.05 * u)
    const p = plate(cols, cols, cell, cell / 2, cell / 2)
    const layer = layerOf(tex, { kind: 'planar', origin: [0, 0, 0], normal: [0, 0, 1], u: [1, 0, 0] })
    const f = prepareLayer(layer, p.positions)
    const w = new Float32Array(p.positions.length / 3).fill(1)
    const out = displaceMesh(p.positions, p.indices, composeHeights([f], ['cover'], [w], vertexSpacing(p.positions, p.indices)))
    let min = Infinity
    for (const h of tex.field.heights) min = Math.min(min, h)
    for (let j = 0; j < cols; j++) {
      for (let i = 0; i < cols; i++) {
        const v = j * cols + i
        const rim = i === 0 || j === 0 || i === cols - 1 || j === cols - 1
        expect(out.positions[v * 3]).toBeCloseTo(p.positions[v * 3], 6)
        expect(out.positions[v * 3 + 2]).toBeCloseTo(rim ? 0 : tex.field.heights[v] - min, 5)
      }
    }
    expect(out.report.rims).toBe(4 * cols - 4)
  })

  it('a cube refined then displaced stays closed, turns no triangle over, and each face ends at its own height', () => {
    const c = cube(10)
    const r = refineWhere(c.positions, c.indices, all(c.indices), 0.5) as RefineResult
    const layer = layerOf(sines, { kind: 'triplanar' }, { depth: 0.8 })
    const f = prepareLayer(layer, r.positions)
    const n = r.positions.length / 3
    const w = new Float32Array(n).fill(1)
    const spacing = vertexSpacing(r.positions, r.indices)
    const out = displaceMesh(r.positions, r.indices, composeHeights([f], ['cover'], [w], spacing), { perFace: true })
    expect(openEdges(r.indices)).toBe(0)
    expect(out.report.flipped).toBe(0)
    expect(out.report.backedOff).toBe(0)
    const faces: [number, number, number][] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]
    let checked = 0, onEdges = 0
    for (let v = 0; v < n; v++) {
      const x = r.positions[v * 3], y = r.positions[v * 3 + 1], z = r.positions[v * 3 + 2]
      let on = 0
      for (const nf of faces) {
        if (Math.abs(x * nf[0] + y * nf[1] + z * nf[2] - 5) > 1e-6) continue
        on++
        const moved = (out.positions[v * 3] - x) * nf[0] + (out.positions[v * 3 + 1] - y) * nf[1] + (out.positions[v * 3 + 2] - z) * nf[2]
        expect(moved).toBeCloseTo(layerHeightAt(f, v, x, y, z, nf[0], nf[1], nf[2], spacing[v]), 4)
        checked++
      }
      if (on > 1) onEdges++
    }
    expect(checked).toBeGreaterThan(n)
    expect(onEdges).toBeGreaterThan(100)
  })

  it('both ways about the mean keeps the volume within a small tolerance', () => {
    const c = cube(10)
    const before = volume(c.positions, c.indices)
    const r = refineWhere(c.positions, c.indices, all(c.indices), 0.5) as RefineResult
    const n = r.positions.length / 3
    const w = new Float32Array(n).fill(1)
    const spacing = vertexSpacing(r.positions, r.indices)
    // One round bump a tile, all above its floor: its mean is well off
    // the middle of its range, so only the mean as the zero keeps the volume.
    const bumps = textureOf(20, 20, 0.25, (u, v) => 0.3 * Math.exp(-((u - 2.5) ** 2 + (v - 2.5) ** 2) / 1.5))
    const run = (direction: 'both' | 'out' | 'in') => {
      const f = prepareLayer(layerOf(bumps, { kind: 'triplanar' }, { depth: 0.6, direction }), r.positions)
      const out = displaceMesh(r.positions, r.indices, composeHeights([f], ['cover'], [w], spacing), { perFace: true })
      return { gained: volume(out.positions, r.indices) - before, report: out.report }
    }
    const out = run('out').gained
    expect(out).toBeGreaterThan(60)
    // What is left is the mitre at the edges, the square of the height at
    // them (0.11 mm) along their 120 mm: about 1.5 mm³.
    const both = run('both')
    expect(Math.abs(both.gained)).toBeLessThan(0.03 * out)
    expect(Math.abs(both.gained)).toBeLessThan(2)
    expect(both.report.flipped).toBe(0)
    // Inward, 0.6 mm at a convex edge is past the next row of vertices
    // (0.31 mm in): the guard backs those moves off and nothing turns over.
    const inward = run('in')
    expect(inward.gained).toBeLessThan(-200)
    expect(inward.report.backedOff).toBeGreaterThan(0)
    expect(inward.report.flipped).toBe(0)
  })

  it('composes layers in order: cover lays over, add adds', () => {
    // Tiles with a step from nought to h: at (3.5, 0.5), a cell centre on
    // the high side, each reads h.
    const step = (h: number) => textureOf(4, 4, 1, (u) => (u < 2 ? 0 : h))
    const p = new Float32Array([3.5, 0.5, 0])
    const mapping = { kind: 'planar' as const, origin: [0, 0, 0] as [number, number, number], normal: [0, 0, 1] as [number, number, number] }
    const a = prepareLayer(layerOf(step(1), mapping, { direction: 'out' }), p)
    const b = prepareLayer(layerOf(step(2), mapping, { direction: 'out' }), p)
    const at = (blends: ('cover' | 'add')[], wa: number, wb: number) =>
      composeHeights([a, b], blends, [new Float32Array([wa]), new Float32Array([wb])], new Float32Array([0]))(0, 3.5, 0.5, 0, 0, 0, 1)
    expect(at(['cover', 'cover'], 1, 1)).toBeCloseTo(2, 6)
    expect(at(['cover', 'cover'], 1, 0.25)).toBeCloseTo(1 * 0.75 + 2 * 0.25, 6)
    expect(at(['cover', 'add'], 1, 0.5)).toBeCloseTo(1 + 1, 6)
    expect(at(['cover', 'add'], 0, 1)).toBeCloseTo(2, 6)
  })
})

describe('guards', () => {
  it('a texture sunk into a thin wall raises the wall finding; a thick one does not', () => {
    const thin = box(0, 0, 0, 20, 20, 0.6)
    const r = refineWhere(thin.positions, thin.indices, all(thin.indices), 2) as RefineResult
    const inward = new Float32Array(r.positions.length / 3).fill(0.5)
    const finding = wallFinding(r.positions, r.indices, inward)
    expect(finding?.code).toBe('thin-wall')
    expect(finding!.count).toBeGreaterThan(10)
    expect(finding!.worst).toBeCloseTo(0.1, 3)
    expect(finding!.depth).toBe(0.5)
    const thick = box(0, 0, 0, 20, 20, 10)
    const t = refineWhere(thick.positions, thick.indices, all(thick.indices), 2) as RefineResult
    expect(wallFinding(t.positions, t.indices, new Float32Array(t.positions.length / 3).fill(0.5))).toBeNull()
  })

  it('a texture higher than a concave round’s radius raises the round finding; a shallow one does not', () => {
    const tr = trough(1, 70, 40, 4, 41)
    const n = tr.positions.length / 3
    const deep = roundFinding(tr.positions, tr.indices, new Float32Array(n).fill(1.5), { radius: 0.4 })
    expect(deep?.code).toBe('tight-round')
    expect(deep!.worst).toBeGreaterThan(0.8)
    expect(deep!.worst).toBeLessThan(1.25)
    expect(roundFinding(tr.positions, tr.indices, new Float32Array(n).fill(0.3), { radius: 0.4 })).toBeNull()
    // The same round raised against from outside — a convex one — is no
    // fold for an outward texture.
    const flipped = { positions: tr.positions, indices: tr.indices.slice() }
    for (let t = 0; t < flipped.indices.length; t += 3) [flipped.indices[t + 1], flipped.indices[t + 2]] = [flipped.indices[t + 2], flipped.indices[t + 1]]
    expect(roundFinding(flipped.positions, flipped.indices, new Float32Array(n).fill(1.5), { radius: 0.4 })).toBeNull()
  })
})

describe('reduce', () => {
  it('reduces within the tolerance and keeps every locked vertex', async () => {
    const p = plate(21, 21, 0.5)
    const n = p.positions.length / 3
    const locked = new Uint8Array(n)
    for (let v = 0; v < n; v++) if (p.positions[v * 3] > 5) locked[v] = 1
    const out = await reduceBaked(p.positions, p.indices, locked, { tolerance: 0.01 })
    expect(out.report.triangles).toBeLessThan(out.report.trianglesBefore)
    const kept = new Set(out.kept)
    for (let v = 0; v < n; v++) if (locked[v]) expect(kept.has(v)).toBe(true)
    expect(out.report.error).toBeLessThanOrEqual(0.01)
  })
})

describe('bakeTextures', () => {
  it('bakes a cube in one call: closed, nothing turned, nothing found', async () => {
    const c = cube(10)
    const layer = layerOf(sines, { kind: 'triplanar' }, { depth: 0.4 })
    const stages = new Set<string>()
    const out = await bakeTextures(c, [layer], [new Float32Array(8).fill(1)], {
      targetEdge: 0.6, onProgress: (stage) => stages.add(stage),
    })
    expect(out.mesh).not.toBeNull()
    expect(openEdges(out.mesh!.indices)).toBe(0)
    expect(out.report.displace!.flipped).toBe(0)
    expect(out.report.findings).toEqual([])
    expect(out.report.refine!.triangles).toBe(out.mesh!.indices.length / 3)
    expect([...stages]).toEqual(['prepare', 'refine', 'masks', 'check', 'displace', 'verify'])
  })

  it('stops before a run past the budget', async () => {
    const c = cube(10)
    const out = await bakeTextures(c, [layerOf(sines, { kind: 'triplanar' })], [new Float32Array(8).fill(1)], { targetEdge: 0.05, budget: 100_000 })
    expect(out.mesh).toBeNull()
    expect(out.report.stopped!.code).toBe('budget')
    expect(out.report.stopped!.fitEdge).toBeGreaterThan(0.05)
  })

  it('keeps the bed flat and leaves it untextured', async () => {
    const c = cube(10)
    const out = await bakeTextures(c, [layerOf(sines, { kind: 'triplanar' }, { depth: 0.4, direction: 'both' })], [new Float32Array(8).fill(1)], {
      targetEdge: 0.8, bed: { down: [0, 0, -1] }, checks: false, reduce: { toleranceShare: 0.05 },
    })
    const p = out.mesh!.positions
    let lowest = Infinity
    for (let v = 0; v < p.length / 3; v++) lowest = Math.min(lowest, p[v * 3 + 2])
    expect(lowest).toBeGreaterThanOrEqual(-5 - 1e-5)
    expect(out.report.reduce!.triangles).toBeLessThanOrEqual(out.report.refine!.triangles)
    expect(openEdges(out.mesh!.indices)).toBe(0)
  })
})
