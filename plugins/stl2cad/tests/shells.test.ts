// SPDX-License-Identifier: AGPL-3.0-only
// Meshes of more than one shell, or of a bad one: which are bodies, which
// hollows, and which no solid is made of.

import { beforeAll, describe, expect, it } from 'vitest'
import { findFaces } from '../core/faces'
import { buildSolid } from '../core/solid'
import { checkedStep, type StepKernel } from '../core/stepBack'
import { kernel, stlOf, type Kernel } from './kit'

type Mesh = { positions: Float32Array; indices: Uint32Array }
let k: Kernel & StepKernel
beforeAll(async () => {
  k = (await kernel()) as Kernel & StepKernel
}, 120_000)

const cube = (size: number, at = 0): Mesh => {
  const m = stlOf(k, k.makeBoxFromCorners({ x: 0, y: 0, z: 0 }, { x: size, y: size, z: size }))
  return { positions: m.positions.map((v) => v + at), indices: m.indices }
}
const flipped = (m: Mesh): Mesh => ({ positions: m.positions, indices: m.indices.map((_, i) => m.indices[i - (i % 3) + [0, 2, 1][i % 3]]) })
function join(...meshes: Mesh[]): Mesh {
  const positions = new Float32Array(meshes.reduce((n, m) => n + m.positions.length, 0))
  const indices: number[] = []
  let at = 0
  for (const m of meshes) {
    positions.set(m.positions, at)
    for (const i of m.indices) indices.push(i + at / 3)
    at += m.positions.length
  }
  return { positions, indices: Uint32Array.from(indices) }
}
const built = ({ positions, indices }: Mesh) => buildSolid(k, positions, indices, findFaces(positions, indices))

it('a mesh with a corner that is no number is refused at once', () => {
  const m = cube(10)
  m.positions[4] = NaN
  expect(() => findFaces(m.positions, m.indices)).toThrow(/not numbers/)
})

describe('the shells of a mesh', () => {
  it.each<[string, () => Mesh, number, number]>([
    ['two bodies apart', () => join(cube(10), cube(5, 50)), 2, 1125],
    ['two, one of them wound inside out', () => join(cube(10), flipped(cube(5, 50))), 2, 1125],
    ['one wound inside out', () => flipped(cube(10)), 1, 1000],
    ['a hollow', () => join(cube(20), flipped(cube(10, 5))), 1, 7000],
    ['a body loose in a hollow', () => join(cube(30), flipped(cube(20, 5)), cube(10, 8)), 2, 20000],
  ])('%s: built, and the file reads back', (_, make, solids, volume) => {
    const { report, shape } = built(make())
    expect(report.why).toBeNull()
    expect(report).toMatchObject({ ok: true, valid: true, closed: true, solids, facets: 0 })
    expect(report.volume).toBeCloseTo(volume, 4)
    expect(report.meshVolume).toBeCloseTo(volume, 1)
    expect(checkedStep(k, shape!, report).check.ok).toBe(true)
  })

  it.each<[string, () => Mesh, string]>([
    ['one in another, wound the same way', () => join(cube(20), cube(10, 5)), 'overlap'],
    ['two that run through each other', () => join(cube(10), cube(10, 5)), 'overlap'],
    ['one that runs through itself', () => {
      // A U whose one leg is moved through the other.
      const u = stlOf(k, k.cut(k.makeBoxFromCorners({ x: 0, y: 0, z: 0 }, { x: 40, y: 20, z: 10 }), k.makeBoxFromCorners({ x: 5, y: 5, z: -1 }, { x: 35, y: 21, z: 11 })))
      return { positions: u.positions.map((v, i) => (i % 3 === 0 && v > 34 ? v - 37 : v)), indices: u.indices }
    }, 'overlap'],
    ['a sheet with a back', () => ({ positions: Float32Array.of(0, 0, 0, 9, 0, 0, 0, 9, 0, 9, 9, 0), indices: Uint32Array.of(0, 1, 2, 1, 3, 2, 0, 2, 1, 1, 2, 3) }), 'sheet'],
  ])('%s: no solid, and it says so', (_, make, why) => {
    const { report, shape } = built(make())
    expect([report.ok, shape]).toEqual([false, null])
    expect(report.why?.key).toBe(`stl2cad.solid.why.${why}`)
  })
})
