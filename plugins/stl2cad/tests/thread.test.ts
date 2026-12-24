// SPDX-License-Identifier: AGPL-3.0-only
// The flanks of a thread: found on parts threaded in the CAD kernel, told
// from what is no thread, and built back into the solid.

import { beforeAll, describe, expect, it } from 'vitest'
import { faceCounts, findFaces } from '../core/faces'
import { helicoidDistance, helicoidNormal, helicoidPoint, onHelicoid, type Helicoid } from '../core/helicoid'
import { buildSolid } from '../core/solid'
import { groove, kernel, stlOf, type Kernel } from './kit'

let k: Kernel
beforeAll(async () => {
  k = await kernel()
}, 120_000)

const flanksOf = (f: ReturnType<typeof findFaces>): Helicoid[] => f.faces.flatMap((x) => (x.surface.kind === 'helix' ? [x.surface.helix] : []))

/** Found, and built: every figure of the thread, and the part's volume. */
function readBack(part: number, lead: number, deflection: number, angle: number) {
  const mesh = stlOf(k, part, deflection, angle)
  const found = findFaces(mesh.positions, mesh.indices)
  const counts = faceCounts(found)
  expect(counts.helix.faces).toBe(2)
  expect(counts.cylinder.faces).toBe(2)
  expect(counts.cone.faces + counts.torus.faces + counts.sphere.faces + counts.freeform.faces).toBe(0)
  const flanks = flanksOf(found)
  for (const h of flanks) {
    expect(h.lead * Math.sign(h.axis[2]) * Math.sign(h.axis[2])).toBeCloseTo(lead, 5)
    expect(Math.abs(h.axis[2])).toBeCloseTo(1, 9)
  }
  // The two flanks of one groove lean opposite ways.
  expect(Math.sign(flanks[0].slope * flanks[0].axis[2])).toBe(-Math.sign(flanks[1].slope * flanks[1].axis[2]))
  const built = buildSolid(k, mesh.positions, mesh.indices, found)
  expect(built.report.why).toBeNull()
  expect(built.report.route).toBe('sewn')
  expect(built.report.valid).toBe(true)
  expect(built.report.solids).toBe(1)
  expect(built.report.faces.bspline).toBe(2)
  expect(Math.abs(built.report.volume / k.getVolume(part) - 1)).toBeLessThan(2e-5)
  k.release(built.shape!)
  return { counts, flanks }
}

describe('a thread’s flanks', () => {
  it('are found on a rod and built back', () => {
    const { counts, flanks } = readBack(k.cut(k.makeCylinder(5, 10), groove(k, 5, 4.08, 10)), 1.5, 0.02, 0.35)
    expect(counts.plane.faces).toBe(2)
    for (const h of flanks) {
      expect(Math.abs(h.slope)).toBeCloseTo((0.656 - 0.125) / 0.92, 4)
      expect(h.r0).toBeCloseTo(4.08, 5)
      expect(h.r1).toBeCloseTo(5, 5)
    }
  }, 60_000)

  it('are found in a tapped hole', () => {
    const block = k.makeBoxFromCorners({ x: -10, y: -10, z: 0 }, { x: 10, y: 10, z: 8 })
    const bored = k.cut(block, k.translate(k.makeCylinder(4.2, 20), 0, 0, -5))
    const { counts } = readBack(k.cut(bored, groove(k, 4.2, 5, 8)), 1.5, 0.02, 0.3)
    expect(counts.plane.faces).toBe(6)
  }, 60_000)

  it('of a left-hand thread have a lead under nought', () => {
    const rod = k.cut(k.makeCylinder(5, 6), groove(k, 5, 4.08, 6))
    readBack(k.mirror(rod, { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }), -1.5, 0.02, 0.3)
  }, 60_000)

  it('are not read into a part without a thread', () => {
    const box = k.makeBoxFromCorners({ x: 0, y: 0, z: 0 }, { x: 30, y: 20, z: 10 })
    const mesh = stlOf(k, k.cut(k.fillet(box, k.getSubShapes(box, 'edge').slice(0, 4), 2), k.translate(k.makeCylinder(4, 20), 15, 10, -5)))
    expect(faceCounts(findFaces(mesh.positions, mesh.indices)).helix.faces).toBe(0)
  })
})

describe('a helicoid', () => {
  const h: Helicoid = { origin: [1, 2, 3], axis: [0, 0.6, 0.8], start: [1, 0, 0], lead: -2, slope: 0.4, r0: 5, r1: 6, t0: 0, t1: 20 }
  it('holds its own points, and a point off along its normal by that much', () => {
    for (const [theta, rho] of [[0.3, 5], [7.1, 5.5], [-12, 6]]) {
      const p = helicoidPoint(h, theta, rho)
      expect(helicoidDistance(h, ...p)).toBeCloseTo(0, 10)
      const at = onHelicoid(h, ...p)
      expect(at.rho).toBeCloseTo(rho, 10)
      expect(at.theta).toBeCloseTo(theta, 10)
      const n = helicoidNormal(h, theta, rho)
      expect(helicoidDistance(h, p[0] + 0.001 * n[0], p[1] + 0.001 * n[1], p[2] + 0.001 * n[2])).toBeCloseTo(0.001, 6)
    }
  })
})
