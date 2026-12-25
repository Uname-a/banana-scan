// SPDX-License-Identifier: AGPL-3.0-only
// How exactly a file holds its part, read off the mesh; and the edges between
// two faces laid where their surfaces meet.

import { describe, expect, it } from 'vitest'
import type { Vec3 } from '../../../src/core/types'
import { edgePoints, meeting } from '../core/edges'
import { measuredTolerance, roundedOff, roundings } from '../core/precision'
import { surfaceDistance, type Surface } from '../core/surfaces'

const lid: Surface = { kind: 'plane', plane: { nx: 0, ny: 0, nz: 1, d: 5 } }
const bore: Surface = { kind: 'cylinder', cylinder: { px: 0, py: 0, pz: 0, ax: 0, ay: 0, az: 1, r: 4 } }
const onBore = (deg: number, z = 5): Vec3 => [4 * Math.cos((deg * Math.PI) / 180), 4 * Math.sin((deg * Math.PI) / 180), z]

describe('the precision of a file', () => {
  it('is the least at which its flat faces hold together', () => {
    // In pieces that grow until 0.0004, and larger once the chords of a round pass.
    const size = (within: number) => (within < 0.01 ? Math.min(within / 4e-4, 1) * 100 : 160)
    const got = measuredTolerance(1e-5, 0.02, size)
    expect(got).toBeGreaterThan(4e-4)
    expect(got).toBeLessThan(2e-3)
    // A file as exact as single precision is no coarser than that.
    expect(measuredTolerance(1e-5, 0.02, () => 100)).toBe(1e-5)
    // Flat faces that never settle leave it at the most.
    expect(measuredTolerance(1e-5, 0.02, (within) => within)).toBe(0.02)
  })

  it('is seen in coordinates rounded to whole steps, and only in those', () => {
    const rounded = (step: number) => {
      const out: number[] = []
      for (let i = 0; i < 300; i++) for (const v of [12 * Math.cos(i), 9 * Math.sin(i), 0.031 * i]) out.push(step > 0 ? Math.round(v / step) * step : v)
      return Float32Array.from(out)
    }
    const of = (step: number) => {
      const p = rounded(step)
      return roundedOff(p, roundings(p), 0.02)
    }
    expect(of(0)).toBe(0)
    expect(of(0.01)).toBeCloseTo(0.015, 9)
    expect(of(0.002)).toBeCloseTo(0.003, 9)
  })

  it('is measured beside a corner that is no number', () => {
    expect(roundings(Float32Array.of(1, NaN, Infinity, -2))).toEqual(roundings(Float32Array.of(1, 0, 0, -2)))
  })
})

describe('the edge between two faces', () => {
  it('lies on both their surfaces between the mesh’s corners too', () => {
    const along = [0, 30, 60, 90].map((d) => onBore(d))
    const { curves, closed } = edgePoints(lid, bore, along, false, 1e-4)
    expect(closed).toBe(false)
    expect(curves).toHaveLength(1)
    expect(curves[0].length).toBeGreaterThan(along.length)
    for (const p of curves[0]) for (const s of [lid, bore]) expect(surfaceDistance(s, ...p)).toBeLessThan(1e-9)
    // The other face takes it the other way round, through the same points.
    const back = edgePoints(bore, lid, [...along].reverse(), false, 1e-4).curves[0].reverse()
    expect(back).toHaveLength(curves[0].length)
    back.forEach((p, i) => p.forEach((v, c) => expect(v).toBeCloseTo(curves[0][i][c], 9)))
  })

  it('is cut where it bends, and where long chords meet short ones', () => {
    const bend = edgePoints(lid, lid, [[0, 0, 5], [10, 0, 5], [10, 10, 5]], false, 1e-4)
    expect(bend.curves).toHaveLength(2)
    const uneven = edgePoints(lid, bore, [onBore(0), onBore(1), onBore(2), onBore(90)], false, 1e-4)
    expect(uneven.curves.length).toBeGreaterThan(1)
    expect(uneven.curves[0][uneven.curves[0].length - 1]).toEqual(uneven.curves[1][0])
  })

  it('has a corner moved onto the faces that meet there, never far', () => {
    const p = meeting([lid, bore], [4.0004, 0.0003, 5.0002], 0.001)
    for (const s of [lid, bore]) expect(surfaceDistance(s, ...p)).toBeLessThan(1e-9)
    expect(meeting([lid, bore], [4.2, 0, 5], 0.001)).toEqual([4.2, 0, 5])
  })
})
