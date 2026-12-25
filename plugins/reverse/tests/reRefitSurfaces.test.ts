// SPDX-License-Identifier: AGPL-3.0-only
// The numbers of a refit alone (core/refitSurfaces.ts): what two faces were
// meant to be to each other kept where the points are off it by less than
// they say, and let go where they are off it by more.
import { describe, expect, it } from 'vitest'
import { mulberry32 } from '../../../src/core/fit/ransac'
import type { Vec3 } from '../../../src/core/types'
import { gaussian } from '../../../tests/helpers'
import { angleTo, fitSurf, type RefitFace, refitSurfaces, type Surf } from '../core/refitSurfaces'
import { DEG } from './refitPart'

const TOLERANCE = { mm: 0.05, deg: 0.1 }
const ALL = { dir: true, place: true, r: false, half: false }
const ROUND = { ...ALL, r: true }

/** Points on a level plane tipped about Y, `noise` off it. */
const level = (z: number, tip: number, seed: number, noise = 0.02): Float64Array => {
  const next = mulberry32(seed)
  const out: number[] = []
  for (let x = -20; x <= 20; x += 2) for (let y = -15; y <= 15; y += 2) out.push(x, y, z + x * Math.tan(tip * DEG) + noise * gaussian(next))
  return Float64Array.from(out)
}
/** Points round an upright cylinder. */
const pin = (x: number, r: number, z: number, seed: number, noise = 0.02): Float64Array => {
  const next = mulberry32(seed)
  const out: number[] = []
  for (let h = 0; h <= 12; h += 1) for (let a = 0; a < 48; a++) {
    const q = r + noise * gaussian(next)
    out.push(x + q * Math.cos((a * Math.PI) / 24), q * Math.sin((a * Math.PI) / 24), z + h)
  }
  return Float64Array.from(out)
}
const plane = (z: number, up: 1 | -1): Surf => ({ kind: 'plane', at: [0, 0, z], dir: [0, 0, up] })
const tube = (z: number, r: number): Surf => ({ kind: 'cylinder', at: [0, 0, z], dir: [0, 0, 1], r })
const face = (cad: Surf, points: Float64Array, free: RefitFace['free']): RefitFace => ({ cad, hollow: false, points, free })

describe('surfaces refitted', () => {
  it('keeps two faces parallel that the scan has within the tolerance, and lets go of two it has not', () => {
    const faces = (tip: number) => [face(plane(10, 1), level(10.3, 0, 1), ALL), face(plane(0, -1), level(-0.2, tip, 2), ALL)]
    const near = refitSurfaces(faces(0.03), TOLERANCE)
    const dirs = near.surfs.map((s) => (s as { dir: Vec3 }).dir)
    expect(angleTo(dirs[0], dirs[1])).toBeLessThan(1e-9)
    expect(near.relations).toEqual([expect.objectContaining({ kind: 'parallel', kept: true })])
    const far = refitSurfaces(faces(0.5), TOLERANCE)
    expect(angleTo((far.surfs[0] as { dir: Vec3 }).dir, (far.surfs[1] as { dir: Vec3 }).dir)).toBeCloseTo(0.5, 1)
    expect(far.relations).toEqual([expect.objectContaining({ kind: 'parallel', kept: false })])
    expect(far.relations[0].off).toBeCloseTo(0.5, 1)
  })

  it('keeps two pins on one axis and of one size, or not, each by itself', () => {
    const pair = (x: number, r: number) => refitSurfaces([face(tube(0, 5), pin(0.3, 5.1, 0, 3), ROUND), face(tube(20, 5), pin(0.3 + x, 5.1 + r, 20, 4), ROUND)], TOLERANCE)
    const of = (r: ReturnType<typeof pair>, kind: string) => r.relations.filter((x) => x.kind === kind).map((x) => x.kept)
    const same = pair(0.01, 0.01)
    expect(of(same, 'same axis')).toEqual([true])
    expect(of(same, 'same radius')).toEqual([true])
    expect((same.surfs[0] as { r: number }).r).toBe((same.surfs[1] as { r: number }).r)
    const beside = pair(0.4, 0.01)
    expect(of(beside, 'same axis')).toEqual([false])
    expect(of(beside, 'same radius')).toEqual([true])
    const larger = pair(0.01, 0.3)
    expect(of(larger, 'same axis')).toEqual([true])
    expect(of(larger, 'same radius')).toEqual([false])
    expect((larger.surfs[1] as { r: number }).r).toBeCloseTo(5.4, 2)
  })

  it('fits a face by no fewer than a dozen points, and past ones that are not its own', () => {
    expect(fitSurf(plane(0, 1), [0, 0, 0, 1, 0, 0, 0, 1, 0], ALL)).toBeNull()
    // A tenth of the points a neighbour's, 1.5 mm above.
    const points = level(0.2, 0, 5)
    for (let i = 0; i < points.length / 3; i += 10) points[3 * i + 2] += 1.5
    const fit = fitSurf(plane(0, 1), points, ALL)!
    expect((fit.surf as { at: Vec3 }).at[2]).toBeCloseTo(0.2, 2)
    expect(fit.share).toBeLessThan(0.95)
  })
})
