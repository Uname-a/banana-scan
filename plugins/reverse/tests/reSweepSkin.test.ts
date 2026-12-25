// SPDX-License-Identifier: AGPL-3.0-only
// Sections swept by numbers (core/sweepSkin.ts): a bar along a spline and
// round a closed curve, twisted, kept its own way, stretched to guides,
// one section become another — each solid closed, its volume the one that
// can be worked out, its section where it should be, and read back from
// STEP; what would fold refused with the place.
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { Vec3 } from '../../../src/core/types'
import { addScaled, dot } from '../../../src/core/vec'
import { curveThrough } from '../core/curveFit'
import { ReKernel } from '../core/kernel'
import type { LoopPiece, Profile, Shape } from '../core/kernelTypes'
import { curveLength, planesAlong } from '../core/pathPlanes'
import { type SkinSweep, sweptSkin } from '../core/sweepSkin'
import { pathOf } from './curveScans'

vi.setConfig({ testTimeout: 180_000 })

let k: ReKernel
beforeAll(async () => {
  k = await ReKernel.load()
}, 120_000)

type Frame = { origin: Vec3; basisU: Vec3; basisV: Vec3; normal: Vec3 }
const lift = (f: Frame, x: number, y: number): Vec3 => addScaled(addScaled(f.origin, f.basisU, x), f.basisV, y)
const polygon = (f: Frame, points: [number, number][]): LoopPiece[] => points.map((p, i) => ({ kind: 'line', a: lift(f, ...p), b: lift(f, ...points[(i + 1) % points.length]) }))
const rect = (f: Frame, w: number, h: number): Profile => ({ outer: polygon(f, [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]]), holes: [] })
const round = (f: Frame, r: number, hole = 0): Profile => ({ outer: [{ kind: 'circle', center: f.origin, normal: f.normal, radius: r }], holes: hole > 0 ? [[{ kind: 'circle', center: f.origin, normal: f.normal, radius: hole }]] : [] })
const through = (points: Vec3[], closed = false): LoopPiece[] => [curveThrough(points, closed)!]
const WAVE = through([[0, 0, 0], [0, 8, 30], [10, 20, 55], [35, 25, 75], [70, 10, 80]])
const start = (path: LoopPiece[]) => planesAlong(pathOf(path), [0])[0]

/** Built, closed, its volume against `volume`, and through STEP and back. */
const solid = (ask: SkinSweep, volume: number, within = 1e-4): Shape => {
  const s = sweptSkin(k, ask)
  const got = k.volume(s)
  const back = k.readStepParts(k.exportStep([s]))
  expect(back).toHaveLength(1)
  expect(k.isClosedSolid(back[0].shape)).toBe(true)
  expect(Math.abs(k.volume(back[0].shape) / got - 1)).toBeLessThan(1e-6)
  expect(k.isClosedSolid(s)).toBe(true)
  expect(Math.abs(got / volume - 1)).toBeLessThan(within)
  return s
}

describe('a section swept along a free curve', () => {
  it('stands square to it all the way, its volume its area times the length', () => {
    const f = start(WAVE)
    const l = curveLength(pathOf(WAVE))
    solid({ path: pathOf(WAVE), sections: [{ profile: rect(f, 6, 4), at: 0, name: 'S' }] }, 24 * l)
    solid({ path: pathOf(WAVE), sections: [{ profile: round(f, 4, 3), at: 0, name: 'S' }] }, Math.PI * 7 * l)
  })
  it('twists, and keeps its own way', () => {
    const f = start(WAVE)
    const l = curveLength(pathOf(WAVE))
    solid({ path: pathOf(WAVE), sections: [{ profile: rect(f, 6, 4), at: 0, name: 'S' }], twistDeg: 180 }, 24 * l)
    const leaning = through([[0, 0, 0], [3, 2, 20], [10, 0, 50]])
    // Kept its own way, it takes the height between its two ends.
    solid({ path: pathOf(leaning), keep: 'parallel', sections: [{ profile: rect(start(leaning), 6, 4), at: 0, name: 'S' }] }, 24 * Math.abs(dot([10, 0, 50], start(leaning).normal)))
    solid({ path: pathOf(WAVE), keep: { up: [1, 0, 0] }, sections: [{ profile: rect(f, 6, 4), at: 0, name: 'S' }] }, 24 * l)
  })
  it('goes round a closed curve and meets itself', () => {
    const ring = through(Array.from({ length: 10 }, (_, i): Vec3 => [40 * Math.cos((i * Math.PI) / 5), 30 * Math.sin((i * Math.PI) / 5), 6 * Math.sin((i * 2 * Math.PI) / 5)]), true)
    const f = start(ring)
    solid({ path: pathOf(ring), sections: [{ profile: rect(f, 6, 4), at: 0, name: 'S' }] }, 24 * curveLength(pathOf(ring)))
  })
  it('becomes the next section, and stretches to its guides', () => {
    const l = 60
    const path: LoopPiece[] = [{ kind: 'line', a: [0, 0, 0], b: [0, 0, l] }]
    const f = start(path)
    const top = { ...f, origin: [0, 0, l] as Vec3 }
    // A square of side a become one of b in a straight run: a pyramid's
    // slice.
    solid({ path: pathOf(path), sections: [{ profile: rect(f, 20, 20), at: 0, name: 'A' }, { profile: rect(top, 10, 10), at: l, name: 'B' }] }, (l / 3) * (400 + 100 + 200))
    // Into a circle: each side goes to its quarter, evenly along both, so
    // the volume is its two ends' and the middle's areas, by Simpson.
    const half = Array.from({ length: 4000 }, (_, i): [number, number] => {
      const u = ((i % 1000) + 0.5) / 500 - 1
      const turn = (Math.floor(i / 1000) * Math.PI) / 2
      const [x, y] = [(10 + 10 * Math.cos((u * Math.PI) / 4)) / 2, (10 * u + 10 * Math.sin((u * Math.PI) / 4)) / 2]
      return [x * Math.cos(turn) - y * Math.sin(turn), x * Math.sin(turn) + y * Math.cos(turn)]
    })
    const middle = half.reduce((a, p, i) => a + (p[0] * half[(i + 1) % 4000][1] - half[(i + 1) % 4000][0] * p[1]) / 2, 0)
    solid({ path: pathOf(path), sections: [{ profile: rect(f, 20, 20), at: 0, name: 'A' }, { profile: round(top, 10), at: l, name: 'B' }] }, (l / 6) * (400 + 4 * middle + 100 * Math.PI))
    const guide = [{ kind: 'line', a: lift(f, 10, 0), b: lift(top, 5, 0) } as LoopPiece]
    solid({ path: pathOf(path), sections: [{ profile: round(f, 10), at: 0, name: 'A' }], guides: [{ path: pathOf(guide), name: 'G' }] }, (Math.PI * l * (100 + 25 + 50)) / 3)
    const other = [{ kind: 'line', a: lift(f, -10, 0), b: lift(top, -5, 0) } as LoopPiece]
    solid({ path: pathOf(path), sections: [{ profile: rect(f, 20, 8), at: 0, name: 'A' }], guides: [{ path: pathOf(guide), name: 'G' }, { path: pathOf(other), name: 'H' }] }, 8 * 15 * l)
  })
  it('refuses what would fold, saying where', () => {
    const tight = through([[0, 0, 0], [0, 0, 20], [5, 0, 24], [10, 0, 20], [10, 0, 0]])
    expect(() => sweptSkin(k, { path: pathOf(tight), sections: [{ profile: round(start(tight), 8), at: 0, name: 'S' }], what: 'Curve 1' })).toThrow(/Curve 1 bends to a radius of .* would fold through itself/)
  })
})
