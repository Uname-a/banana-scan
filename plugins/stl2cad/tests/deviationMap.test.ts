// SPDX-License-Identifier: AGPL-3.0-only
// The deviation between a mesh and the solid built from it, on parts whose
// true shape is known: a mesh written with a stated chord height, a vertex
// moved by a stated amount, a face put on the wrong surface.

import { beforeAll, describe, expect, it } from 'vitest'
import { defaultMapTolerance, deviationOn, mapFigures, mapPlaces, mapRange, solidFacets, solidPoints } from '../core/deviationMap'
import { findFaces } from '../core/faces'
import { buildSolid } from '../core/solid'
import { viewOf } from '../app/compare'
import { farthest, mapOf, readingOf, useCompare, type SideMap } from '../state/compareStore'
import { useStlCad, type BuiltSolid } from '../state/stlCadStore'
import { kernel, stlOf, type Kernel } from './kit'

let k: Kernel
beforeAll(async () => {
  k = await kernel()
}, 120_000)

type Mesh = ReturnType<typeof stlOf>
const solidOf = (mesh: Mesh) => {
  const { report, shape } = buildSolid(k, mesh.positions, mesh.indices, findFaces(mesh.positions, mesh.indices))
  expect(report.why).toBeNull()
  return shape!
}

describe('mesh against solid', () => {
  it('reads nothing at the vertices of a rounded part, and the chord height on its solid', { timeout: 60_000 }, () => {
    const mesh = stlOf(k, k.makeCylinder(20, 30), 0.05, 0.5)
    const facets = solidFacets(k, solidOf(mesh), 50, 200)
    expect(facets.within).toBe(1e-3)
    const onMesh = mapFigures(deviationOn('mesh', mesh, facets), 0.005)
    expect(onMesh.measured).toBe(mesh.positions.length / 3)
    expect(onMesh.withinTolerance).toBe(onMesh.measured)
    expect(Math.max(-onMesh.min, onMesh.max)).toBeLessThan(1.1e-3)
    // The chords of the mesh's circle, by its own number of flats.
    const rim = new Set<string>()
    for (let v = 0; v < mesh.positions.length; v += 3) if (mesh.positions[v + 2] === 0) rim.add(`${mesh.positions[v]},${mesh.positions[v + 1]}`)
    const sag = 20 * (1 - Math.cos(Math.PI / rim.size))
    const points = solidPoints(facets, 50)
    const values = deviationOn('solid', points, mesh)
    // The flat ends stand off the chords at the rim, and nowhere inside it.
    const inner = Array.from(values, (v, i) => (Math.hypot(points.positions[3 * i], points.positions[3 * i + 1]) < 19.5 ? Math.abs(v) : 0))
    expect(inner.filter((_, i) => Math.hypot(points.positions[3 * i], points.positions[3 * i + 1]) < 19.5).length).toBeGreaterThan(1000)
    expect(inner.reduce((a, b) => Math.max(a, b), 0)).toBeLessThan(1e-5)
    const onSolid = mapFigures(values, 0.005)
    expect(sag).toBeGreaterThan(0.01)
    // The mesh lies inside its round: negative, by the chord height.
    expect(-onSolid.min / sag).toBeGreaterThan(0.93)
    expect(-onSolid.min / sag).toBeLessThan(1.02)
    expect(onSolid.max).toBeLessThan(facets.within)
    const { places, found } = mapPlaces(points, values, 0.005)
    expect(found).toBeGreaterThan(0)
    expect(Math.hypot(places[0].at[0], places[0].at[1])).toBeCloseTo(20, 3)
    expect(places[0].normal[0] * places[0].at[0] + places[0].normal[1] * places[0].at[1]).toBeGreaterThan(19.9)
  })

  it('finds a vertex moved off the part, says how far, which way and where', () => {
    const box = k.makeBoxFromCorners({ x: 0, y: 0, z: 0 }, { x: 40, y: 30, z: 20 })
    const mesh = stlOf(k, box)
    const facets = solidFacets(k, solidOf(mesh), 54, 12)
    const flat = deviationOn('mesh', mesh, facets)
    expect(farthest(mapFigures(flat, 0.01))).toBeCloseTo(0, 6)
    const one = mapPlaces(mesh, flat, 0.01)
    expect(one.found).toBe(0)
    expect(one.places).toHaveLength(1)
    // A solid on its mesh is all one colour: the scale is not opened on noise.
    expect(mapRange(flat, 0.01)).toBe(0.01)

    const moved = { positions: mesh.positions.slice(), indices: mesh.indices }
    let corner = -1
    for (let v = 0; v < 8; v++) if (moved.positions[3 * v] === 40 && moved.positions[3 * v + 1] === 30 && moved.positions[3 * v + 2] === 20) corner = v
    moved.positions[3 * corner + 2] = 20.25
    const values = deviationOn('mesh', moved, facets)
    const stats = mapFigures(values, 0.01)
    expect(stats.withinTolerance).toBe(7)
    expect(farthest(stats)).toBeCloseTo(0.25, 5)
    const { places, found } = mapPlaces(moved, values, 0.01)
    expect(found).toBe(1)
    expect(places[0].at).toEqual([40, 30, 20.25])
    expect(places[0].count).toBe(1)
    expect(viewOf(places[0].normal)).toMatch(/^iso/)
    expect(viewOf([0, 0, -1])).toBe('bottom')
    // Moved down the box's own edge, the vertex is on the solid still: only
    // the solid's corner, standing off the mesh, says so.
    moved.positions[3 * corner + 2] = 19.75
    expect(farthest(mapFigures(deviationOn('mesh', moved, facets), 0.01))).toBeCloseTo(0, 6)
    const cut = farthest(mapFigures(deviationOn('solid', solidPoints(facets, 54), moved), 0.01))
    expect(cut).toBeLessThan(-0.2)
    expect(cut).toBeGreaterThanOrEqual(-0.25)
  })

  it('stands for the solid it was measured on, and goes with it', () => {
    const solid = { report: { ok: true }, step: null, mesh: null } as unknown as BuiltSolid
    const map: SideMap = { side: 'mesh', positions: new Float32Array(9), indices: Uint32Array.of(0, 1, 2), normals: null, values: Float32Array.of(0, 0.02, -0.03), within: 1e-3, size: 100, of: solid }
    useStlCad.getState().setSolid(solid)
    useCompare.getState().setMap(map)
    expect(mapOf(useCompare.getState(), solid)).toBe(map)
    const reading = readingOf(map, { tolerance: null, range: null, bands: null })
    expect(reading.tolerance).toBe(defaultMapTolerance(100, 1e-3))
    expect(reading.tolerance).toBe(0.01)
    expect(reading.stats.withinTolerance).toBe(1)
    expect(farthest(reading.stats)).toBeCloseTo(-0.03, 6)
    expect(reading.scale.high).toBe(-reading.scale.low)
    useStlCad.getState().setSolid(null)
    expect(useCompare.getState().maps).toEqual({})
    expect(mapOf(useCompare.getState(), solid)).toBeNull()
  })
})
