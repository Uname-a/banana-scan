// SPDX-License-Identifier: AGPL-3.0-only
// A sphere, a cylinder and a cone of typed-in numbers: the geometry a fit
// would have given, moved and scaled with the part, refused where no such
// shape is, and standing wherever a fitted one of its kind does.
import { describe, expect, it } from 'vitest'
import { transformFit } from '../src/core/alignment'
import { isDeviationTarget } from '../src/core/deviation/elementField'
import { rigidFromAxisAngle } from '../src/core/deviation/rigid'
import { evaluateDimension } from '../src/core/dimensions'
import { describeConstruction, evaluateConstruction } from '../src/core/elements/construct'
import { buildStepFile } from '../src/core/exportStep'
import { parseSTEP } from '../src/core/parsers/step'
import { scaleFit, scaleSource } from '../src/core/scanScale'
import { detailWords, formatPrimary } from '../src/core/summary'
import type { ConeFit, CylinderFit, FitData, SphereFit, Vec3 } from '../src/core/types'
import { english } from '../src/i18n'
import { COORDINATE_METHODS, transformSource } from '../src/state/elementModel'
import { openEdgeCount } from './helpers'
import { stepBuffer } from './stepFixtures'

const build = (method: string, params: number[]) => evaluateConstruction(method, [], params, 100)
const bore = build('cylinder-coords', [6.6, 12, 0, 0, 2, 10, 5, -3]) as CylinderFit
const cone = build('cone-coords', [10, 45, 4, 0, 0, -1, 10, 5, 6]) as ConeFit
const ball = build('sphere-coords', [12, 1, 2, 3]) as SphereFit
const RECIPES: [string, number[]][] = [
  ['cylinder-coords', [6.6, 12, 0.6, 0, 0.8, 10, 5, -3]],
  ['cone-coords', [10, 30, 4, 0, 0.6, 0.8, 10, 5, 6]],
  ['sphere-coords', [12, 1, 2, 3]],
]
const near = (a: FitData, b: FitData) => {
  expect(a.kind).toBe(b.kind)
  for (const [k, v] of Object.entries(b)) {
    const got = (a as unknown as Record<string, unknown>)[k]
    if (Array.isArray(v)) v.forEach((x, i) => expect((got as number[])[i]).toBeCloseTo(x, 6))
    else if (typeof v === 'number') expect(got).toBeCloseTo(v, 6)
  }
}

describe('a cylinder, a cone and a sphere of typed-in numbers', () => {
  it('have the geometry their numbers say, measured on nothing', () => {
    expect(bore).toEqual({ kind: 'cylinder', center: [10, 5, -3], axis: [0, 0, 1], radius: 3.3, length: 12, coverage: 360, sigma: 0, usedPoints: 0, regionSize: 0 })
    expect(cone).toMatchObject({ kind: 'cone', axis: [0, 0, -1], halfAngle: 45, radius: 5, length: 4 })
    expect(cone.radius1).toBeCloseTo(3, 9)
    expect(cone.radius2).toBeCloseTo(7, 9)
    expect(ball).toMatchObject({ kind: 'sphere', center: [1, 2, 3], radius: 6 })
    // To its very point is a cone still.
    expect((build('cone-coords', [10, 45, 10, 0, 0, 1, 0, 0, 0]) as ConeFit).radius1).toBeCloseTo(0, 9)
  })

  it('are refused where there is no such shape', () => {
    expect(() => build('cylinder-coords', [0, 12, 0, 0, 1, 0, 0, 0])).toThrow(/diameter must be positive/)
    expect(() => build('cylinder-coords', [6, -1, 0, 0, 1, 0, 0, 0])).toThrow(/length must be positive/)
    expect(() => build('cylinder-coords', [6, 12, 0, 0, 0, 0, 0, 0])).toThrow(/direction/)
    expect(() => build('cylinder-coords', [6, NaN, 0, 0, 1, 0, 0, 0])).toThrow(/Enter the diameter/)
    expect(() => build('cone-coords', [10, 90, 4, 0, 0, 1, 0, 0, 0])).toThrow(/between 0° and 90°/)
    expect(() => build('cone-coords', [10, 45, 10.1, 0, 0, 1, 0, 0, 0])).toThrow(/comes to its point/)
    expect(() => build('sphere-coords', [-1, 0, 0, 0])).toThrow(/diameter must be positive/)
  })

  it('move and scale with the part, by their recipe as by their geometry', () => {
    const m = { ...rigidFromAxisAngle([0.6, 0, 0.8], 0.7), t: Float64Array.from([7, -2, 1]) }
    for (const [method, params] of RECIPES) {
      const fit = build(method, params)
      const source = { type: 'constructed' as const, method, refs: [], params }
      near(build(method, (transformSource(source, m) as { params: number[] }).params), transformFit(fit, m))
      near(build(method, (scaleSource(source, 25.4) as { params: number[] }).params), scaleFit(fit, 25.4))
      expect(COORDINATE_METHODS.has(method)).toBe(true)
    }
  })

  it('are dimensioned, mapped against and written to STEP as a fitted one is', () => {
    expect(evaluateDimension('size-diameter', [bore]).raw).toBeCloseTo(6.6, 9)
    const other = build('cylinder-coords', [6.6, 12, 0, 0, 1, 33, 5, 40])
    expect(evaluateDimension('dist-axis-axis', [bore, other]).raw).toBeCloseTo(23, 9)
    expect(evaluateDimension('dist-point-point', [ball, build('sphere-coords', [2, 1, 2, 13])]).raw).toBeCloseTo(10, 9)
    expect(evaluateDimension('form-cylindricity', [bore]).invalid).toBeDefined()
    for (const f of [bore, ball]) expect(isDeviationTarget(f)).toBe(true)
    const { mesh, info } = parseSTEP(stepBuffer(buildStepFile([{ name: 'Bore', fit: bore }], 'scan.stl', '2026-08-16T12:00:00', 'solids')))
    expect(info.unsound).toBe(false)
    expect(openEdgeCount(mesh.indices!)).toBe(0)
    const seen: Vec3 = [0, 0, 0]
    for (let i = 0; i < mesh.positions.length; i++) seen[i % 3] = Math.max(seen[i % 3], mesh.positions[i])
    expect(seen[0]).toBeCloseTo(13.3, 1)
    expect(seen[2]).toBeCloseTo(3, 6)
  })

  it('say their numbers, and nothing of a σ or an arc they were not measured by', () => {
    expect(formatPrimary(bore)).toBe('Ø 6.600 mm')
    const said = (f: FitData) => detailWords(f).map((w) => (typeof w === 'string' ? w : english(w))).join(' · ')
    for (const f of [bore, cone, ball]) expect(said(f)).not.toMatch(/σ|arc|points/)
    expect(said(bore)).toMatch(/12\.000 mm.*10\.000, 5\.000, -3\.000/)
    const is = (method: string, params: number[]) => english(describeConstruction(method, [], params))
    expect(is('cylinder-coords', [6.6, 12, 0, 0, 1, 10, 5, -3])).toBe('Ø 6.600 mm, length 12.000 mm, axis (0.000, 0.000, 1.000), at (10.000, 5.000, -3.000)')
    expect(is('cone-coords', [10, 45, 4, 0, 0, 1, 0, 0, 6])).toMatch(/half angle 45°/)
    expect(is('sphere-coords', [12, 1, 2, 3])).toBe('Ø 12.000 mm at (1.000, 2.000, 3.000)')
  })
})
