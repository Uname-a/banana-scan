// SPDX-License-Identifier: AGPL-3.0-only
// The mesh's openings closed before the faces are found: parts whose shape is
// known, with triangles taken out of their mesh.

import { beforeAll, describe, expect, it } from 'vitest'
import { rigidFromAxisAngle } from '../../../src/core/deviation/rigid'
import { closedShells } from '../../../src/core/geometry/closedShells'
import { faceCounts, findFaces } from '../core/faces'
import { closeOpenings, movedClosing } from '../core/openings'
import { buildSolid } from '../core/solid'
import { kernel, stlOf, type Kernel } from './kit'

let k: Kernel
beforeAll(async () => {
  k = await kernel()
}, 120_000)

type Mesh = ReturnType<typeof stlOf>
type Place = [number, number, number]

/** The mesh without the triangles whose middle is taken. */
function without(mesh: Mesh, taken: (middle: Place) => boolean): Mesh {
  const { positions: p, indices: i } = mesh
  const kept: number[] = []
  for (let t = 0; t < i.length; t += 3) {
    const middle = [0, 1, 2].map((c) => (p[3 * i[t] + c] + p[3 * i[t + 1] + c] + p[3 * i[t + 2] + c]) / 3) as Place
    if (!taken(middle)) kept.push(i[t], i[t + 1], i[t + 2])
  }
  return { positions: p, indices: Uint32Array.from(kept) }
}
const shut = (mesh: Mesh, patches: Uint32Array): Mesh => ({ positions: mesh.positions, indices: Uint32Array.from([...mesh.indices, ...patches]) })
const isClosed = (m: Mesh) => closedShells(m.positions, m.indices).count === m.indices.length / 3

/** The solid of the mesh closed again, against the part it was cut from. */
function solidOf(mesh: Mesh, shape: number) {
  const found = findFaces(mesh.positions, mesh.indices)
  const { report } = buildSolid(k, mesh.positions, mesh.indices, found)
  expect(report.why).toBeNull()
  expect(Math.abs(report.volume / k.getVolume(shape) - 1)).toBeLessThan(1e-5)
  return faceCounts(found)
}

describe('closing the openings', () => {
  it('closes a flat face that is missing, whatever its size, and a ring as a ring', { timeout: 60_000 }, () => {
    const tube = k.cut(k.makeCylinder(20, 30), k.makeCylinder(12, 30))
    const whole = stlOf(k, tube)
    const mesh = without(whole, ([, , z]) => z > 29.99)
    const { patches, closed, left, stray } = closeOpenings(mesh.positions, mesh.indices)
    expect(left).toEqual([])
    expect(stray).toBe(0)
    expect(closed.map((o) => [Math.round(o.across), o.flat])).toEqual([
      [40, true],
      [24, true],
    ])
    expect(closed[0].facing[2]).toBeCloseTo(1, 6)
    const turned = movedClosing({ patches, closed, left, stray, size: 1 }, rigidFromAxisAngle([1, 0, 0], Math.PI / 2)).closed[0]
    expect(turned.facing[1]).toBeCloseTo(-1, 6)
    expect(turned.centre[1]).toBeCloseTo(-30, 4)
    const back = shut(mesh, patches)
    expect(isClosed(back)).toBe(true)
    expect(back.indices.length).toBe(whole.indices.length)
    const counts = solidOf(back, tube)
    expect([counts.plane.faces, counts.cylinder.faces]).toEqual([2, 2])
    // The mesh given is as it was.
    expect(mesh.indices.length).toBe(whole.indices.length - patches.length)
  })

  it('closes two flat faces missing at two ends, each on its own', { timeout: 60_000 }, () => {
    const box = k.makeBoxFromCorners({ x: 0, y: 0, z: 0 }, { x: 40, y: 30, z: 20 })
    const mesh = without(stlOf(k, box), ([x, , z]) => z > 19.99 || x < 0.01)
    // The two faces share an edge: one rim runs round both, and is not flat.
    const one = closeOpenings(mesh.positions, mesh.indices)
    expect(one.closed).toEqual([])
    expect(one.left).toHaveLength(1)
    expect(one.patches.length).toBe(0)
    const apart = without(stlOf(k, box), ([, , z]) => z > 19.99 || z < 0.01)
    const both = closeOpenings(apart.positions, apart.indices)
    expect(both.closed).toHaveLength(2)
    solidOf(shut(apart, both.patches), box)
  })

  it('closes a strip missing from a round so that it is on the round again', { timeout: 60_000 }, () => {
    const rod = k.makeCylinder(10, 30)
    const whole = stlOf(k, rod)
    // Two of its strips, side by side: 30 long, so more than small.
    const mesh = without(whole, ([x, y, z]) => z > 0.01 && z < 29.99 && x > 0 && y > 0 && Math.atan2(y, x) < 0.45)
    expect(mesh.indices.length).toBeLessThan(whole.indices.length)
    expect(closeOpenings(mesh.positions, mesh.indices).left).toHaveLength(1)
    const { patches, closed, left } = closeOpenings(mesh.positions, mesh.indices, { size: 40 })
    expect(left).toEqual([])
    expect(closed[0].flat).toBe(false)
    const back = shut(mesh, patches)
    expect(isClosed(back)).toBe(true)
    expect(solidOf(back, rod).cylinder.faces).toBe(1)
  })

  it('closes a small opening in a ball, and leaves a large one', { timeout: 60_000 }, () => {
    const ball = k.makeSphere(15)
    const whole = stlOf(k, ball, 0.02, 0.2)
    const cap = (deg: number) => without(whole, ([x, y, z]) => x / Math.hypot(x, y, z) > Math.cos((deg * Math.PI) / 180))
    const small = cap(4)
    const { patches, closed, size } = closeOpenings(small.positions, small.indices, { size: 5 })
    expect(size).toBe(5)
    expect(closed).toHaveLength(1)
    expect(isClosed(shut(small, patches))).toBe(true)
    const large = closeOpenings(cap(30).positions, cap(30).indices)
    expect(large.left).toHaveLength(1)
    expect(large.left[0].across).toBeGreaterThan(large.size)
  })

  it('finds nothing to close on a mesh that is closed', () => {
    const box = stlOf(k, k.makeBoxFromCorners({ x: 0, y: 0, z: 0 }, { x: 4, y: 3, z: 2 }))
    expect(closeOpenings(box.positions, box.indices)).toMatchObject({ closed: [], left: [], stray: 0 })
  })
})
