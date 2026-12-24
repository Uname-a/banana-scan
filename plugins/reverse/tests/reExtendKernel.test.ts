// SPDX-License-Identifier: AGPL-3.0-only
// A sheet carried on past its open edges (kernelExtend.ts), held to shapes
// worked out by hand: a plane stays one plane with its corners filled, a
// cylinder's end and sides one cylinder of its own radius, a ball's rim one
// ball; straight on, a cylinder's side goes on as the plane it is tangent
// to; two walls that meet on a fold still meet; a B-spline bends on with
// the sheet's curvature; and what would fold over itself is refused with
// the most it takes.

import { describe, expect, it } from 'vitest'
import type { Vec3 } from '../../../src/core/types'
import { len } from '../../../src/core/vec'
import type { ExtendWay } from '../core/features'
import { arcPiece, rectangleLoop, ReKernel, type LoopPiece, type Shape } from '../core/kernel'
import type { OcctLike } from '../core/occtTypes'

const kernelPromise = ReKernel.load()

const line = (a: Vec3, b: Vec3): LoopPiece => ({ kind: 'line', a, b })
const openEdges = (k: ReKernel, s: Shape) => k.oddEdges(s).edges.filter((e) => e.kind === 'free')
const extend = (k: ReKernel, s: Shape, distance: number, way: ExtendWay = 'curved', which: (at: Vec3) => boolean = () => true) =>
  k.extendTracked(s, openEdges(k, s).filter((e) => which(e.at)).map((e) => e.hash), distance, way, 1e-3)
/** How far a sheet's drawn points lie from what they should. */
const off = (k: ReKernel, s: Shape, fn: (p: Vec3) => number) => {
  const { positions } = k.mesh(s, 0.01)
  let most = 0
  for (let i = 0; i < positions.length; i += 3) most = Math.max(most, Math.abs(fn([positions[i], positions[i + 1], positions[i + 2]])))
  return most
}

/** The shapes a job leaves in the kernel, by what made them: the calls that
 *  make one watched, and the `failing`th of them refused. */
function left(k: ReKernel, job: () => void, failing = Infinity): { shapes: string[]; calls: number; threw: string | null } {
  const { occt } = k as unknown as { occt: OcctLike }
  const live = new Map<number, string>()
  let calls = 0
  const was: [string, unknown][] = []
  const put = (name: string, f: (...a: never[]) => unknown) => {
    was.push([name, (occt as unknown as Record<string, unknown>)[name]])
    Object.assign(occt, { [name]: f })
  }
  for (const name of ['sew', 'unifySameDomain', 'getSubShapes', 'extrude', 'revolve', 'nurbsSurface', 'makeLineEdge', 'makeArcEdge'] as const) {
    const real = (occt[name] as (...a: never[]) => number | number[]).bind(occt)
    put(name, (...a) => {
      // The steps a sheet is carried on by; what they are made of is watched.
      if (name !== 'getSubShapes' && name !== 'makeLineEdge' && ++calls === failing) throw new Error(`${name} refused`)
      const out = real(...a)
      for (const h of Array.isArray(out) ? out : [out]) live.set(h, name)
      return out
    })
  }
  const release = occt.release.bind(occt)
  put('release', (h: number) => {
    live.delete(h)
    release(h)
  })
  let threw: string | null = null
  try {
    job()
  } catch (e) {
    threw = (e as Error).message
  } finally {
    for (const [name, f] of was) Object.assign(occt, { [name]: f })
  }
  return { shapes: [...live.values()], calls, threw }
}

describe('wherever the kernel gives up', () => {
  it('leaves nothing behind but the sheet it was given', async () => {
    const k = await kernelPromise
    const plate = k.face({ outer: rectangleLoop([0, 0, 0], [1, 0, 0], [0, 1, 0], 20, 10), holes: [] })
    const tube = k.sheet([[arcPiece([0, 0, 0], [0, 0, 1], [10, 0, 0], [-5, 5 * Math.sqrt(3), 0], (2 * Math.PI) / 3)]], [0, 0, 1], 0, 20)
    const points = new Float64Array(49 * 3)
    for (let i = 0; i < 49; i++) points.set([i % 7, Math.floor(i / 7), -0.02 * ((i % 7) - 3) ** 2], i * 3)
    const dome = k.surfaceThrough(points, 7, 7)
    for (const [name, sheet, way] of [['a plate', plate, 'straight'], ['part of a tube', tube, 'curved'], ['a B-spline', dome, 'curved']] as const) {
      const hashes = openEdges(k, sheet).map((e) => e.hash)
      const whole = left(k, () => k.extendTracked(sheet, hashes, 2, way, 1e-3))
      expect(whole.threw, name).toBeNull()
      expect(whole.shapes, name).toHaveLength(1)
      for (let i = 1; i <= whole.calls; i++) {
        const { shapes, threw } = left(k, () => k.extendTracked(sheet, hashes, 2, way, 1e-3), i)
        expect(shapes, `${name}, call ${i} of ${whole.calls}: ${threw}`).toEqual([])
      }
      expect(openEdges(k, sheet).map((e) => e.hash)).toEqual(hashes)
    }
  })
})

describe('a flat sheet', () => {
  it('goes on as one plane past one edge, two that meet, or all round', async () => {
    const k = await kernelPromise
    const plate = () => k.face({ outer: rectangleLoop([0, 0, 0], [1, 0, 0], [0, 1, 0], 20, 10), holes: [] })
    const one = extend(k, plate(), 5, 'straight', (at) => at[0] > 19)
    expect(k.faces(one.shape)).toHaveLength(1)
    expect(k.surfaceArea(one.shape)).toBeCloseTo(250, 6)
    expect(openEdges(k, one.shape)).toHaveLength(4)
    const two = extend(k, plate(), 5, 'straight', (at) => at[0] > 19 || at[1] > 9)
    expect(k.faces(two.shape)).toHaveLength(1)
    expect(k.surfaceArea(two.shape)).toBeCloseTo(25 * 15, 6)
    const all = extend(k, plate(), 5)
    expect(k.faces(all.shape)).toHaveLength(1)
    expect(k.surfaceArea(all.shape)).toBeCloseTo(30 * 20, 6)
    expect(all.edges).toBe(4)
    expect([...all.history.values()].flat()).toEqual(k.faceHashes(all.shape))
  })

  it('keeps the corners of an outline that is not square, outward and in', async () => {
    const k = await kernelPromise
    // An L: five corners out, one in. Offset by d, its area is A + P d + d² (4 net corners).
    const pts: Vec3[] = [[0, 0, 0], [20, 0, 0], [20, 8, 0], [8, 8, 0], [8, 20, 0], [0, 20, 0]]
    const ell = k.face({ outer: pts.map((p, i) => line(p, pts[(i + 1) % 6])), holes: [] })
    const grown = extend(k, ell, 3)
    expect(k.faces(grown.shape)).toHaveLength(1)
    expect(k.surfaceArea(grown.shape)).toBeCloseTo(20 * 8 + 8 * 12 + 80 * 3 + 4 * 9, 5)
    // A triangle, its corners sharp.
    const t: Vec3[] = [[0, 0, 0], [30, 0, 0], [0, 40, 0]]
    const wedge = extend(k, k.face({ outer: t.map((p, i) => line(p, t[(i + 1) % 3])), holes: [] }), 2)
    expect(k.faces(wedge.shape)).toHaveLength(1)
    // Similar, its inscribed circle's radius 10 grown to 12.
    expect(k.surfaceArea(wedge.shape)).toBeCloseTo(600 * 1.44, 4)
  })

  it('closes in on a hole, and refuses past its middle', async () => {
    const k = await kernelPromise
    const ring = k.face({ outer: rectangleLoop([-15, -15, 0], [1, 0, 0], [0, 1, 0], 30, 30), holes: [[{ kind: 'circle', center: [0, 0, 0], normal: [0, 0, 1], radius: 5 }]] })
    const inner = (at: Vec3) => Math.hypot(at[0], at[1]) < 6
    const less = extend(k, ring, 3, 'curved', inner)
    expect(k.faces(less.shape)).toHaveLength(1)
    expect(k.surfaceArea(less.shape)).toBeCloseTo(900 - Math.PI * 4, 5)
    expect(() => extend(k, ring, 6, 'curved', inner)).toThrow(/folds over itself.*at most (4\.9\d|5) mm/)
  })
})

describe('a round sheet', () => {
  /** A third of a cylinder of R10 about Z, 20 tall. */
  const cylinder = (k: ReKernel) => k.sheet([[arcPiece([0, 0, 0], [0, 0, 1], [10, 0, 0], [-5, 5 * Math.sqrt(3), 0], (2 * Math.PI) / 3)]], [0, 0, 1], 0, 20)
  const radius = (p: Vec3) => Math.hypot(p[0], p[1]) - 10

  it('goes on as the same cylinder past its end, past its side, and all round with its corners', async () => {
    const k = await kernelPromise
    const arc = (10 * 2 * Math.PI) / 3
    const top = extend(k, cylinder(k), 5, 'curved', (at) => at[2] > 19)
    expect(k.faces(top.shape).map((f) => f.kind)).toEqual(['cylinder'])
    expect(k.surfaceArea(top.shape)).toBeCloseTo(arc * 25, 5)
    const side = extend(k, cylinder(k), 5, 'curved', (at) => Math.abs(at[1]) < 1e-6)
    expect(k.faces(side.shape).map((f) => f.kind)).toEqual(['cylinder'])
    expect(k.surfaceArea(side.shape)).toBeCloseTo((arc + 5) * 20, 5)
    const all = extend(k, cylinder(k), 5)
    expect(k.faces(all.shape).map((f) => f.kind)).toEqual(['cylinder'])
    expect(k.surfaceArea(all.shape)).toBeCloseTo((arc + 10) * 30, 5)
    expect(openEdges(k, all.shape)).toHaveLength(4)
    expect(off(k, all.shape, radius)).toBeLessThan(1e-5)
  })

  it('goes on straight past its side as the plane it is tangent to', async () => {
    const k = await kernelPromise
    const side = extend(k, cylinder(k), 6, 'straight', (at) => Math.abs(at[1]) < 1e-6)
    expect(k.faces(side.shape).map((f) => f.kind).sort()).toEqual(['cylinder', 'plane'])
    // Tangent at (10, 0): out along −Y.
    expect(k.bounds(side.shape).min[1]).toBeCloseTo(-6, 5)
    const all = extend(k, cylinder(k), 6, 'straight')
    expect(k.surfaceArea(all.shape)).toBeCloseTo(((10 * 2 * Math.PI) / 3 + 12) * 32, 4)
    expect(openEdges(k, all.shape).length).toBeLessThanOrEqual(8)
  })

  it('goes on round a whole cylinder and past a ball’s rim', async () => {
    const k = await kernelPromise
    const tube = k.sheet([[{ kind: 'circle', center: [0, 0, 0], normal: [0, 0, 1], radius: 10 }]], [0, 0, 1], 0, 20)
    expect(openEdges(k, tube)).toHaveLength(2)
    const longer = extend(k, tube, 4)
    expect(k.faces(longer.shape).map((f) => f.kind)).toEqual(['cylinder'])
    expect(k.surfaceArea(longer.shape)).toBeCloseTo(2 * Math.PI * 10 * 28, 4)
    // A cap of a ball of R20 about the origin, cut at z = 10.
    const ball = k.revolve(k.face({ outer: [{ kind: 'arc', a: [0, 0, 20], m: [20 * Math.sin(1), 0, 20 * Math.cos(1)], b: [0, 0, -20] }, line([0, 0, -20], [0, 0, 20])], holes: [] }), [0, 0, 0], [0, 0, 1], 2 * Math.PI)
    const skin = k.facesOf(k.cut(ball, k.halfSpace([0, 0, 10], [0, 0, -1]))).find((f) => k.faces(f)[0].kind === 'sphere')!
    const more = extend(k, skin, 5)
    // The kernel leaves a ball's faces two; both lie on the one ball.
    expect(new Set(k.faces(more.shape).map((f) => f.kind))).toEqual(new Set(['sphere']))
    expect(off(k, more.shape, (p) => len(p) - 20)).toBeLessThan(1e-5)
    // The rim was 60° from the pole, and is 5 mm further round.
    expect(k.bounds(more.shape).min[2]).toBeCloseTo(20 * Math.cos(Math.PI / 3 + 0.25), 4)
    const cone = extend(k, skin, 5, 'straight')
    expect(k.faces(cone.shape).map((f) => f.kind).sort()).toEqual(['cone', 'sphere'])
  })
})

describe('sheets of several faces, and freeform ones', () => {
  it('meets on a fold two walls carried on at both', async () => {
    const k = await kernelPromise
    // Two sides of a square tube, leaning on nothing: up and out.
    const bent = k.sheet([[line([0, 10, 0], [0, 0, 0]), line([0, 0, 0], [10, 0, 0])]], [0, 0, 1], 0, 10)
    const up = extend(k, bent, 5, 'curved', (at) => at[2] > 9)
    expect(k.faces(up.shape)).toHaveLength(2)
    expect(k.surfaceArea(up.shape)).toBeCloseTo(300, 5)
    const all = extend(k, bent, 5)
    expect(k.faces(all.shape)).toHaveLength(2)
    expect(k.surfaceArea(all.shape)).toBeCloseTo(2 * 15 * 20, 5)
  })

  it('bends on with a B-spline’s own curvature, and runs straight along its tangent', async () => {
    const k = await kernelPromise
    // A parabolic dome over ±10, as a grid the kernel lays its surface through.
    const n = 21
    const height = (x: number, y: number) => -0.01 * x * x - 0.005 * y * y
    const points = new Float64Array(n * n * 3)
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) points.set([i - 10, j - 10, height(i - 10, j - 10)], (i * n + j) * 3)
    const dome = k.surfaceThrough(points, n, n)
    const box = k.bounds(dome)
    const on = extend(k, dome, 3)
    expect(k.faces(on.shape)).toHaveLength(5)
    expect(on.history.size).toBe(1)
    const grown = k.bounds(on.shape)
    expect(grown.max[0] - box.max[0]).toBeGreaterThan(2.8)
    expect(grown.max[0] - box.max[0]).toBeLessThan(3)
    // Bending on, 3 mm past the edge it is still within a few microns of
    // the dome's own formula; straight on, off it by its curvature.
    expect(off(k, on.shape, (p) => p[2] - height(p[0], p[1]))).toBeLessThan(0.02)
    const flat = extend(k, dome, 3, 'straight')
    const away = off(k, flat.shape, (p) => p[2] - height(p[0], p[1]))
    expect(away).toBeGreaterThan(0.05)
    expect(away).toBeLessThan(0.15)
  })

  it('refuses an edge that is not open, and a distance the sheet rolls up in', async () => {
    const k = await kernelPromise
    const bent = k.sheet([[line([0, 10, 0], [0, 0, 0]), line([0, 0, 0], [10, 0, 0])]], [0, 0, 1], 0, 10)
    const fold = k.edges(bent, 0.1).find((e) => e.faceHashes.length === 2)!
    expect(() => k.extendTracked(bent, [fold.hash], 5, 'straight', 1e-3)).toThrow(/not open/)
    const arc = k.sheet([[arcPiece([0, 0, 0], [0, 0, 1], [5, 0, 0], [5 * Math.cos(1), 5 * Math.sin(1), 0], 1)]], [0, 0, 1], 0, 10)
    expect(() => extend(k, arc, 20, 'curved', (at) => Math.abs(at[1]) < 1e-6)).toThrow(/rolls up on itself: it takes at most 13\.0\d mm/)
    const straight = extend(k, arc, 20, 'straight', (at) => Math.abs(at[1]) < 1e-6)
    expect(k.bounds(straight.shape).min[1]).toBeCloseTo(-20, 5)
  })
})
