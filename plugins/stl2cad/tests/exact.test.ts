// SPDX-License-Identifier: AGPL-3.0-only
// The faces of an exact mesh, each of the right kind and size however finely
// it was exported, and what stands in a solid where a face will not be cut
// out on its surface.

import { beforeAll, describe, expect, it } from 'vitest'
import { faceCounts, findFaces, type FaceFinding } from '../core/faces'
import { buildSolid, openEdges } from '../core/solid'
import { kernel, stlOf, type Kernel } from './kit'

let k: Kernel
beforeAll(async () => {
  k = await kernel()
}, 120_000)

const box = (a: [number, number, number], b: [number, number, number]) => k.makeBoxFromCorners({ x: a[0], y: a[1], z: a[2] }, { x: b[0], y: b[1], z: b[2] })
const kindsOf = (found: FaceFinding) => Object.fromEntries(Object.entries(faceCounts(found)).flatMap(([kind, c]) => (c.faces > 0 ? [[kind, c.faces]] : [])))
const radii = (found: FaceFinding) => found.faces.flatMap(({ surface: s }) => (s.kind === 'cylinder' ? [s.cylinder.r] : s.kind === 'sphere' ? [s.sphere.r] : []))

describe('an exact mesh', () => {
  // Where a corner's small facets went into the strips' planes, the strips
  // into freeform faces, and a round came out in pieces.
  it.each([
    [0.5, 0.005, 0.1],
    [0.5, 0.1, 0.5],
    [1, 0.005, 0.1],
    [3, 0.02, 0.25],
    [7, 0.01, 0.5],
    [7, 0.1, 0.5],
    [7, 0.3, 0.6],
  ])('of a box rounded by %f, cut to %f mm and %f rad, has 6 planes, 12 cylinders and 8 balls', (r, deflection, angle) => {
    const plain = box([0, 0, 0], [40, 30, 20])
    const part = k.fillet(plain, k.getSubShapes(plain, 'edge'), r)
    const mesh = stlOf(k, part, deflection, angle)
    const found = findFaces(mesh.positions, mesh.indices)
    expect(kindsOf(found)).toEqual({ plane: 6, cylinder: 12, sphere: 8 })
    for (const got of radii(found)) expect(Math.abs(got - r)).toBeLessThan(1e-4)
    const { report, shape } = buildSolid(k, mesh.positions, mesh.indices, found)
    expect(report).toMatchObject({ ok: true, valid: true, closed: true, solids: 1, facets: 0, kept: [] })
    expect(Math.abs(report.volume / k.getVolume(part) - 1)).toBeLessThan(1e-6)
    expect(openEdges(k, shape!)).toBe(0)
  })

  it('has a fillet round a boss as the ring of a torus', () => {
    const plate = k.fuse(box([-20, -20, -5], [20, 20, 0]), k.makeCylinder(8, 10))
    const foot = k.getSubShapes(k.getSubShapes(plate, 'solid')[0], 'edge').filter((e) => {
      const b = k.getBoundingBox(e)
      return Math.abs(b.zmax) < 1e-3 && Math.abs(b.zmin) < 1e-3 && Math.abs(b.xmax - 8) < 1e-3
    })
    const part = k.fillet(k.getSubShapes(plate, 'solid')[0], foot, 3)
    const mesh = stlOf(k, part)
    const found = findFaces(mesh.positions, mesh.indices)
    expect(kindsOf(found)).toEqual({ plane: 7, cylinder: 1, torus: 1 })
    const { report } = buildSolid(k, mesh.positions, mesh.indices, found)
    expect(report).toMatchObject({ ok: true, valid: true, facets: 0, kept: [] })
    expect(Math.abs(report.volume / k.getVolume(part) - 1)).toBeLessThan(1e-6)
  })

  it('has two rounds that bend one after the other, the strips in one plane between them on both', () => {
    // An S: a quarter round out, then one in, of the same radius.
    const s = k.cut(k.fuse(box([0, 0, 0], [20, 10, 10]), k.cut(box([20, 0, 0], [30, 10, 10]), k.translate(k.makeCylinder(10, 10), 30, 10, 0))), k.translate(k.cut(box([-1, -1, -1], [6, 6, 11]), k.translate(k.makeCylinder(5, 12), 5, 5, -1)), 0, 0, 0))
    const part = k.getSubShapes(s, 'solid')[0]
    const mesh = stlOf(k, part)
    const found = findFaces(mesh.positions, mesh.indices)
    const cylinders = found.faces.flatMap((f) => (f.surface.kind === 'cylinder' ? [f.surface.cylinder.r] : [])).sort((a, b) => a - b)
    expect(cylinders).toHaveLength(2)
    expect(cylinders[0]).toBeCloseTo(5, 4)
    expect(cylinders[1]).toBeCloseTo(10, 4)
    const { report } = buildSolid(k, mesh.positions, mesh.indices, found)
    expect(report.why).toBeNull()
    expect(Math.abs(report.volume / k.getVolume(part) - 1)).toBeLessThan(1e-6)
  })

  it('keeps a web a thousandth of a millimetre thick, as the part has it', () => {
    // A hole that stops just short of the top.
    const part = k.cut(box([-10, -10, 0], [10, 10, 8]), k.translate(k.makeCylinder(3, 20), 0, 0, 7.9989 - 20))
    const mesh = stlOf(k, part)
    const { report, shape } = buildSolid(k, mesh.positions, mesh.indices, findFaces(mesh.positions, mesh.indices))
    expect(report).toMatchObject({ ok: true, valid: true, closed: true, facets: 0, faces: { plane: 7, cylinder: 1 } })
    expect(openEdges(k, shape!)).toBe(0)
    expect(Math.abs(report.volume / k.getVolume(part) - 1)).toBeLessThan(1e-6)
  })
})

describe('a face that cannot be cut out on its surface', () => {
  it('is kept as the mesh has it and named, the rest exact', () => {
    const part = k.cut(box([0, 0, 0], [40, 30, 20]), k.translate(k.makeCylinder(5, 20), 20, 15, 0))
    const mesh = stlOf(k, part)
    const found = findFaces(mesh.positions, mesh.indices)
    const bore = found.faces.find((f) => f.surface.kind === 'cylinder')!
    // Read, wrongly, as lying on a ball.
    bore.surface = { kind: 'sphere', sphere: { cx: 20, cy: 15, cz: 10, r: 5 } }
    const { report } = buildSolid(k, mesh.positions, mesh.indices, found)
    expect(report).toMatchObject({ ok: true, valid: true, closed: true, kept: [bore.id], facets: bore.triangles.length })
    expect(report.faces).toEqual({ plane: 6 + bore.triangles.length })
    expect(Math.abs(report.volume / report.meshVolume - 1)).toBeLessThan(1e-6)
  })

  it('is no reason to build a mesh that runs into itself', () => {
    // Two boxes that share an edge: four triangles meet along it.
    const a = stlOf(k, box([0, 0, 0], [10, 10, 10])), b = stlOf(k, box([10, 10, 0], [20, 20, 10]))
    const positions = new Float32Array([...a.positions, ...b.positions])
    const at = (v: number) => positions.subarray(3 * v, 3 * v + 3).join()
    const first = new Map<string, number>()
    const indices = Uint32Array.from([...a.indices, ...[...b.indices].map((i) => i + a.positions.length / 3)], (i) => {
      if (!first.has(at(i))) first.set(at(i), i)
      return first.get(at(i))!
    })
    const { report, shape } = buildSolid(k, positions, indices, findFaces(positions, indices))
    if (report.ok) {
      // It only touches itself: what it holds is right.
      expect(report).toMatchObject({ valid: true, closed: true, facets: 0 })
      expect(report.volume).toBeCloseTo(2000, 3)
    } else {
      expect(shape).toBeNull()
      expect(report.why).toMatchObject({ key: 'stl2cad.solid.why.edges', params: { n: 1 } })
    }
  })
})
