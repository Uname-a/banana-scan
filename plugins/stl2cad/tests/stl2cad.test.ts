// SPDX-License-Identifier: AGPL-3.0-only
// STL to CAD from end to end, on parts made in the CAD kernel itself: each
// part meshed as a CAD program exports it, the mesh's faces found, and the
// solid built from them compared with the part it came from.

import { beforeAll, describe, expect, it } from 'vitest'
import { weldTriangleSoup } from '../../../src/core/geometry/weld'
import { faceCounts, findFaces } from '../core/faces'
import { buildSolid, type SolidKernel } from '../core/solid'

type Kernel = SolidKernel & {
  fuse(a: number, b: number): number
  cut(a: number, b: number): number
  fillet(solid: number, edges: number[], radius: number): number
  getSubShapes(shape: number, type: 'face' | 'solid' | 'shell' | 'edge'): number[]
}

let k: Kernel

beforeAll(async () => {
  const mod = (await import('occt-wasm')) as unknown as { OcctKernel: { init(): Promise<Kernel> } }
  k = await mod.OcctKernel.init()
}, 120_000)

/** The part as a CAD program writes it to STL: meshed, and welded the way
 *  the app welds a file it opens. */
function stlOf(shape: number, deflection = 0.02, angle = 0.25): { positions: Float32Array; indices: Uint32Array } {
  const m = k.meshShape(shape, { linearDeflection: deflection, angularDeflection: angle })
  const soup = new Float32Array(m.indices.length * 3)
  for (let i = 0; i < m.indices.length; i++) {
    const v = 3 * m.indices[i]
    soup[3 * i] = m.positions[v]
    soup[3 * i + 1] = m.positions[v + 1]
    soup[3 * i + 2] = m.positions[v + 2]
  }
  return weldTriangleSoup(soup)
}

describe('STL to CAD', () => {
  it('reads a box as six planes and builds it back', () => {
    const box = k.makeBoxFromCorners({ x: 0, y: 0, z: 0 }, { x: 40, y: 30, z: 20 })
    const mesh = stlOf(box)
    const found = findFaces(mesh.positions, mesh.indices)
    const counts = faceCounts(found)
    expect(counts.plane.faces).toBe(6)
    expect(found.faces.length).toBe(6)
    const built = buildSolid(k, mesh.positions, mesh.indices, found)
    expect(built.report.why).toBeNull()
    expect(built.report.valid).toBe(true)
    expect(built.report.solids).toBe(1)
    expect(built.report.volume).toBeCloseTo(24000, 3)
    expect(built.report.faces).toEqual({ plane: 6 })
    expect(built.report.route).toBe('sewn')
    k.release(built.shape!)
  })

  it('refuses a solid that is not the mesh’s size', () => {
    const mesh = stlOf(k.makeBoxFromCorners({ x: 0, y: 0, z: 0 }, { x: 40, y: 30, z: 20 }))
    const found = findFaces(mesh.positions, mesh.indices)
    // Its top on a plane that lies clear of it: the cut takes in the space between.
    const top = found.faces.find((f) => f.surface.kind === 'plane' && Math.abs(f.surface.plane.nz * f.surface.plane.d - 20) < 1e-3)!
    top.surface = { kind: 'plane', plane: { nx: 0, ny: 0, nz: 1, d: 28 } }
    const built = buildSolid(k, mesh.positions, mesh.indices, found, { route: 'cut' })
    expect(built.report.ok).toBe(false)
    expect(built.report.why).toMatchObject({ key: 'stl2cad.solid.why.volume' })
    expect(built.shape).toBeNull()
  })

  it('builds the box by cutting the space round it, too', () => {
    const box = k.makeBoxFromCorners({ x: 0, y: 0, z: 0 }, { x: 40, y: 30, z: 20 })
    const mesh = stlOf(box)
    const built = buildSolid(k, mesh.positions, mesh.indices, findFaces(mesh.positions, mesh.indices), { route: 'cut' })
    expect(built.report.why).toBeNull()
    expect(built.report.route).toBe('cut')
    expect(built.report.valid).toBe(true)
    expect(built.report.volume).toBeCloseTo(24000, 3)
    k.release(built.shape!)
    k.release(box)
  })

  it('reads a turned part: planes, cylinders, a cone and a bore', () => {
    const shaft = k.makeCylinder(12, 30)
    const cone = k.transform(k.makeCone(20, 12, 8), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, -8])
    const flange = k.transform(k.makeCylinder(20, 6), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, -14])
    const body = k.fuse(k.fuse(shaft, cone), flange)
    const part = k.cut(body, k.transform(k.makeCylinder(5, 60), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, -30]))
    const exact = k.getVolume(part)
    const mesh = stlOf(part)
    const found = findFaces(mesh.positions, mesh.indices)
    const counts = faceCounts(found)
    expect(counts.cone.faces).toBe(1)
    expect(counts.cylinder.faces).toBe(3)
    expect(counts.plane.faces).toBe(2)
    expect(counts.freeform.faces).toBe(0)
    const built = buildSolid(k, mesh.positions, mesh.indices, found)
    expect(built.report.why).toBeNull()
    expect(built.report.valid).toBe(true)
    expect(built.report.solids).toBe(1)
    expect(built.report.volume / exact).toBeCloseTo(1, 4)
    expect(built.report.route).toBe('sewn')
    k.release(built.shape!)
  })

  it('tells a flat from the fillet it runs into, and the fillets from the corners', () => {
    const box = k.makeBoxFromCorners({ x: 0, y: 0, z: 0 }, { x: 40, y: 30, z: 20 })
    const part = k.fillet(box, k.getSubShapes(box, 'edge'), 4)
    const exact = k.getVolume(part)
    const mesh = stlOf(part)
    const found = findFaces(mesh.positions, mesh.indices)
    const counts = faceCounts(found)
    expect(counts.plane.faces).toBe(6)
    expect(counts.cylinder.faces).toBe(12)
    expect(counts.sphere.faces).toBe(8)
    const built = buildSolid(k, mesh.positions, mesh.indices, found)
    expect(built.report.why).toBeNull()
    expect(built.report.valid).toBe(true)
    expect(built.report.volume / exact).toBeCloseTo(1, 4)
    expect(built.report.route).toBe('sewn')
    k.release(built.shape!)
  })

  it('reads a thin bore drawn as two arcs a hair apart as cylinders, not a ball through its rims', () => {
    const part = k.cut(k.makeBoxFromCorners({ x: -40, y: -25, z: 0 }, { x: 40, y: 25, z: 6 }), k.transform(k.makeCylinder(10, 20), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, -5]))
    const m = k.meshShape(part, { linearDeflection: 0.02, angularDeflection: 0.05 })
    const soup = new Float32Array(m.indices.length * 3)
    for (let i = 0; i < m.indices.length; i++) soup.set(m.positions.subarray(3 * m.indices[i], 3 * m.indices[i] + 3), 3 * i)
    const mesh = weldTriangleSoup(soup)
    for (let v = 0; v < mesh.positions.length; v += 3) if (mesh.positions[v] > 0 && mesh.positions[v] < 11) mesh.positions[v] += 0.003
    const found = findFaces(mesh.positions, mesh.indices)
    const counts = faceCounts(found)
    expect([counts.plane.faces, counts.sphere.faces, counts.torus.faces, counts.cone.faces]).toEqual([6, 0, 0, 0])
    const built = buildSolid(k, mesh.positions, mesh.indices, found)
    expect(built.report.why).toBeNull()
    expect(built.report.route).toBe('sewn')
    expect(built.report.volume / k.getVolume(part)).toBeCloseTo(1, 3)
    k.release(built.shape!)
  })

  it('reads a filleted boss: a torus between the plate and the cylinder', () => {
    const plate = k.makeBoxFromCorners({ x: -30, y: -30, z: -8 }, { x: 30, y: 30, z: 0 })
    const boss = k.makeCylinder(10, 15)
    const body = k.getSubShapes(k.fuse(plate, boss), 'solid')[0]
    // The circular edge where the boss meets the plate.
    const ring = k.getSubShapes(body, 'edge').filter((e) => {
      const c = (k as unknown as { getLinearCenterOfMass(s: number): { x: number; y: number; z: number } }).getLinearCenterOfMass(e)
      return Math.abs(c.z) < 1e-6 && Math.hypot(c.x, c.y) < 1e-6
    })
    const part = k.fillet(body, ring, 3)
    const exact = k.getVolume(part)
    const mesh = stlOf(part)
    const found = findFaces(mesh.positions, mesh.indices)
    const counts = faceCounts(found)
    expect(counts.torus.faces).toBe(1)
    expect(counts.cylinder.faces).toBe(1)
    const built = buildSolid(k, mesh.positions, mesh.indices, found)
    expect(built.report.why).toBeNull()
    expect(built.report.valid).toBe(true)
    expect(built.report.volume / exact).toBeCloseTo(1, 4)
    expect(built.report.route).toBe('sewn')
    k.release(built.shape!)
  })
})
