// SPDX-License-Identifier: AGPL-3.0-only
// Mesh Doctor on meshes built with faults of every kind, counted where they
// were put, and repaired back to a closed part of the volume it had.
import { describe, expect, it } from 'vitest'
import { buildMeshGraph } from '../../../src/core/geometry/buildGraph'
import { meshCentroid } from '../../../src/core/geometry/centroid'
import { boxMesh } from '../../../tests/helpers'
import { countsOf, diagnoseMesh, repairMesh, type DefectCounts } from '../core/meshDoctor'
import { lBracket } from './scanLike'

type Mesh = { positions: Float32Array; indices: Uint32Array; vertexCount: number }

/** A closed cube 10 across, 4 × 4 cells a side, wound outward: 1000 mm³. */
function cube(): Mesh {
  const g = buildMeshGraph({ kind: 'soup', positions: boxMesh(10, 4) })
  return { positions: g.positions, indices: g.indices, vertexCount: g.vertexCount }
}

/** A mesh with points and triangles added, and some taken off. */
function edited(g: Mesh, { add = [] as number[], points = [] as number[], drop = [] as number[], replace = new Map<number, number[]>() } = {}): Mesh {
  const positions = new Float32Array(g.positions.length + points.length)
  positions.set(g.positions)
  positions.set(points, g.positions.length)
  const idx: number[] = []
  for (let t = 0; t < g.indices.length / 3; t++) {
    if (drop.includes(t)) continue
    const r = replace.get(t)
    if (r) idx.push(...r)
    else idx.push(g.indices[t * 3], g.indices[t * 3 + 1], g.indices[t * 3 + 2])
  }
  idx.push(...add)
  return { positions, indices: Uint32Array.from(idx), vertexCount: positions.length / 3 }
}

const tri = (g: Mesh, t: number) => [g.indices[t * 3], g.indices[t * 3 + 1], g.indices[t * 3 + 2]]
const at = (g: Mesh, v: number) => [g.positions[v * 3], g.positions[v * 3 + 1], g.positions[v * 3 + 2]]
const sizes = { holePerimeter: 10, pieceSize: 3 }
const none: DefectCounts = {
  nonManifoldEdges: 0,
  nonManifoldVertices: 0,
  duplicateTriangles: 0,
  degenerateTriangles: 0,
  flippedTriangles: 0,
  smallHoles: 0,
  smallPieces: 0,
}
const counts = (g: Mesh) => countsOf(diagnoseMesh(g.positions, g.indices, g.vertexCount, sizes))
const volume = (g: { positions: Float32Array; indices: Uint32Array }) => meshCentroid(g.positions, g.indices)

/** The triangle across edge a → b from the one walking it, by search. */
function walking(g: Mesh, a: number, b: number): number {
  for (let t = 0; t < g.indices.length / 3; t++) {
    const c = tri(g, t)
    for (let k = 0; k < 3; k++) if (c[k] === a && c[(k + 1) % 3] === b) return t
  }
  return -1
}

/** Each triangle turned round. */
const outward = (t: number[]) => t.map((_, i) => t[i - (i % 3) + [0, 2, 1][i % 3]])

/** A tetrahedron wound outward, its first corner at `p`, `s` across. */
function tetra(base: number, p: number[], s: number): { points: number[]; add: number[] } {
  const points = [...p, p[0] + s, p[1], p[2], p[0], p[1] + s, p[2], p[0], p[1], p[2] + s]
  const [a, b, c, d] = [base, base + 1, base + 2, base + 3]
  return { points, add: [a, c, b, a, b, d, a, d, c, b, c, d] }
}

describe('finding faults', () => {
  it('finds none on a clean closed cube, nor on the scan-like bracket but its hole and border', () => {
    expect(counts(cube())).toEqual(none)
    const b = lBracket()
    expect(countsOf(diagnoseMesh(b.positions, b.indices, b.vertexCount, { holePerimeter: 5, pieceSize: 1 }))).toEqual(none)
    // Its hole (8 across, some 27 round) is small under 40.
    const holes = diagnoseMesh(b.positions, b.indices, b.vertexCount, { holePerimeter: 40, pieceSize: 1 }).smallHoles
    expect(holes.count).toBe(1)
    expect(holes.holes[0].perimeter).toBeGreaterThan(25)
    expect(holes.holes[0].centre[0]).toBeCloseTo(0, 0)
  })

  it('counts each kind where it was put, and says where', () => {
    const c = cube()
    const n = c.vertexCount
    // Two duplicates of triangles 0 and 40 (the second turned round): each
    // also gives its three edges a third triangle.
    const [a0, b0, c0] = tri(c, 0)
    const [a1, b1, c1] = tri(c, 40)
    // A fin off an edge of triangle 20: one more non-manifold edge.
    const [f0, f1] = tri(c, 20)
    // A small tetrahedron floating off the cube, and a bow tie: two more
    // tetrahedra sharing a corner, apart from it.
    const speck = tetra(n + 1, [20, 20, 20], 0.5)
    const tieA = tetra(n + 5, [30, 0, 0], 4)
    const tieB = tetra(n + 9, [30, 0, 0], -4)
    // Mirrored, so wound the other way round to face out; its first corner
    // is tieA's.
    tieB.add = outward(tieB.add).map((v) => (v === n + 9 ? n + 5 : v))
    const g = edited(c, {
      points: [5, 12, 5, ...speck.points, ...tieA.points, ...tieB.points],
      add: [a0, b0, c0, a1, c1, b1, f0, f1, n, ...speck.add, ...tieA.add, ...tieB.add],
    })
    const d = diagnoseMesh(g.positions, g.indices, g.vertexCount, sizes)
    expect(countsOf(d)).toMatchObject({ duplicateTriangles: 2, nonManifoldEdges: 7, nonManifoldVertices: 1, smallPieces: 1 })
    expect(Array.from(d.nonManifoldVertices.at)).toEqual([30, 0, 0])
    expect(d.smallPieces.pieces[0].centre).toEqual([20.25, 20.25, 20.25])
    expect(d.smallPieces.pieces[0].triangles).toBe(4)
    expect(d.duplicateTriangles.at.length).toBe(6)
    // The places are capped at the limit, the counts not.
    const capped = diagnoseMesh(g.positions, g.indices, g.vertexCount, sizes, 2)
    expect(capped.nonManifoldEdges.count).toBe(7)
    expect(capped.nonManifoldEdges.at.length).toBe(6)
  })
})

describe('repairing them', () => {
  it('drops duplicates, collapses a needle, flips a T-junction’s sliver, and the cube is closed again', () => {
    const c = cube()
    const n = c.vertexCount
    // A needle pair: a point a billionth along an edge p → q, both triangles
    // on the edge split at it.
    const t1 = 10
    const [p, q, r] = tri(c, t1)
    const t2 = walking(c, q, p)
    const s = tri(c, t2).find((v) => v !== p && v !== q)!
    const [pp, qq] = [at(c, p), at(c, q)]
    const m = pp.map((x, k) => x + (qq[k] - x) * 1e-9)
    // A T-junction elsewhere: the midpoint of edge u → v splits the triangle
    // on one side only, and a sliver (m2, u, v) closes it.
    const t3 = 50
    const [u, v, w] = tri(c, t3)
    const m2 = at(c, u).map((x, k) => (x + at(c, v)[k]) / 2)
    const g = edited(c, {
      points: [...m, ...m2],
      replace: new Map([
        [t1, [p, n, r, n, q, r]],
        [t2, [q, n, s, n, p, s]],
        [t3, [u, n + 1, w, n + 1, v, w]],
      ]),
      add: [n + 1, u, v, ...tri(c, 0), ...tri(c, 0)],
    })
    const before = counts(g)
    expect(before).toMatchObject({ degenerateTriangles: 3, duplicateTriangles: 2 })
    const fixed = repairMesh(g.positions, g.indices, g.vertexCount, { ...sizes, patch: 'curved' })
    expect(fixed.report.before).toEqual(before)
    expect(fixed.report.fixed).toMatchObject({ degenerateTriangles: 3, duplicateTriangles: 2 })
    expect(fixed.report.after).toEqual(none)
    expect(counts({ ...fixed, vertexCount: fixed.positions.length / 3 })).toEqual(none)
    const vol = volume(fixed)
    expect(vol.closed).toBe(true)
    expect(vol.volumeMm3).toBeCloseTo(1000, 3)
    // The scan's vertices keep their places; the needle's point went onto p.
    for (let v0 = 0; v0 < n; v0++) {
      const to = fixed.vertexMap[v0]
      expect(to).toBeGreaterThanOrEqual(0)
      for (let k = 0; k < 3; k++) expect(fixed.positions[to * 3 + k]).toBe(c.positions[v0 * 3 + k])
    }
    expect(fixed.vertexMap[n]).toBe(fixed.vertexMap[p])
  })

  it('turns flipped triangles back, takes a fin and a speck off, splits a bow tie and fills a small hole', () => {
    const c = cube()
    const n = c.vertexCount
    const flip = [3, 4, 70]
    const replace = new Map(flip.map((t) => [t, [tri(c, t)[0], tri(c, t)[2], tri(c, t)[1]]]))
    // A hole: two triangles off; the fin hangs off triangle 20's edge.
    const [f0, f1] = tri(c, 20)
    const speck = tetra(n + 1, [20, 20, 20], 0.5)
    const tieA = tetra(n + 5, [30, 0, 0], 4)
    const tieB = tetra(n + 9, [30, 0, 0], -4)
    // Mirrored, so wound the other way round to face out; its first corner
    // is tieA's.
    tieB.add = outward(tieB.add).map((v) => (v === n + 9 ? n + 5 : v))
    const g = edited(c, {
      points: [5, 12, 5, ...speck.points, ...tieA.points, ...tieB.points],
      replace,
      drop: [90],
      add: [f0, f1, n, ...speck.add, ...tieA.add, ...tieB.add],
    })
    const before = counts(g)
    expect(before).toMatchObject({ flippedTriangles: 3, nonManifoldEdges: 1, nonManifoldVertices: 1, smallPieces: 1, smallHoles: 1 })
    // Only the windings first.
    const turned = repairMesh(g.positions, g.indices, g.vertexCount, { ...sizes, patch: 'curved', kinds: ['flippedTriangles'] })
    expect(turned.report.fixed).toEqual({ flippedTriangles: 3 })
    expect(turned.report.after).toMatchObject({ ...before, flippedTriangles: 0 })
    // Then everything.
    const fixed = repairMesh(g.positions, g.indices, g.vertexCount, { ...sizes, patch: 'curved' })
    expect(fixed.report.fixed).toMatchObject({ flippedTriangles: 3, nonManifoldEdges: 1, nonManifoldVertices: 1, smallPieces: 1, smallHoles: 1 })
    expect(fixed.report.after).toEqual(none)
    // The cube closed (1000) and the two tetrahedra, now apart (2 × 64/6).
    const vol = volume(fixed)
    expect(vol.closed).toBe(true)
    expect(vol.volumeMm3).toBeCloseTo(1000 + (2 * 64) / 6, 3)
  })

  it('refuses when there is nothing of the kinds asked, and never takes every piece', () => {
    const c = cube()
    expect(() => repairMesh(c.positions, c.indices, c.vertexCount, { ...sizes, patch: 'curved' })).toThrow(/none of those/)
    // Every piece under the size: the largest stays, the speck goes.
    const speck = tetra(c.vertexCount, [20, 20, 20], 0.5)
    const g = edited(c, { points: speck.points, add: speck.add })
    const kept = repairMesh(g.positions, g.indices, g.vertexCount, { holePerimeter: 1, pieceSize: 1000, patch: 'curved', kinds: ['smallPieces'] })
    expect(kept.report.fixed).toEqual({ smallPieces: 1 })
    expect(volume(kept).volumeMm3).toBeCloseTo(1000, 3)
    // The cube alone, every piece small: the largest stays, and nothing is
    // left to do.
    expect(() => repairMesh(c.positions, c.indices, c.vertexCount, { holePerimeter: 1, pieceSize: 1000, patch: 'curved', kinds: ['smallPieces'] })).toThrow(/can be repaired/)
  })

  it('mends to none left, so a second repair has nothing to do, where two solids met on an edge', () => {
    // Two cubes side by side, welded where their faces meet — the kind a
    // voxel mesher makes where two cells touch: an edge with four
    // triangles on every one there, and faces doubled back to back.
    const soup = boxMesh(10, 4)
    const both = new Float32Array(soup.length * 2)
    both.set(soup)
    both.set(soup.map((v, i) => (i % 3 === 0 ? v + 10 : v)), soup.length)
    const g = buildMeshGraph({ kind: 'soup', positions: both })
    const r = repairMesh(g.positions, g.indices, g.vertexCount, { ...sizes, holePerimeter: 100, patch: 'tangent' })
    expect(r.report.before.nonManifoldEdges).toBeGreaterThan(0)
    expect(r.report.after).toEqual(none)
    expect(() => repairMesh(r.positions, r.indices, r.positions.length / 3, { ...sizes, holePerimeter: 100, patch: 'tangent' })).toThrow(/none of those/)
    // A rim a patch could only close across a diagonal the scan has
    // already (two tents over a square, a wall on the diagonal): the patch
    // goes the other way, and no edge is left with four triangles.
    const pts = [0, 0, 0, 1, 0, 0.3, 1, 1, 0, 0, 1, 0.3, 0.67, 0.33, 1, 0.33, 0.67, 1]
    const tents = { positions: new Float32Array(pts), indices: Uint32Array.from([0, 1, 4, 1, 2, 4, 2, 0, 4, 2, 3, 5, 3, 0, 5, 0, 2, 5]), vertexCount: 6 }
    const t = repairMesh(tents.positions, tents.indices, 6, { holePerimeter: 10, pieceSize: 0.5, patch: 'curved' })
    expect(t.report.fixed).toEqual({ smallHoles: 1 })
    expect(t.report.after).toEqual(none)
  })

  it('is the same every time', () => {
    const c = cube()
    const g = edited(c, { drop: [5], add: [...tri(c, 7)] })
    const one = repairMesh(g.positions, g.indices, g.vertexCount, { ...sizes, patch: 'tangent' })
    const two = repairMesh(g.positions, g.indices, g.vertexCount, { ...sizes, patch: 'tangent' })
    expect(Array.from(one.indices)).toEqual(Array.from(two.indices))
    expect(Array.from(one.positions)).toEqual(Array.from(two.positions))
  })
})
