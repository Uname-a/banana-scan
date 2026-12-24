// SPDX-License-Identifier: AGPL-3.0-only
// The slot fit: its residual and refinement on points alone, then the whole
// pipeline from a click on a flat side or a round end, on marked surfaces, and
// what is no slot — a round hole, square ends, an end not seen.
import { describe, expect, it } from 'vitest'
import { fitSlotFromSeed, fitSlotOnSelection } from '../src/core/fit/fitSlotFromSeed'
import { fitSlotClipped, slotEndCoverage, slotNormalSigned, slotOf, slotResidual } from '../src/core/fit/slot'
import { mulberry32 } from '../src/core/fit/ransac'
import { seedOff } from '../src/core/fit/seedOff'
import type { MeshGraph, Slot, SlotFit, Vec3 } from '../src/core/types'
import { gaussian, unit } from './helpers'
import { slotPart, slotVertex, type SlotPart } from './slotKit'

const SETTINGS = { method: 'gaussian', sigma: 3 } as const
const OUT = unit([0.2, -0.3, 0.9])
/** Square to OUT. */
const ALONG = unit([1, 0.4, (-1 * OUT[0] - 0.4 * OUT[1]) / OUT[2]])
const PART: SlotPart = { length: 24, width: 8, depth: 6, mouth: [40, -25, 12], out: OUT, along: ALONG, noise: 0.02 }

const deg = (a: Vec3, b: Vec3) => (Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * 180) / Math.PI

function agrees(fit: SlotFit, p: SlotPart, tol = 0.02, tilt = 0.15): void {
  expect(Math.abs(fit.length - p.length)).toBeLessThan(tol)
  expect(Math.abs(fit.width - p.width)).toBeLessThan(tol)
  expect(deg(fit.axis, p.out)).toBeLessThan(tilt)
  expect(deg(fit.dir, p.along)).toBeLessThan(tilt)
  // The centre stands on the middle line of the slot, down in its depth.
  const d = fit.center.map((c, k) => c - p.mouth[k]) as Vec3
  const down = -(d[0] * p.out[0] + d[1] * p.out[1] + d[2] * p.out[2])
  const off = Math.hypot(...d.map((x, k) => x + down * p.out[k]))
  expect(off).toBeLessThan(tol)
  expect(down).toBeGreaterThan(p.depth / 2 - 0.5)
  expect(down).toBeLessThan(p.depth / 2 + 0.5)
}

describe('the slot', () => {
  const s: Slot = { cx: 1, cy: 2, cz: 3, ax: 0, ay: 0, az: 1, ux: 1, uy: 0, uz: 0, h: 8, r: 4 }
  it('reads a signed distance off its wall, on the flats and round the ends', () => {
    expect(slotResidual(s, 1, 2 + 4, 9)).toBeCloseTo(0, 12)
    expect(slotResidual(s, 5, 2 - 5, -9)).toBeCloseTo(1, 12)
    expect(slotResidual(s, 1 + 12, 2, 3)).toBeCloseTo(0, 12)
    expect(slotResidual(s, 1 - 8 - 3, 2 + 4, 3)).toBeCloseTo(1, 12)
    expect(slotResidual(s, 1, 2, 3)).toBeCloseTo(-4, 12)
    // A slot's own wall faces in, a key's out.
    expect(slotNormalSigned(s, 1, 6, 3, 0, -1, 0)).toBeCloseTo(-1, 12)
    expect(slotNormalSigned(s, 13, 2, 3, 1, 0, 0)).toBeCloseTo(1, 12)
  })

  it('is recovered to the last figure from exact points, all seven numbers of it', () => {
    const rand = mulberry32(3)
    const [a, u] = [OUT, ALONG]
    const v: Vec3 = [a[1] * u[2] - a[2] * u[1], a[2] * u[0] - a[0] * u[2], a[0] * u[1] - a[1] * u[0]]
    const n = 4000
    const make = (noise: number) => {
      const p = new Float32Array(n * 3)
      for (let i = 0; i < n; i++) {
        const t = rand() * (32 + 8 * Math.PI)
        const [x, y, nx, ny] = t < 16 ? [t - 8, -4, 0, -1] : t < 32 ? [t - 24, 4, 0, 1]
          : (() => { const w = (t - 32) / 4, q = w < Math.PI ? w - Math.PI / 2 : w - Math.PI / 2; const c = w < Math.PI ? 8 : -8; return [c + 4 * Math.cos(q), 4 * Math.sin(q), Math.cos(q), Math.sin(q)] })()
        const e = gaussian(rand) * noise, z = (rand() - 0.5) * 6
        for (let k = 0; k < 3; k++) p[i * 3 + k] = [7, -3, 5][k] + (x + e * nx) * u[k] + (y + e * ny) * v[k] + z * a[k]
      }
      return p
    }
    const all = Uint32Array.from({ length: n }, (_, i) => i)
    const tilt = unit([a[0] + 0.05, a[1] - 0.03, a[2]])
    const start: Slot = { cx: 7.4, cy: -3.3, cz: 5.2, ax: tilt[0], ay: tilt[1], az: tilt[2], ux: u[0], uy: u[1], uz: u[2], h: 7.3, r: 4.4 }
    const exact = fitSlotClipped(make(0), all, 3, start)!
    expect(exact.sigma).toBeLessThan(1e-5)
    expect(exact.slot.h).toBeCloseTo(8, 5)
    expect(exact.slot.r).toBeCloseTo(4, 5)
    const noisy = fitSlotClipped(make(0.05), all, 3, start)!
    expect(Math.abs(noisy.slot.h - 8)).toBeLessThan(0.01)
    expect(Math.abs(noisy.slot.r - 4)).toBeLessThan(0.005)
    expect(noisy.sigma).toBeGreaterThan(0.045)
    expect(noisy.sigma).toBeLessThan(0.055)
  })
})

describe('a slot from a click', () => {
  const graph = slotPart(PART)
  const at = (a: number, b: number, down: number, g: MeshGraph = graph, p: SlotPart = PART) => slotVertex(g, p, a, b, down)

  it('is found from a flat side, from a round end and from its other wall, the same each time', () => {
    const fits = [at(2, 4, 3), at(12, 0, 2), at(-5, -4, 4), at(-8 - 2.8, 2.8, 3)].map((v) => fitSlotFromSeed(graph, [v], SETTINGS))
    for (const f of fits) {
      agrees(f, PART)
      expect(Math.min(...f.endCoverage)).toBeGreaterThan(170)
      expect(f.sigma).toBeLessThan(0.025)
      expect(f.length).toBeCloseTo(fits[0].length, 3)
      // The two directions stand square and point one agreed way.
      expect(f.axis[0] * f.dir[0] + f.axis[1] * f.dir[1] + f.axis[2] * f.dir[2]).toBeCloseTo(0, 9)
      expect(f.axis[2]).toBeGreaterThan(0)
      expect(f.dir[0]).toBeGreaterThan(0)
    }
    // Neither the floor nor the face round the mouth is in it.
    const s = slotOf(fits[0])
    for (const v of fits[0].region) expect(Math.abs(slotResidual(s, graph.positions[v * 3], graph.positions[v * 3 + 1], graph.positions[v * 3 + 2]))).toBeLessThan(0.15)
  })

  it('takes a key of the shape as well, and a squat slot, and a long narrow one', () => {
    for (const p of [
      { ...PART, key: true },
      { ...PART, length: 9, width: 8 },
      { ...PART, length: 60, width: 3, depth: 4, step: 0.25, noise: 0.01 },
      { ...PART, length: 14, width: 10, depth: 1.6, noise: 0.01 },
    ] satisfies SlotPart[]) {
      const g = slotPart(p)
      agrees(fitSlotFromSeed(g, [at(0, p.width / 2, p.depth / 2, g, p)], SETTINGS), p, 0.03, 0.4)
    }
  })

  it('finds a slot whose flat side alone fills the first patches', () => {
    const p: SlotPart = { ...PART, length: 90, width: 10, depth: 12, step: 0.25 }
    const g = slotPart(p)
    agrees(fitSlotFromSeed(g, [at(0, 5, 6, g, p)], SETTINGS), p)
  })

  it('gives the same slot from its marked wall, and its place on a click off it', () => {
    const f = fitSlotFromSeed(graph, [at(2, 4, 3)], SETTINGS)
    const marked = fitSlotOnSelection(graph, f.region, SETTINGS)
    expect(marked.length).toBeCloseTo(f.length, 6)
    expect(marked.width).toBeCloseTo(f.width, 6)
    const end = f.length / 2
    const off = seedOff(f, f.center.map((c, k) => c + (end + 1) * f.dir[k]) as Vec3, f.dir)!
    expect(off.offMm).toBeCloseTo(1, 6)
    expect(off.deg).toBeCloseTo(0, 3)
    expect(seedOff(f, f.center, f.dir)).toBeNull()
  })

  it('keeps to a guide: its side, the size of its ends and its box', () => {
    const v = at(2, 4, 3)
    agrees(fitSlotFromSeed(graph, [v], SETTINGS, undefined, { side: 'inside', radius: { min: 3.5, max: 4.5 }, axis: OUT }), PART)
    expect(() => fitSlotFromSeed(graph, [v], SETTINGS, undefined, { side: 'outside' })).toThrow(/slot/)
    expect(() => fitSlotFromSeed(graph, [v], SETTINGS, undefined, { radius: { max: 3 } })).toThrow(/slot/)
  })
})

describe('what is no slot', () => {
  const fail = (p: SlotPart, a: number, b: number) => {
    const g = slotPart(p)
    return () => fitSlotFromSeed(g, [slotVertex(g, p, a, b, p.depth / 2)], SETTINGS)
  }
  it('says a round hole is one', () => {
    expect(fail({ ...PART, length: 8.02, width: 8 }, 0, 4)).toThrow(/round hole/)
  })
  it('gives no length to square ends, or to an end that is not there', () => {
    expect(fail({ ...PART, square: true }, 0, 4)).toThrow(/slot/)
    expect(fail({ ...PART, round: 0.45 }, 0, -4)).toThrow(/round ends/)
  })
  it('refuses a click on the face round it', () => {
    expect(fail(PART, 0, 7.5)).toThrow(/slot/)
  })
  it('says how much of the ends it saw', () => {
    const g = slotPart({ ...PART, noise: 0 })
    const s: Slot = { cx: 40, cy: -25, cz: 12, ax: OUT[0], ay: OUT[1], az: OUT[2], ux: ALONG[0], uy: ALONG[1], uz: ALONG[2], h: 8, r: 4 }
    const half: number[] = []
    for (let v = 0; v < g.vertexCount; v++) {
      const d = [0, 1, 2].map((k) => g.positions[v * 3 + k] - PART.mouth[k])
      // Without the last 60° of the far end.
      const a = d[0] * ALONG[0] + d[1] * ALONG[1] + d[2] * ALONG[2]
      const y = [OUT[1] * ALONG[2] - OUT[2] * ALONG[1], OUT[2] * ALONG[0] - OUT[0] * ALONG[2], OUT[0] * ALONG[1] - OUT[1] * ALONG[0]]
      const b = d[0] * y[0] + d[1] * y[1] + d[2] * y[2]
      if (a > 8 && Math.atan2(b, a - 8) > Math.PI / 6) continue
      half.push(v)
    }
    const [near, far] = slotEndCoverage(s, g.positions, half)
    expect(near).toBeGreaterThan(175)
    expect(far).toBeGreaterThan(110)
    expect(far).toBeLessThan(135)
  })
})
