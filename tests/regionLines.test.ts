// SPDX-License-Identifier: AGPL-3.0-only
// The axis a region is turned about and the way it is pulled, on made-up
// scans with 0.05 mm of noise whose answer is known: within 0.02 mm and 0.1°
// from a third of a turn, with what is said beside it — and, where there is
// no one answer, that it says so.
import { describe, expect, it } from 'vitest'
import { pulledWay } from '../src/core/fit/pulledRegion'
import { turnedAxis } from '../src/core/fit/turnedRegion'
import { buildMeshGraph } from '../src/core/geometry/buildGraph'
import type { Vec3 } from '../src/core/types'
import { addScaled, cross, dot, len, sub } from '../src/core/vec'
import { posed, pulledSheet, round, sheets, straight, turned, turnedSheet, type Sheet } from './regionKit'

const NOISE = 0.05
const SEEDS = [1, 2, 3, 4]
/** The true axis of every scan below, as it was posed. */
const AT = posed([0, 0, 0])
const DIR = turned([0, 0, 1])
const degOff = (d: Vec3) => (Math.asin(Math.min(1, len(cross(d, DIR)))) * 180) / Math.PI
const mmOff = (p: Vec3) => {
  const w = sub(p, AT)
  return len(addScaled(w, DIR, -dot(w, DIR)))
}

type Piece = { at: Sheet; across: number; along: number }
const piece = (at: Sheet, across: number, along: number): Piece => ({ at, across, along })
const scan = (pieces: Piece[], seed: number, noise = NOISE) => {
  const m = sheets(pieces, noise, seed, posed)
  return { g: buildMeshGraph({ positions: m.positions, indices: m.indices } as Parameters<typeof buildMeshGraph>[0]), all: Uint32Array.from({ length: m.positions.length / 3 }, (_, i) => i) }
}
const axisOf = (pieces: Piece[], seed = 1) => {
  const { g, all } = scan(pieces, seed)
  return turnedAxis(g, all)
}
const pullOf = (pieces: Piece[], seed = 1) => {
  const { g, all } = scan(pieces, seed)
  return pulledWay(g, all)
}
const why = (f: ReturnType<typeof axisOf> | ReturnType<typeof pullOf>) => ('why' in f ? f.why : `an answer${f.guess ? ', a guess' : ''}`)

const wall = (turn = 120) => piece(turnedSheet((t) => [20, 30 * t], turn), 80, 60)
const shapes: Record<string, Piece[]> = {
  'a cylinder': [wall()],
  'a waved profile': [piece(turnedSheet((t) => [18 + 3 * Math.sin(6 * t), 30 * t], 120), 80, 60)],
  'a stepped shaft': [piece(turnedSheet((t) => (t < 0.4 ? [12, 25 * t] : t < 0.7 ? [12 + 20 * (t - 0.4), 10] : [18, 10 + 30 * (t - 0.7)]), 120), 80, 70)],
  'a cone': [piece(turnedSheet((t) => [10 + 10 * t, 20 * t], 120), 80, 60)],
  'a wall and the face beside it': [piece(turnedSheet((t) => [20, 10 * t], 120), 80, 25), piece(turnedSheet((t) => [20 - 12 * t, 10], 120), 80, 30)],
  'a wall with a flat that is not of it': [wall(), piece((s, t) => [20 + 8 * s, 10 * t, 12 * s], 30, 30)],
}

describe('the axis a region is turned about', () => {
  for (const [name, pieces] of Object.entries(shapes)) {
    it(`is found from a third of a turn of ${name}`, () => {
      for (const seed of SEEDS) {
        const f = axisOf(pieces, seed)
        if ('why' in f) throw new Error(`${name}, seed ${seed}: ${f.why}`)
        expect(mmOff(f.at), `mm, seed ${seed}`).toBeLessThan(0.02)
        expect(degOff(f.dir), `degrees, seed ${seed}`).toBeLessThan(0.1)
        expect(f.guess).toBe(false)
      }
    })
  }

  it('says how well it is told: the scatter, the share, the turn, and an error that covers the miss', () => {
    const f = axisOf([wall()])
    if ('why' in f) throw new Error(f.why)
    expect(f.spreadMm).toBeGreaterThan(0.04)
    expect(f.spreadMm).toBeLessThan(0.06)
    expect(f.share).toBeGreaterThan(0.95)
    expect(Math.abs(f.turnDeg - 120)).toBeLessThan(5)
    expect(Math.abs(f.length - 30)).toBeLessThan(1)
    // Over the seeds the misses are of the size said: none past four of it.
    const misses = SEEDS.map((seed) => {
      const a = axisOf([wall()], seed)
      if ('why' in a) throw new Error(a.why)
      return degOff(a.dir) / a.errorDeg
    })
    expect(Math.max(...misses)).toBeLessThan(4)
    // A flat that is not of it, a sixth of the points: most of it is left
    // out, and the share says so. Its near edge does lie on a turned shape
    // within the scatter, and counts.
    const stray = axisOf(shapes['a wall with a flat that is not of it'])
    if ('why' in stray) throw new Error(stray.why)
    expect(stray.share).toBeLessThan(0.95)
  })

  it('points as it did before, when told how', () => {
    const { g, all } = scan([wall()], 1)
    for (const like of [DIR, DIR.map((v) => -v) as Vec3]) {
      const f = turnedAxis(g, all, [], like)
      if ('why' in f) throw new Error(f.why)
      expect(dot(f.dir, like)).toBeGreaterThan(0.99)
    }
  })

  it('calls an axis from a little of the turn a guess, and one from less none', () => {
    expect(why(axisOf([piece(turnedSheet((t) => [20, 30 * t], 30), 24, 60)]))).toBe('an answer, a guess')
    expect(why(axisOf([piece(turnedSheet((t) => [200, 30 * t], 10), 70, 60)]))).toBe('shallow')
  })

  it('refuses a flat, a ball, and what is turned about nothing', () => {
    expect(why(axisOf([piece((s, t) => [30 * s, 30 * t, 0], 60, 60)]))).toBe('flat')
    expect(why(axisOf([piece((s, t) => [20 * Math.cos(2 * s) * Math.cos(t), 20 * Math.sin(2 * s) * Math.cos(t), 20 * Math.sin(t)], 80, 50)]))).toBe('ball')
    expect(why(axisOf([piece(pulledSheet((s) => ({ p: [30 * Math.cos(6.283 * s), 18 * Math.sin(6.283 * s)], n: [1, 0] }), 30), 160, 60)]))).toBe('none')
    expect(why(axisOf([piece((s, t) => [s, t, 0], 2, 2)]))).toBe('few')
  })
})

const box = (leanDeg: number, walls: number) => {
  const corners: [number, number][] = [[0, 0], [30, 0], [30, 25], [0, 25], [0, 0]]
  return corners.slice(0, walls).map((c, i) => piece(pulledSheet(straight(c, corners[i + 1]), 20, leanDeg), 60, 40))
}

describe('the way walls are pulled', () => {
  const walls: Record<string, [Piece[], number]> = {
    'three walls that lean': [box(1.5, 3), 1.5],
    'four walls and their floor': [[...box(1, 4), piece((s, t) => [30 * s, 25 * t, 20], 60, 50)], 1],
    'a third of a round that stands straight': [[piece(pulledSheet(round(20, 0, 120), 30), 80, 60)], 0],
    'a third of a round that leans': [[piece(pulledSheet(round(20, 0, 120), 30, 2), 80, 60)], 2],
  }
  for (const [name, [pieces, lean]] of Object.entries(walls)) {
    it(`is found from ${name}`, () => {
      for (const seed of SEEDS) {
        const f = pullOf(pieces, seed)
        if ('why' in f) throw new Error(`${name}, seed ${seed}: ${f.why}`)
        expect(degOff(f.dir), `degrees, seed ${seed}`).toBeLessThan(0.1)
        expect(Math.abs(Math.abs(f.leanDeg) - lean), `lean, seed ${seed}`).toBeLessThan(0.1)
        expect(f.guess).toBe(false)
        expect(f.assumed).toBe(false)
      }
    })
  }

  it('takes two square walls to lean by nothing, and says that it did', () => {
    const f = pullOf(box(0, 2))
    if ('why' in f) throw new Error(f.why)
    expect(degOff(f.dir)).toBeLessThan(0.1)
    expect(f).toMatchObject({ assumed: true, guess: true, leanDeg: 0 })
  })

  it('refuses a flat wall alone, walls that only face each other, and a ball', () => {
    expect(why(pullOf(box(1.5, 1)))).toBe('flat')
    const [a, , c] = box(0, 3)
    expect(why(pullOf([a, c]))).toBe('opposite')
    expect(why(pullOf([piece((s, t) => [20 * Math.cos(2 * s) * Math.cos(t), 20 * Math.sin(2 * s) * Math.cos(t), 20 * Math.sin(t)], 80, 50)]))).toBe('ball')
  })
})
