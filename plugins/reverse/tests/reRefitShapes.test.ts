// SPDX-License-Identifier: AGPL-3.0-only
// Shapes a refit broke at, or answered wrongly for (core/refitBody.ts,
// core/kernelRefit.ts, core/refitCorners.ts): what is told of a face held to
// the body that stands and to the part the scan is of.
import { describe, expect, it, vi } from 'vitest'
import type { Vec3 } from '../../../src/core/types'
import { addScaled, dot, len, sub } from '../../../src/core/vec'
import type { NominalSurface } from '../../../src/core/deviation/surface'
import { arcPiece, ReKernel, type LoopPiece, type Shape, type Tracked } from '../core/kernel'
import { KernelError } from '../core/kernelOps'
import { sameSurface } from '../core/kernelMath'
import { insidePoints, surfOf } from '../core/kernelRefit'
import type { OcctLike } from '../core/occtTypes'
import { REFIT_COVER_PCT, REFIT_TOLERANCE, type RefitAsk, type RefitMade } from '../core/refitBody'
import { angleTo, directionOf, type Surf } from '../core/refitSurfaces'
import { scanOf } from './refitPart'

vi.setConfig({ testTimeout: 180_000 })
const kernelPromise = ReKernel.load()
const occtOf = (k: ReKernel) => (k as unknown as { occt: OcctLike }).occt
const up: Vec3 = [0, 0, 1]

/** As the builder takes faces off (build.ts, withoutFaces): refused where
 *  they do not come off. */
const without = (k: ReKernel) => (from: Shape, hashes: readonly number[]): Tracked => {
  const before = k.faces(from)
  const shape = k.deleteFaces(from, hashes)
  const after = k.faces(shape)
  if (after.some((f) => hashes.includes(f.hash)) || !(k.volume(shape) > 0)) {
    k.release(shape)
    throw new KernelError('the faces do not come off.')
  }
  const history = new Map<number, number[]>()
  for (const f of before) {
    if (hashes.includes(f.hash) || after.some((x) => x.hash === f.hash)) continue
    const now = sameSurface(f, after)
    if (now) history.set(f.hash, [now.hash])
  }
  return { shape, history }
}

const refit = (k: ReKernel, cad: Shape, scan: NominalSurface, more: Partial<RefitAsk> = {}): RefitMade => {
  const names = new Map(k.faces(cad).map((f) => [f.hash, `the ${f.kind} at (${f.centroid.map((x) => x.toFixed(0)).join(', ')})`]))
  return k.refitTracked(cad, { holds: new Map(), rest: 'tight', tolerance: REFIT_TOLERANCE, coverPct: REFIT_COVER_PCT, scan, without: without(k), named: (h) => names.get(h) ?? `face ${h}`, ...more })
}

const cylinder = (k: ReKernel, at: Vec3, dir: Vec3, r: number, h: number) => k.extrude(k.face({ outer: [{ kind: 'circle', center: at, normal: dir, radius: r }], holes: [] }), dir, 0, h)
const line = (a: Vec3, b: Vec3): LoopPiece => ({ kind: 'line', a, b })
const turned = (k: ReKernel, outer: LoopPiece[]) => k.revolve(k.face({ outer, holes: [] }), [0, 0, 0], up, 2 * Math.PI)

/** Each face of the body as it stands, told or not. */
const standing = (k: ReKernel, shape: Shape) => {
  const occt = occtOf(k)
  return new Map(occt.getSubShapes(shape, 'face').map((f) => [occt.hashCode(f, 0x7fffffff), surfOf(occt, f)?.surf ?? null] as [number, Surf | null]))
}

/** The furthest the skin of a body lies off the part the scan is of. */
const offPart = (k: ReKernel, shape: Shape, real: Shape) => {
  const occt = occtOf(k)
  let most = 0
  for (const f of occt.getSubShapes(shape, 'face'))
    for (const { p } of insidePoints(occt, f, 40)) {
      const v = occt.makeVertex(...p)
      // On the skin, or inside it: the distance to its faces.
      most = Math.max(most, Math.min(...occt.getSubShapes(real, 'face').map((g) => occt.distanceBetween(v, g))))
      occt.release(v)
    }
  return most
}

const sound = (k: ReKernel, made: RefitMade) => {
  expect(k.isClosedSolid(made.shape)).toBe(true)
  const { counts } = k.oddEdges(made.shape)
  expect([counts.free, counts.nonManifold]).toEqual([0, 0])
}

/** What of the relations told kept is off in the body as it stands, mm or
 *  degrees. */
const offSaid = (k: ReKernel, made: RefitMade, kind: 'same axis' | 'smooth') => {
  const faces = standing(k, made.shape)
  const at = (i: number) => faces.get(made.report.faces[i].hash)!
  return Math.max(
    0,
    ...made.report.relations.filter((r) => r.kind === kind && r.kept).flatMap((r) => {
      if (kind === 'smooth') return r.to!.map((f) => {
        const [tube, flat] = [at(r.of[0]) as Extract<Surf, { kind: 'cylinder' }>, at(f) as Extract<Surf, { kind: 'plane' }>]
        return Math.abs(Math.abs(dot(sub(tube.at, flat.at), flat.dir)) - tube.r)
      })
      return r.of.slice(1).map((i) => {
        const [a, b] = [at(r.of[0]), at(i)]
        const [d, u] = [sub(b.at, a.at), directionOf(a)!]
        return Math.max(len(addScaled(d, u, -dot(d, u))), angleTo(u, directionOf(b)!))
      })
    }),
  )
}

describe('a refit says what holds in the body as it stands', () => {
  it('keeps the hole of a lug on the axis of its round end', async () => {
    const k = await kernelPromise
    const lug = (w: number, x: number, y: number, r: number, by: number) =>
      k.extrude(
        k.face({
          outer: [line([0, y - w, 0], [x, y - w, 0]), arcPiece([x, y, 0], up, [x, y - w, 0], [x, y + w, 0], Math.PI), line([x, y + w, 0], [0, y + w, 0]), line([0, y + w, 0], [0, y - w, 0])],
          holes: [[{ kind: 'circle', center: [x + by, y + by, 0], normal: up, radius: r }]],
        }),
        up, 0, 8,
      )
    for (const by of [0, 0.02]) {
      const real = lug(10.3, 40.4, 0.2, 5.1, by)
      const made = refit(k, lug(10, 40, 0, 5, 0), scanOf(k, real))
      sound(k, made)
      expect(made.report.relations.filter((r) => r.kind === 'same axis' && r.kept)).toHaveLength(1)
      expect(offSaid(k, made, 'same axis')).toBeLessThan(2e-4)
      expect(offSaid(k, made, 'smooth')).toBeLessThan(2e-4)
      expect(offPart(k, made.shape, real)).toBeLessThan(0.06)
    }
  })

  it('names a face the scan has in two levels, or a bore it has oval, and turns neither onto it', async () => {
    const k = await kernelPromise
    const block = (step: number, x: number) => (step > 0 ? k.fuse(k.box([0, 0, 0], [60, 40, 10]), k.box([0, 0, 0], [x, 40, 10 + step])) : k.box([0, 0, 0], [60, 40, 10]))
    const made = refit(k, block(0, 0), scanOf(k, block(0.6, 30)))
    const said = made.report.faces.filter((f) => f.unlike)
    expect(said).toHaveLength(1)
    expect(said[0].at[2]).toBeGreaterThan(9.9)
    // It was laid across the step, 0.85° off, and called fitted.
    expect(said[0].turn).toBeLessThan(0.05)
    expect(said[0].after!.max).toBeGreaterThan(0.25)

    const bored = (by: number) => k.cut(k.box([0, 0, 0], [40, 40, 10]), by > 0 ? k.fuse(cylinder(k, [20 - by, 20, -1], up, 6, 20), cylinder(k, [20 + by, 20, -1], up, 6, 20)) : cylinder(k, [20, 20, -1], up, 6, 20))
    const oval = refit(k, bored(0), scanOf(k, bored(0.8)))
    expect(oval.report.faces.filter((f) => f.unlike).map((f) => f.kind)).toEqual(['cylinder'])
    // A part made off the drawing in place and size alone is of its shape.
    expect(refit(k, bored(0), scanOf(k, k.cut(k.box([0, 0, 0], [40.4, 40, 10.2]), cylinder(k, [20.2, 20, -1], up, 6.3, 20)))).report.faces.some((f) => f.unlike)).toBe(false)
  })

  it('tells of a round of another radius than it is put back at', async () => {
    const k = await kernelPromise
    const rounded = (r: number, x: number) => {
      const box = k.box([0, 0, 0], [x, 30, 12])
      return k.filletTracked(box, k.edges(box, 0.05).filter((e) => Math.abs(e.ends[0][2] - e.ends[1][2]) > 1).map((e) => e.hash), r).shape
    }
    const other = refit(k, rounded(3, 50), scanOf(k, rounded(4.5, 50.4))).report.faces
    expect(other.filter((f) => f.unlike).map((f) => f.hold)).toEqual(['round', 'round', 'round', 'round'])
    expect(refit(k, rounded(3, 50), scanOf(k, rounded(3, 50.4))).report.faces.some((f) => f.unlike)).toBe(false)
  })

  it('tells how thick a wall comes out that is scanned on one side', async () => {
    const k = await kernelPromise
    const wall = (at: number) => k.fuse(k.box([0, 0, 0], [60, 40, 5]), k.box([at, 0, 5], [at + 0.8, 40, 25]))
    const made = refit(k, wall(20), scanOf(k, wall(20.5), { without: (p) => p[2] > 5.5 && p[0] > 20.9 }))
    expect(made.report.faces.filter((f) => /the wall from it to the scanned face behind it goes from 0\.80 to 0\.30 mm/.test(f.why ?? ''))).toHaveLength(1)
  })

  it('tells how much of the skin has scan near it, and how far off the scan of a face lies', async () => {
    const k = await kernelPromise
    const part = (by: number, s = 1) => k.fuse(k.box([by, 0, 0], [by + 60 * s, 40 * s, 10 * s]), k.box([by, 0, 0], [by + 10 * s, 40 * s, 30 * s]))
    const off = refit(k, part(0), scanOf(k, part(3)))
    expect(off.report.faces.filter((f) => /what faces as it does lies 3\.0 mm off, past the 1\.\d mm it is looked for within/.test(f.why ?? '')).length).toBeGreaterThanOrEqual(2)
    expect(refit(k, part(0), scanOf(k, part(0))).report.coverPct).toBeGreaterThan(97)
    // A scan of its foot alone.
    expect(refit(k, part(0), scanOf(k, part(0), { without: (p) => p[0] > 20 })).report.coverPct).toBeLessThan(50)
  })

  it('gives the fit of a ball or a torus that stays, and why it does', async () => {
    const k = await kernelPromise
    const pin = (r: number, h: number) => turned(k, [line([0, 0, 0], [r, 0, 0]), line([r, 0, 0], [r, 0, h]), { kind: 'arc', a: [r, 0, h], m: [r * Math.SQRT1_2, 0, h + r * Math.SQRT1_2], b: [0, 0, h + r] }, line([0, 0, h + r], [0, 0, 0])])
    const ball = refit(k, pin(5, 20), scanOf(k, pin(5.15, 20.4))).report.faces.find((f) => f.kind === 'sphere')!
    expect(ball).toMatchObject({ moved: false, unlike: true })
    expect(ball.why).toMatch(/the two are moved together only where one is flat/)
    expect(ball.after!.rms).toBeGreaterThan(0.3)
    const grooved = (r: number, h: number) => turned(k, [line([0, 0, 0], [r, 0, 0]), line([r, 0, 0], [r, 0, 8.5]), { kind: 'arc', a: [r, 0, 8.5], m: [r - 1.5, 0, 10], b: [r, 0, 11.5] }, line([r, 0, 11.5], [r, 0, h]), line([r, 0, h], [0, 0, h]), line([0, 0, h], [0, 0, 0])])
    const groove = refit(k, grooved(12, 20), scanOf(k, grooved(12, 20.4))).report.faces.find((f) => f.kind === 'torus')!
    expect(groove).toMatchObject({ moved: false, why: 'a torus is left where it is' })
    expect(groove.after!.rms).toBeLessThan(0.04)
  })
})

describe('a refit that breaks at a sliver', () => {
  /** An outline in x and z drawn out 30 mm. */
  const slab = (k: ReKernel, pts: [number, number][]) => k.extrude(k.face({ outer: pts.map(([x, z], i) => line([x, 0, z], [pts[(i + 1) % pts.length][0], 0, pts[(i + 1) % pts.length][1]])), holes: [] }), [0, 1, 0], 0, 30)
  const block = (k: ReKernel, x: number, z: number) => k.box([0, 0, 0], [x, 30, z])

  it('takes it off and moves every face, or two that hang together', async () => {
    const k = await kernelPromise
    // A chamfer 0.004 wide; and one of 0.1 that runs out after 0.5.
    const strip = slab(k, [[0, 0], [50, 0], [50, 19.997], [49.997, 20], [0, 20]])
    const wedge = k.cut(block(k, 50, 20), k.extrude(k.face({ outer: [line([50, 0, 20], [49.9, 0, 20]), line([49.9, 0, 20], [50, 0, 19.9]), line([50, 0, 19.9], [50, 0, 20])], holes: [] }), [0, 1, 0], 0, 0.5))
    for (const [cad, x, z, n] of [[strip, 50.3, 20.4, 1], [strip, 49.7, 19.6, 1], [wedge, 50.3, 19.6, 2]] as const) {
      const real = block(k, x, z)
      const made = refit(k, cad, scanOf(k, real))
      sound(k, made)
      expect(made.report.slivers.map((s) => s.way)).toEqual(Array(n).fill('off'))
      expect(k.faces(made.shape)).toHaveLength(6)
      expect(made.report.faces.every((f) => f.moved)).toBe(true)
      expect(Math.abs(k.volume(made.shape) / k.volume(real) - 1)).toBeLessThan(5e-4)
    }
  })

  it('leaves one that does not come off with the faces it meets, and touches none where nothing breaks', async () => {
    const k = await kernelPromise
    // A roof in two levels 0.003 apart: nothing runs on over the step.
    const step = slab(k, [[0, 0], [50, 0], [50, 20.003], [25, 20.003], [25, 20], [0, 20]])
    const real = scanOf(k, block(k, 50.3, 20.4))
    const made = refit(k, step, real)
    sound(k, made)
    expect(made.report.slivers).toMatchObject([{ way: 'left' }])
    expect(made.report.slivers[0].area).toBeCloseTo(0.09, 6)
    const roofs = made.report.faces.filter((f) => f.at[2] > 19.9)
    expect(roofs.length).toBeGreaterThan(1)
    for (const f of roofs) expect(f).toMatchObject({ moved: false, why: expect.stringMatching(/sliver/) })
    expect(k.extent(made.shape).max[0]).toBeCloseTo(50.3, 1)

    const plain = refit(k, block(k, 50, 20), real)
    expect(plain.report.slivers).toEqual([])
    expect(plain.report.faces.every((f) => f.moved)).toBe(true)
  })
})

describe('shapes a refit broke at', () => {
  it('has the four planes of a chamfered box’s corners meet in one point again', async () => {
    const k = await kernelPromise
    const cad = (x: number, y: number, z: number, d: number) => {
      const box = k.box([0, 0, 0], [x, y, z])
      return k.chamferTracked(box, k.edges(box, 0.05).filter((e) => Math.abs(e.mid[2] - z) < 1e-6).map((e) => e.hash), d).shape
    }
    for (const d of [2, 2.5]) {
      const real = cad(50.4, 30.3, 12.2, d)
      const made = refit(k, cad(50, 30, 12, 2), scanOf(k, real))
      sound(k, made)
      expect(k.faces(made.shape)).toHaveLength(10)
      expect(made.report.relations.filter((r) => r.kind === 'corner' && r.kept)).toHaveLength(4)
      expect(offPart(k, made.shape, real)).toBeLessThan(0.05)
    }
  })

  it('carries a round of a varying radius on to a face beside it that moved', async () => {
    const k = await kernelPromise
    const cad = (x: number) => {
      const box = k.box([0, 0, 0], [x, 30, 12])
      return k.filletVariable(box, k.edges(box, 0.05).find((e) => Math.abs(e.mid[2] - 12) < 1e-6 && Math.abs(e.mid[1]) < 1e-6)!.hash, 1, 4)
    }
    for (const x of [50.5, 49.6]) {
      const made = refit(k, cad(50), scanOf(k, cad(x)))
      sound(k, made)
      expect(Math.max(...k.faces(made.shape).filter((f) => f.kind === 'plane').map((f) => f.centroid[0]))).toBeCloseTo(x, 1)
      expect(k.volume(made.shape) / k.volume(cad(x))).toBeCloseTo(1, 3)
    }
  })

  it('runs the round end of a slot on from walls that taper', async () => {
    const k = await kernelPromise
    const slot = (r: number, deg: number) => {
      const lean = (deg * Math.PI) / 180
      const top: Vec3 = [30 - r * Math.sin(lean), 20 + r * Math.cos(lean), 0]
      const end: Vec3 = [70, top[1] + (70 - top[0]) * Math.tan(lean), 0]
      return k.extrude(k.face({ outer: [line([0, 0, 0], [70, 0, 0]), line([70, 0, 0], [70, 20 - r, 0]), line([70, 20 - r, 0], [30, 20 - r, 0]), arcPiece([30, 20, 0], [0, 0, -1], [30, 20 - r, 0], top, Math.PI - lean), line(top, end), line(end, [70, 40, 0]), line([70, 40, 0], [0, 40, 0]), line([0, 40, 0], [0, 0, 0])], holes: [] }), up, 0, 12)
    }
    for (const deg of [0.5, 1.5]) {
      const real = slot(5.1, deg)
      const made = refit(k, slot(5, 0), scanOf(k, real))
      sound(k, made)
      expect(offSaid(k, made, 'smooth')).toBeLessThan(2e-4)
      expect(offPart(k, made.shape, real)).toBeLessThan(0.05)
    }
  })

  it('moves the faces of a body one of whose rounds does not heal over', async () => {
    const k = await kernelPromise
    // Two arcs that run on from one another, between two flats that never meet.
    const body = (by: number) => {
      const [r, a, h] = [10, Math.PI / 3, 6 + by]
      const mid: Vec3 = [30 - r * Math.sin(a), h - r + r * Math.cos(a), 0]
      const low: Vec3 = [30 - 2 * r * Math.sin(a), h - 2 * r + 2 * r * Math.cos(a), 0]
      return k.extrude(
        k.face({ outer: [line([0, -20, 0], [40 + by, -20, 0]), line([40 + by, -20, 0], [40 + by, h, 0]), line([40 + by, h, 0], [30, h, 0]), arcPiece([30, h - r, 0], up, [30, h, 0], mid, a), arcPiece([low[0], low[1] + r, 0], [0, 0, -1], mid, low, a), line(low, [0, low[1], 0]), line([0, low[1], 0], [0, -20, 0])], holes: [] }),
        up, 0, 10,
      )
    }
    const made = refit(k, body(0), scanOf(k, body(0.3)))
    sound(k, made)
    expect(k.extent(made.shape).max[0]).toBeCloseTo(40.3, 1)
    expect(made.report.faces.filter((f) => !f.moved && /runs on smoothly/.test(f.why ?? '')).length).toBeGreaterThanOrEqual(2)
  })

  it('refits a whole ball, and pipes that cross at their seams', async () => {
    const k = await kernelPromise
    const ball = (r: number) => turned(k, [{ kind: 'arc', a: [0, 0, -r], m: [r, 0, 0], b: [0, 0, r] }, line([0, 0, r], [0, 0, -r])])
    const round = refit(k, ball(10), scanOf(k, ball(10.2)))
    expect(k.isClosedSolid(round.shape)).toBe(true)
    expect(round.report.faces[0].radius![1]).toBeCloseTo(10.2, 2)
    const pipes = (d: number) => k.cut(k.fuse(cylinder(k, [0, 0, 0], up, 10 + d, 40), cylinder(k, [0, 0, 20], [1, 0, 0], 6 + d, 30 + d)), cylinder(k, [-20, 0, 20], [1, 0, 0], 3 + d, 80))
    const made = refit(k, pipes(0), scanOf(k, pipes(0.2)))
    sound(k, made)
    expect(made.report.faces.filter((f) => f.kind === 'cylinder').map((f) => f.radius![1]).sort((a, b) => a - b).map((r, i) => Math.abs(r - [3.2, 6.2, 10.2][i]) < 0.02)).toEqual([true, true, true])
  })

  it('keeps two rounds on one line on one surface, and takes nothing past an end wall', async () => {
    const k = await kernelPromise
    // A bar rounded along both its top edges, its sides stepped apart in the
    // middle by a tab, so that each edge is two.
    const bar = (x: number, w: number) => {
      const flat = k.fuse(k.box([-x, -w, 0], [x, w, 10]), k.box([-10, -20, 0], [10, 20, 10]))
      const edges = k.edges(flat, 0.05).filter((e) => Math.abs(e.mid[2] - 10) < 1e-6 && Math.abs(Math.abs(e.mid[1]) - w) < 1e-6)
      expect(edges).toHaveLength(4)
      return k.filletTracked(flat, edges.map((e) => e.hash), 0.5).shape
    }
    const cad = bar(40, 10)
    for (const real of [cad, bar(40.2, 10.1)]) {
      const made = refit(k, cad, scanOf(k, real, { edge: 1.5 }))
      sound(k, made)
      expect(k.faces(made.shape)).toHaveLength(k.faces(cad).length)
      expect(Math.abs(k.volume(made.shape) / k.volume(real) - 1)).toBeLessThan(2e-3)
      expect(k.extent(made.shape).max[0]).toBeCloseTo(k.extent(real).max[0], 1)
    }
  })
})
