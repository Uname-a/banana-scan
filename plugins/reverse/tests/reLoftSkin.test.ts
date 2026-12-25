// SPDX-License-Identifier: AGPL-3.0-only
// Lofts by numbers (core/loftSkin.ts): ends square to their sections or
// running on from the faces beside, guides, closed on itself, and held
// between sections close together where the kernel's smooth loft folds —
// each a closed solid whose volume and ends are what can be worked out.
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { Vec3 } from '../../../src/core/types'
import { addScaled, cross } from '../../../src/core/vec'
import { curveThrough } from '../core/curveFit'
import { ReKernel } from '../core/kernel'
import type { LoopPiece, Profile } from '../core/kernelTypes'
import { loftedSkin, type SkinLoft } from '../core/loftSkin'
import { sectionsNormal } from '../core/loftFold'
import { pathOf } from './curveScans'

vi.setConfig({ testTimeout: 180_000 })

let k: ReKernel
beforeAll(async () => {
  k = await ReKernel.load()
}, 120_000)

const at = (z: number, x = 0, y = 0): { o: Vec3; u: Vec3; v: Vec3 } => ({ o: [x, y, z], u: [1, 0, 0], v: [0, 1, 0] })
type F = ReturnType<typeof at>
const lift = (f: F, x: number, y: number) => addScaled(addScaled(f.o, f.u, x), f.v, y)
const rect = (f: F, w: number, h: number): Profile => {
  const p = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map(([x, y]) => lift(f, x, y))
  return { outer: p.map((a, i): LoopPiece => ({ kind: 'line', a, b: p[(i + 1) % 4] })), holes: [] }
}
const round = (f: F, r: number): Profile => ({ outer: [{ kind: 'circle', center: f.o, normal: cross(f.u, f.v), radius: r }], holes: [] })
const section = (profile: Profile, f: F, name: string) => ({ profile, normal: cross(f.u, f.v), name })

const solid = (ask: SkinLoft) => {
  const s = loftedSkin(k, ask)
  const v = k.volume(s)
  const fold = k.loftFold(s, { normal: sectionsNormal(ask.sections.map((x) => x.profile)) })
  const back = k.readStepParts(k.exportStep([s]))
  expect(k.isClosedSolid(s)).toBe(true)
  expect(back).toHaveLength(1)
  expect(Math.abs(k.volume(back[0].shape) / v - 1)).toBeLessThan(1e-6)
  return { shape: s, volume: v, fold }
}
/** The radius of a round loft at a height: a cut's area. */
const areaAt = (s: number, z: number) => {
  const r = k.box([-500, -500, z - 0.01], [500, 500, z + 0.01])
  const c = k.commonTracked(s as never, r).shape
  return k.volume(c) / 0.02
}

describe('a loft by numbers', () => {
  it('leaves its ends square to them, by the weight', () => {
    const [a, b] = [at(0), at(40)]
    const sections = [section(round(a, 20), a, 'A'), section(round(b, 10), b, 'B')]
    const free = solid({ sections })
    expect(free.volume).toBeCloseTo((Math.PI * 40 * (400 + 100 + 200)) / 3, 0)
    const square = solid({ sections, start: { way: 'square', weight: 1 }, end: { way: 'square', weight: 1 } })
    // Its radius a cubic from 20 to 10, level at both ends: integrated.
    let v = 0
    for (let i = 0; i < 4000; i++) {
      const f = (i + 0.5) / 4000
      const r = 20 - 10 * (3 * f * f - 2 * f * f * f)
      v += (Math.PI * r * r * 40) / 4000
    }
    expect(square.volume).toBeCloseTo(v, 0)
    expect(solid({ sections, start: { way: 'square', weight: 1.8 }, end: { way: 'square', weight: 1 } }).volume).toBeGreaterThan(square.volume * 1.01)
  })
  it('runs on from the faces beside its start', () => {
    // On from a cone of 30° half angle at radius 20: the skin's way there.
    const [a, b] = [at(0), at(40)]
    const t = Math.tan(Math.PI / 6)
    const tangentAt = (p: Vec3): Vec3 => {
      const l = Math.hypot(p[0], p[1])
      const c = Math.cos(Math.PI / 6)
      return [(-p[0] / l) * t * c, (-p[1] / l) * t * c, c]
    }
    const made = solid({ sections: [section(round(a, 20), a, 'A'), section(round(b, 12), b, 'B')], start: { way: 'tangent', weight: 1, tangentAt } })
    // 0.5 mm up, 0.5·tan 30° in, but for the second order.
    expect(Math.sqrt(areaAt(made.shape, 0.5) / Math.PI)).toBeCloseTo(20 - 0.5 * t, 1)
  })
  it('stretches to its guides between the sections', () => {
    const fs = [at(0), at(50), at(100)]
    const bow = (s: number): LoopPiece[] => [curveThrough([[s * 10, 0, 0], [s * 13, 0, 25], [s * 10, 0, 50], [s * 7, 0, 75], [s * 10, 0, 100]], false)!]
    const made = solid({ sections: fs.map((f, i) => section(rect(f, 20, 6), f, `S${i}`)), guides: [{ path: pathOf(bow(1)), name: 'G' }, { path: pathOf(bow(-1)), name: 'H' }] })
    expect(areaAt(made.shape, 25)).toBeCloseTo(26 * 6, 0)
    expect(areaAt(made.shape, 75)).toBeCloseTo(14 * 6, 0)
    expect(() => loftedSkin(k, { sections: [section(rect(fs[0], 20, 6), fs[0], 'A'), section(rect(fs[2], 30, 6), fs[2], 'B')], guides: [{ path: pathOf(bow(1)), name: 'G' }] })).toThrow(/G goes through B’s plane .* off its outline/)
  })
  it('closes on itself', () => {
    const n = 8
    const sections = Array.from({ length: n }, (_, i) => {
      const a = (i * 2 * Math.PI) / n
      const f: F = { o: [40 * Math.cos(a), 40 * Math.sin(a), 0], u: [Math.cos(a), Math.sin(a), 0], v: [0, 0, 1] }
      return section(rect(f, 10, 6), f, `S${i}`)
    })
    const made = solid({ sections, closed: true })
    // A ring of 60 mm² at 40 mm, its cubic a hair off the circle.
    expect(made.volume / (60 * 2 * Math.PI * 40)).toBeCloseTo(1, 2)
    // Three over one another are no ring: the way back runs through them.
    const over = [0, 20, 40].map((z, i) => section(rect(at(z), 20 - z / 4, 8), at(z), `T${i}`))
    expect(() => loftedSkin(k, { sections: over, closed: true })).toThrow(/after T0 lie on one side of it/)
  })
  it('does not fold between sections close together, held even', () => {
    const w = [40, 40, 24, 24.5, 24]
    const z = [0, 40, 41.5, 80, 120]
    const sections = z.map((h, i) => section({ ...rect(at(h), w[i], 8) }, at(h), `S${i}`))
    const loose = solid({ sections })
    const even = solid({ sections, even: true })
    // Smooth, it swells past them after the step; even, it does not.
    expect(Math.abs(areaAt(loose.shape, 60) - 24.25 * 8)).toBeGreaterThan(5)
    expect(even.fold).toBeNull()
    expect(areaAt(even.shape, 60)).toBeGreaterThan(24 * 8 - 1)
    expect(areaAt(even.shape, 60)).toBeLessThan(24.5 * 8 + 1)
  })
})
