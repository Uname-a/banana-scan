// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vitest'
import type { Vec3 } from '../../../src/core/types'
import { deviationOn, solidFacets } from '../core/deviationMap'
import { findFaces } from '../core/faces'
import { buildSolid, MAX_FREEFORM_FACETS } from '../core/solid'
import { checkedStep, type StepKernel } from '../core/stepBack'
import { kernel, stlOf, type Kernel } from './kit'

let k: Kernel & StepKernel
beforeAll(async () => {
  k = (await kernel()) as Kernel & StepKernel
})

/** What of a shape lies under a waved spline surface at about 14 up. */
function under(shape: number): number {
  const poles = [0, 1, 2, 3, 4].map((i) => [0, 1, 2, 3, 4].map((j) => ({ x: -25 + 12.5 * i, y: -25 + 12.5 * j, z: 14 + 3 * Math.sin(1.3 * i) * Math.cos(0.9 * j) })))
  const wave = k.nurbsSurface({ degreeU: 3, degreeV: 3, poles, knotsU: [0, 1, 2], knotsV: [0, 1, 2], multiplicitiesU: [4, 1, 4], multiplicitiesV: [4, 1, 4] })
  return k.getSubShapes(k.split(shape, [wave]), 'solid').sort((a, b) => k.getCenterOfMass(a).z - k.getCenterOfMass(b).z)[0]
}
const bored = (shape: number, at: Vec3) => k.cut(shape, k.translate(k.makeCylinder(4, 60), ...at))

describe('a part with a freeform face', () => {
  it.each<[string, () => number, { freeform: number; plane: number; cylinder?: number }]>([
    ['a block', () => under(k.makeBoxFromCorners({ x: -15, y: -10, z: 0 }, { x: 15, y: 10, z: 30 })), { freeform: 1, plane: 5 }],
    ['a rod with a bore, round on both sides of the freeform face', () => bored(under(k.makeCylinder(12, 30)), [0, 0, -10]), { freeform: 1, plane: 1, cylinder: 2 }],
  ])('%s: the face is found whole, kept as its triangles, and the file reads back', (_, make, kinds) => {
    const shape = make()
    const mesh = stlOf(k, shape)
    const found = findFaces(mesh.positions, mesh.indices)
    const got: Record<string, number> = {}
    for (const f of found.faces) got[f.surface.kind] = (got[f.surface.kind] ?? 0) + 1
    expect(got).toEqual(kinds)
    // Every triangle is on the face that lists it.
    found.faces.forEach((f, id) => expect([f.id, f.triangles.every((t) => found.faceOf[t] === id)]).toEqual([id, true]))
    const free = found.faces.find((f) => f.surface.kind === 'freeform')!

    const { report, shape: solid } = buildSolid(k, mesh.positions, mesh.indices, found)
    expect(report).toMatchObject({ ok: true, route: 'sewn', valid: true, closed: true, solids: 1, facets: free.triangles.length })
    expect(report.faces.plane).toBe(kinds.plane + free.triangles.length)
    expect(report.faces.cylinder ?? 0).toBe(kinds.cylinder ?? 0)
    const truth = k.getVolume(shape)
    expect(Math.abs(report.volume / truth - 1)).toBeLessThan(1e-4)
    // The rounds are exact, so the solid is nearer the part than the mesh.
    if (kinds.cylinder) expect(Math.abs(report.volume - truth)).toBeLessThan(Math.abs(report.meshVolume - truth))
    expect(checkedStep(k, solid!, report, 40).check.ok).toBe(true)
    // Every vertex of the mesh is on it.
    const facets = solidFacets(k, solid!, 40, 0.02)
    const off = deviationOn('mesh', mesh, facets).reduce((most, d) => Math.max(most, Math.abs(d)), 0)
    expect(off).toBeLessThan(0.02)
  })

  it('is refused past the most triangles, with how many there are', () => {
    const mesh = stlOf(k, under(k.makeCylinder(12, 30)), 0.1)
    const found = findFaces(mesh.positions, mesh.indices)
    const n = MAX_FREEFORM_FACETS + 1
    const many = { ...found, faces: found.faces.map((f) => (f.surface.kind === 'freeform' ? { ...f, triangles: new Uint32Array(n) } : f)) }
    const { report, shape } = buildSolid(k, mesh.positions, mesh.indices, many)
    expect(shape).toBeNull()
    expect(report.why).toMatchObject({ key: 'stl2cad.solid.why.freeform', params: { n, most: MAX_FREEFORM_FACETS } })
  })
})
