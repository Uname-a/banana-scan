// SPDX-License-Identifier: AGPL-3.0-only
// What a fit rests on (core/fit/evidence), held to the fits themselves: the
// points of an exact surface are each moved a little along its normal, the
// shape fitted again, and every number of it must have moved by what the
// covariance and the points' rows say — for a plane, a ball, a cylinder, a
// cone, a torus and a slot, each seen over part of it. Then the coverage of
// planes and balls, what is not held by the points, and the command.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { SceneManager } from '../src/viewer/SceneManager'
import { attachSurfaceScene } from '../src/app/surfaces'
import { fitEvidence, type FitEvidence } from '../src/core/fit/evidence'
import { fitConeClipped } from '../src/core/fit/cone'
import { fitCylinderClipped } from '../src/core/fit/cylinder'
import { fitPlaneClipped } from '../src/core/fit/plane'
import { fitSlotClipped, slotOf } from '../src/core/fit/slot'
import { fitSphereClipped } from '../src/core/fit/sphere'
import { fitTorusClipped } from '../src/core/fit/torus'
import type { ConeFit, CylinderFit, FitData, PlaneFit, SlotFit, SphereFit, TorusFit, Vec3 } from '../src/core/types'
import { add, addScaled, cross, dot, scale, sub } from '../src/core/vec'
import { useStore } from '../src/state/store'
import { refused, run, startHeadless, stlBytes, undoLabels, type Headless } from './commandKit'
import { allIndices, boxMesh } from './helpers'

/** A tube on Z, its walls facing out of the material and its ends closed. */
function tubeMesh(outer: number, inner: number, height: number, round = 96, rows = 20): Float32Array {
  const out: number[] = []
  // The last column is the first again, to the bit.
  const at = (r: number, i: number, z: number): Vec3 => [r * Math.cos((2 * Math.PI * (i % round)) / round), r * Math.sin((2 * Math.PI * (i % round)) / round), z]
  const quad = (a: Vec3, b: Vec3, c: Vec3, d: Vec3) => out.push(...a, ...b, ...c, ...a, ...c, ...d)
  for (let i = 0; i < round; i++) {
    for (let j = 0; j < rows; j++) {
      const z = (height * j) / rows, up = (height * (j + 1)) / rows
      quad(at(outer, i, z), at(outer, i + 1, z), at(outer, i + 1, up), at(outer, i, up))
      quad(at(inner, i, up), at(inner, i + 1, up), at(inner, i + 1, z), at(inner, i, z))
    }
    quad(at(outer, i, height), at(outer, i + 1, height), at(inner, i + 1, height), at(inner, i, height))
    quad(at(inner, i, 0), at(inner, i + 1, 0), at(outer, i + 1, 0), at(outer, i, 0))
  }
  return Float32Array.from(out)
}

const stats = { sigma: 0, usedPoints: 0, regionSize: 0 }
// A frame along no axis, off the origin.
const w: Vec3 = [2 / 7, 3 / 7, 6 / 7]
const u: Vec3 = [6 / 7, 2 / 7, -3 / 7]
const v = cross(w, u)
const at: Vec3 = [12, -7, 30]
const place = (a: number, b: number, c: number): Vec3 => add(at, add(add(scale(u, a), scale(v, b)), scale(w, c)))
const pack = (ps: Vec3[]) => Float32Array.from(ps.flat())
const grid = (n: number, m: number, f: (s: number, t: number) => Vec3): Float32Array => pack(Array.from({ length: n * m }, (_, i) => f((i % n) / (n - 1), Math.floor(i / n) / (m - 1))))

/** Each point moved out along its normal by a few microns, in no pattern a
 *  surface could follow whole. */
function pushed(points: Float32Array, e: FitEvidence): { points: Float32Array; by: Float64Array } {
  const by = Float64Array.from(e.used, (_, i) => 0.01 * (Math.sin(i * 1.7) + 0.6 * Math.cos(i * 0.013) + 0.5))
  const out = Float32Array.from(points)
  e.used.forEach((p, i) => {
    for (let k = 0; k < 3; k++) out[p * 3 + k] += by[i] * e.normals[i * 3 + k]
  })
  return { points: out, by }
}

/** What the covariance and the rows say the numbers move by. */
function told(e: FitEvidence, by: Float64Array): Record<string, number> {
  const n = e.parameters.length
  const jte = new Float64Array(n)
  by.forEach((x, i) => { for (let j = 0; j < n; j++) jte[j] += e.rows[i * n + j] * x })
  return Object.fromEntries(e.parameters.map((p, j) => [p.key, e.covariance![j].reduce((s, c, k) => s + c * jte[k], 0)]))
}

function check(fit: FitData, points: Float32Array, refit: (p: Float32Array, e: FitEvidence) => Record<string, number>) {
  const e = fitEvidence(fit, points)!
  expect(e.used.length).toBe(points.length / 3)
  for (const r of e.residuals) expect(Math.abs(r)).toBeLessThan(1e-5)
  const { points: moved, by } = pushed(points, e)
  const says = told(e, by)
  const did = refit(moved, e)
  expect(Object.keys(did).sort()).toEqual(e.parameters.map((p) => p.key).sort())
  const most = Math.max(...Object.values(did).map(Math.abs))
  expect(most).toBeGreaterThan(1e-3)
  for (const [key, x] of Object.entries(did)) expect(Math.abs(says[key] - x), `${key}: said ${says[key]}, did ${x}`).toBeLessThan(0.02 * Math.abs(x) + 0.003 * most)
  return e
}

/** Where a line crosses the plane through `at` square to w, and its lean. */
function axisMoves(e: FitEvidence, p: Vec3, a: Vec3) {
  const dir = dot(a, e.directions.w) < 0 ? scale(a, -1) : a
  const t = dot(sub(e.at, p), e.directions.w) / dot(dir, e.directions.w)
  const d = sub(addScaled(p, dir, t), e.at)
  const lean = (to: Vec3) => dot(dir, to) / dot(dir, e.directions.w)
  return { t, turned: dir !== a, moveU: dot(d, e.directions.u), moveV: dot(d, e.directions.v), tiltU: lean(e.directions.u), tiltV: lean(e.directions.v) }
}

describe('how a fit moves with its points', () => {
  it('a plane', () => {
    const fit: PlaneFit = { kind: 'plane', center: at, normal: w, basisU: u, basisV: v, extentU: 10, extentV: 5, ...stats }
    const e = check(fit, grid(25, 13, (s, t) => place(20 * s - 10, 10 * t - 5, 0)), (p, e) => {
      const { plane } = fitPlaneClipped(p, allIndices(p.length / 3), 0)!
      const n: Vec3 = [plane.nx, plane.ny, plane.nz]
      const k = dot(n, w)
      return { offset: (plane.d - dot(n, e.at)) / k, slopeU: -dot(n, u) / k, slopeV: -dot(n, v) / k }
    })
    expect(e.coverage).toEqual({ share: 1 })
  })

  it('a ball seen over a cap', () => {
    const fit: SphereFit = { kind: 'sphere', center: at, radius: 8, ...stats }
    const e = check(fit, grid(40, 16, (s, t) => {
      const lat = 0.05 + 1.1 * t, lon = 2 * Math.PI * s * 0.99
      return place(8 * Math.sin(lat) * Math.cos(lon), 8 * Math.sin(lat) * Math.sin(lon), 8 * Math.cos(lat))
    }), (p) => {
      const { sphere } = fitSphereClipped(p, allIndices(p.length / 3), 0)!
      return { radius: sphere.r - 8, moveU: sphere.cx - at[0], moveV: sphere.cy - at[1], moveW: sphere.cz - at[2] }
    })
    // The cap's own share: (1 − cos 1.15) / 2.
    expect('share' in e.coverage && e.coverage.share).toBeGreaterThan(0.22)
    expect('share' in e.coverage && e.coverage.share).toBeLessThan(0.42)
  })

  it('a cylinder over a third of its round', () => {
    const fit: CylinderFit = { kind: 'cylinder', center: at, axis: w, radius: 6, length: 20, coverage: 120, ...stats }
    const e = check(fit, grid(41, 21, (s, t) => place(6 * Math.cos(2.1 * s), 6 * Math.sin(2.1 * s), 20 * t - 10)), (p, e) => {
      const { cylinder: c } = fitCylinderClipped(p, allIndices(p.length / 3), { px: at[0], py: at[1], pz: at[2], ax: w[0], ay: w[1], az: w[2], r: 6 }, 0)!
      const { moveU, moveV, tiltU, tiltV } = axisMoves(e, [c.px, c.py, c.pz], [c.ax, c.ay, c.az])
      return { radius: c.r - 6, moveU, moveV, tiltU, tiltV }
    })
    expect('roundDeg' in e.coverage && e.coverage.roundDeg).toBeCloseTo((2.1 * 180) / Math.PI, 0)
  })

  it('a cone over half its round', () => {
    const phi = 0.3
    const fit: ConeFit = { kind: 'cone', center: at, axis: w, halfAngle: (phi * 180) / Math.PI, radius: 8, radius1: 5, radius2: 11, length: 16, coverage: 180, ...stats }
    check(fit, grid(41, 21, (s, t) => {
      const z = 16 * t - 8, r = 8 + z * Math.tan(phi)
      return place(r * Math.cos(3.2 * s), r * Math.sin(3.2 * s), z)
    }), (p, e) => {
      const { cone: c } = fitConeClipped(p, allIndices(p.length / 3), { px: at[0], py: at[1], pz: at[2], ax: w[0], ay: w[1], az: w[2], r: 8, phi }, 0)!
      const { t, moveU, moveV, tiltU, tiltV } = axisMoves(e, [c.px, c.py, c.pz], [c.ax, c.ay, c.az])
      return { radius: c.r + t * Math.tan(c.phi) - 8, moveU, moveV, tiltU, tiltV, slope: Math.tan(c.phi) - Math.tan(phi) }
    })
  })

  it('a torus over a quarter of its tube', () => {
    const fit: TorusFit = { kind: 'torus', center: at, axis: w, majorRadius: 15, minorRadius: 4, tubeCoverage: 90, spineCoverage: 180, ...stats }
    check(fit, grid(61, 21, (s, t) => {
      const a = 3.4 * s, b = 0.1 + 1.6 * t, r = 15 + 4 * Math.cos(b)
      return place(r * Math.cos(a), r * Math.sin(a), 4 * Math.sin(b))
    }), (p, e) => {
      const { torus: c } = { torus: fitTorusClipped(p, allIndices(p.length / 3), 0, { cx: at[0], cy: at[1], cz: at[2], ax: w[0], ay: w[1], az: w[2], R: 15, r: 4 })!.torus }
      const d = sub([c.cx, c.cy, c.cz], e.at)
      const { tiltU, tiltV } = axisMoves(e, e.at, [c.ax, c.ay, c.az])
      return { tubeRadius: c.r - 4, ringRadius: c.R - 15, moveU: dot(d, e.directions.u), moveV: dot(d, e.directions.v), moveW: dot(d, e.directions.w), tiltU, tiltV }
    })
  })

  it('a slot', () => {
    const fit: SlotFit = { kind: 'slot', center: at, axis: w, dir: u, length: 24, width: 8, depth: 6, endCoverage: [180, 180], ...stats }
    // Round the outline: two walls of 16 and two ends of radius 4.
    const round = 32 + 8 * Math.PI
    const e = check(fit, grid(121, 9, (s, t) => {
      let k = s * round * 0.9999
      const z = 6 * t - 3
      if (k < 16) return place(k - 8, -4, z)
      if ((k -= 16) < 4 * Math.PI) return place(8 + 4 * Math.sin(k / 4), -4 * Math.cos(k / 4), z)
      if ((k -= 4 * Math.PI) < 16) return place(8 - k, 4, z)
      k -= 16
      return place(-8 - 4 * Math.sin(k / 4), 4 * Math.cos(k / 4), z)
    }), (p, e) => {
      const { slot: c } = fitSlotClipped(p, allIndices(p.length / 3), 0, slotOf(fit))!
      const { moveU, moveV, tiltU, tiltV } = axisMoves(e, [c.cx, c.cy, c.cz], [c.ax, c.ay, c.az])
      const dir: Vec3 = [c.ux, c.uy, c.uz]
      return { endRadius: c.r - 4, halfSpine: c.h - 8, moveU, moveV, tiltU, tiltV, turn: dot(dir, v) / dot(dir, u) }
    })
    expect(e.coverage).toEqual({ endsDeg: [180, 180] })
  })

  it('says less of a cylinder the less of its round was seen', () => {
    const fit: CylinderFit = { kind: 'cylinder', center: at, axis: w, radius: 6, length: 20, coverage: 360, ...stats }
    const radius = (arc: number) => Math.sqrt(fitEvidence(fit, grid(41, 21, (s, t) => place(6 * Math.cos(arc * s), 6 * Math.sin(arc * s), 20 * t - 10)))!.covariance![0][0])
    expect(radius(Math.PI / 2)).toBeGreaterThan(8 * radius(6.1))
  })
})

describe('the rows of points that lie off the fit', () => {
  // The shapes as they are written down, one number of each changed at a time.
  const lean = (a: Vec3, to: Vec3, h: number): Vec3 => { const x = addScaled(a, to, h); return scale(x, 1 / Math.hypot(...x)) }
  const degrees = (slope: number) => (Math.atan(slope) * 180) / Math.PI
  const slope = 0.4
  const kinds: { fit: FitData; at: (s: number, t: number, off: number) => Vec3; change: Record<string, (f: never, h: number, e: FitEvidence) => object> }[] = [
    {
      fit: { kind: 'plane', center: at, normal: w, basisU: u, basisV: v, extentU: 10, extentV: 5, ...stats },
      at: (s, t, off) => place(20 * s - 10, 10 * t - 5, off),
      change: {
        offset: (f: PlaneFit, h) => ({ center: addScaled(f.center, w, h) }),
        slopeU: (f: PlaneFit, h) => ({ normal: lean(f.normal, u, -h) }),
        slopeV: (f: PlaneFit, h) => ({ normal: lean(f.normal, v, -h) }),
      },
    },
    {
      fit: { kind: 'sphere', center: at, radius: 8, ...stats },
      at: (s, t, off) => { const lat = 0.2 + 1.5 * t, lon = 5 * s, r = 8 + off; return place(r * Math.sin(lat) * Math.cos(lon), r * Math.sin(lat) * Math.sin(lon), r * Math.cos(lat)) },
      change: { radius: (f: SphereFit, h) => ({ radius: f.radius + h }) },
    },
    {
      fit: { kind: 'cylinder', center: at, axis: w, radius: 6, length: 20, coverage: 300, ...stats },
      at: (s, t, off) => place((6 + off) * Math.cos(5 * s), (6 + off) * Math.sin(5 * s), 20 * t - 10),
      change: { radius: (f: CylinderFit, h) => ({ radius: f.radius + h }) },
    },
    {
      fit: { kind: 'cone', center: at, axis: w, halfAngle: degrees(slope), radius: 8, radius1: 4, radius2: 12, length: 20, coverage: 300, ...stats },
      at: (s, t, off) => { const z = 20 * t - 10, r = 8 + slope * z + off; return place(r * Math.cos(5 * s), r * Math.sin(5 * s), z) },
      change: {
        radius: (f: ConeFit, h) => ({ radius: f.radius + h }),
        slope: (_: ConeFit, h) => ({ halfAngle: degrees(slope + h) }),
      },
    },
    {
      fit: { kind: 'torus', center: at, axis: w, majorRadius: 15, minorRadius: 4, tubeCoverage: 300, spineCoverage: 300, ...stats },
      at: (s, t, off) => { const b = 5.5 * t, r = 15 + (4 + off) * Math.cos(b); return place(r * Math.cos(5 * s), r * Math.sin(5 * s), (4 + off) * Math.sin(b)) },
      change: {
        tubeRadius: (f: TorusFit, h) => ({ minorRadius: f.minorRadius + h }),
        ringRadius: (f: TorusFit, h) => ({ majorRadius: f.majorRadius + h }),
      },
    },
    {
      fit: { kind: 'slot', center: at, axis: w, dir: u, length: 24, width: 8, depth: 6, endCoverage: [180, 180], ...stats },
      // Its two round ends and, between them, its walls.
      at: (s, t, off) => {
        const a = 2 * Math.PI * s, r = 4 + off, x = Math.cos(a)
        return Math.abs(x) < 0.5 ? place(14 * x, Math.sign(Math.sin(a)) * r, 6 * t - 3) : place(Math.sign(x) * 8 + r * x, r * Math.sin(a), 6 * t - 3)
      },
      change: {
        endRadius: (f: SlotFit, h) => ({ width: f.width + 2 * h, length: f.length + 2 * h }),
        halfSpine: (f: SlotFit, h) => ({ length: f.length + 2 * h }),
        turn: (f: SlotFit, h) => ({ dir: lean(f.dir, v, h) }),
        tiltU: (f: SlotFit, h) => ({ axis: lean(f.axis, u, h), dir: lean(f.dir, w, -h) }),
      },
    },
  ]
  for (const { fit, at: point, change } of kinds) {
    it(`a ${fit.kind}`, () => {
      // Three tenths off, in and out by turns: far more than a scan's noise, for the term to show.
      const points = grid(13, 7, (s, t) => point(0.99 * s + 0.004, t, 0.3 * Math.sin(31 * s + 17 * t)))
      const e = fitEvidence(fit, points)!
      const n = e.parameters.length
      const d = e.directions
      const all: typeof change = {
        moveU: (f: SphereFit, h) => ({ center: addScaled(f.center, d.u, h) }),
        moveV: (f: SphereFit, h) => ({ center: addScaled(f.center, d.v, h) }),
        moveW: (f: SphereFit, h) => ({ center: addScaled(f.center, d.w, h) }),
        tiltU: (f: CylinderFit, h) => ({ axis: lean(f.axis, d.u, h) }),
        tiltV: (f: CylinderFit, h) => ({ axis: lean(f.axis, d.v, h) }),
        ...change,
      }
      const H = 1e-3
      e.parameters.forEach(({ key }, j) => {
        const over = (h: number) => fitEvidence({ ...fit, ...all[key](fit as never, h, e) } as FitData, points)!.residuals
        const more = over(H), less = over(-H)
        for (let i = 0; i < e.used.length; i++) expect(Math.abs((less[i] - more[i]) / (2 * H) - e.rows[i * n + j]), `${key} at ${i}, ${e.residuals[i]} off`).toBeLessThan(0.004)
      })
    })
  }
})

describe('what the points hold', () => {
  const ball = (held?: SphereFit['held']): SphereFit => ({ kind: 'sphere', center: at, radius: 8, ...(held ? { held } : {}), ...stats })

  it('leaves a held radius out, and has no covariance where a number is free to run', () => {
    // One ring round the ball: its middle can go along the ring's axis with the radius.
    const ring = grid(60, 2, (s, t) => { const a = 6.2 * s + t * 0.05; return place(8 * Math.cos(a), 8 * Math.sin(a), 0) })
    const one = fitEvidence(ball(), ring)!
    expect(one.covariance).toBeNull()
    const cap = grid(40, 16, (s, t) => { const lat = 0.05 + 1.1 * t, lon = 6.2 * s; return place(8 * Math.sin(lat) * Math.cos(lon), 8 * Math.sin(lat) * Math.sin(lon), 8 * Math.cos(lat)) })
    const held = fitEvidence(ball({ freeDiameter: 16.01, shift: 0.01 }), cap)!
    expect(held.parameters.map((p) => p.key)).toEqual(['moveU', 'moveV', 'moveW'])
    expect(held.covariance).toHaveLength(3)
  })

  it('reads a gap in a plane as not seen', () => {
    const fit: PlaneFit = { kind: 'plane', center: at, normal: w, basisU: u, basisV: v, extentU: 10, extentV: 10, sigma: 0.01, usedPoints: 0, regionSize: 0 }
    // Its middle never scanned.
    const frame = pack(Array.from({ length: 3600 }, (_, i) => [((i % 60) / 59) * 20 - 10, (Math.floor(i / 60) / 59) * 20 - 10]).filter(([a, b]) => Math.max(Math.abs(a), Math.abs(b)) > 5).map(([a, b]) => place(a, b, 0)))
    const share = (fitEvidence(fit, frame)!.coverage as { share: number }).share
    expect(share).toBeGreaterThan(0.68)
    expect(share).toBeLessThan(0.85)
  })

  it('is of fitted surfaces alone', () => {
    expect(fitEvidence({ kind: 'point', center: at, ...stats }, new Float32Array(9))).toBeNull()
  })
})

describe('element.evidence', () => {
  let headless: Headless
  beforeAll(async () => {
    headless = await startHeadless()
    await run('scan.open', { bytes: stlBytes(boxMesh(40, 20, 0.01)), name: 'box.stl', discard: true })
    const { vertices, positions: read } = await headless.session.clientRef.current!.query({ min: [-99, -99, -99], max: [99, 99, 99], limit: 1e6 })
    const positions = new Float32Array(3 * useStore.getState().vertexCount)
    vertices.forEach((x, i) => positions.set(read.subarray(3 * i, 3 * i + 3), 3 * x))
    attachSurfaceScene(() => ({ scanGeometry: () => ({ getAttribute: () => ({ array: positions }) }) }) as unknown as SceneManager)
  }, 60_000)
  afterAll(() => {
    attachSurfaceScene(() => null)
    headless.stop()
  })

  it('reads a fitted face, its points when asked, and refuses what rests on none', async () => {
    type Answer = { parameters: { key: string; unit: string }[]; covariance: number[][]; coverage: { share: number }; used: number; regionSize: number; sigma: number; side?: string; points?: { given: number; of: number; vertices: number[]; at: number[]; normals: number[]; residuals: number[]; rows: number[] } }
    const face = (await run<{ element: { id: number; name: string; fit: { usedPoints: number; normal: Vec3 } } }>('element.fit', { kind: 'plane', at: { point: [0, 0, 20] } })).element
    const steps = undoLabels().length
    const brief = await run<Answer>('element.evidence', { element: face.name })
    expect(brief.points).toBeUndefined()
    expect(brief.parameters.map((p) => p.key)).toEqual(['offset', 'slopeU', 'slopeV'])
    expect(brief.coverage.share).toBeGreaterThan(0.95)
    expect(brief.used).toBe(face.fit.usedPoints)
    // The offset is a mean of the points: 1 / n.
    expect(brief.covariance[0][0] * brief.used).toBeCloseTo(1, 1)
    expect(brief.side).toBeUndefined()
    const full = await run<Answer>('element.evidence', { element: face.id, points: 50 })
    expect(full.points).toMatchObject({ given: 50, of: full.used })
    expect(full.points!.vertices).toHaveLength(50)
    expect(full.points!.at).toHaveLength(150)
    expect(full.points!.rows).toHaveLength(150)
    expect(Math.max(...full.points!.residuals.map(Math.abs))).toBeLessThan(0.05)
    expect(full.points!.normals.slice(0, 3)).toEqual(face.fit.normal.map((x) => expect.closeTo(x, 5)))
    expect(undoLabels().length).toBe(steps)

    const made = (await run<{ element: { name: string } }>('element.construct', { kind: 'plane', method: 'plane-offset', refs: [face.name], params: [5] })).element
    expect((await refused('element.evidence', { element: made.name })).message).toMatch(/made from other elements/)
    expect((await refused('element.evidence', { element: face.name, points: 7000 })).code).toBe('invalid_input')
  })

  it('is of the very points the fit used, at every cut-off', async () => {
    // A tight cut-off never comes to rest: the fit stops with some points
    // still outside it, and those count.
    for (const sigma of [1, 2, 3]) {
      for (const half of [5, 15]) {
        const box = { min: [-half, -half, 19.5], max: [half, half, 20.5] }
        const { element } = await run<{ element: { name: string; fit: { usedPoints: number; regionSize: number } } }>('element.fit_marked', { kind: 'plane', box, sigma })
        const e = await run<{ used: number; sigma: number; points: { residuals: number[] } }>('element.evidence', { element: element.name, points: 6000 })
        expect(e.used, `${sigma} sigma over ${element.fit.regionSize} points`).toBe(element.fit.usedPoints)
        const { residuals } = e.points
        expect(Math.sqrt(residuals.reduce((s, r) => s + r * r, 0) / residuals.length)).toBeCloseTo(e.sigma, 6)
      }
    }
  })

  it('tells a bore from a shaft, on a tube that has both', async () => {
    const tube = tubeMesh(10, 5, 20)
    await run('scan.open', { bytes: stlBytes(tube), name: 'tube.stl', discard: true })
    const { vertices, positions: read } = await headless.session.clientRef.current!.query({ min: [-99, -99, -99], max: [99, 99, 99], limit: 1e6 })
    const positions = new Float32Array(3 * useStore.getState().vertexCount)
    const normals = new Float32Array(positions.length)
    vertices.forEach((n, i) => {
      const [x, y, z] = read.subarray(3 * i, 3 * i + 3)
      positions.set([x, y, z], 3 * n)
      // Out of the tube's own wall: away from the axis outside, to it inside.
      const r = Math.hypot(x, y), way = r > 7.5 ? 1 : -1
      normals.set([(way * x) / r, (way * y) / r, 0], 3 * n)
    })
    attachSurfaceScene(() => ({ scanGeometry: () => ({ getAttribute: () => ({ array: positions }) }) }) as unknown as SceneManager)
    const scene = headless.session.sceneRef as { current: unknown }
    const before = scene.current
    const walls = []
    for (const [r, side] of [[10, 'outside'], [5, 'inside']] as const) walls.push({ r, side, element: (await run<{ element: { name: string } }>('element.fit', { kind: 'cylinder', at: { point: [r, 0, 10] } })).element })
    // The normals the viewport would hold, there for the reading alone.
    scene.current = { scanGeometry: () => ({ getAttribute: (name: string) => ({ array: name === 'normal' ? normals : positions }) }) }
    try {
      for (const { r, side, element } of walls) {
        const e = await run<{ side?: string; coverage: { roundDeg: number }; covariance: number[][] | null }>('element.evidence', { element: element.name })
        expect(e.side, `Ø${2 * r}`).toBe(side)
        expect(e.coverage.roundDeg).toBeGreaterThan(350)
        expect(e.covariance).toHaveLength(5)
      }
    } finally {
      scene.current = before
    }
  })
})
