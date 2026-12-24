// SPDX-License-Identifier: AGPL-3.0-only
// Straightness, run-out and position against geometry whose answer is known
// before it is read: a pin set aside, leant, bent, tapered or out of round
// by a chosen amount, then the same with a scan's noise on it and with parts
// of it not seen.
import { describe, expect, it } from 'vitest'
import { datumFrame, inFrame, type DatumFrame } from '../src/core/datumFrame'
import { evaluateDimensions } from '../src/core/dimensions'
import { evaluateTolerance, type ToleranceOptions } from '../src/core/tolerances'
import type { CircleFit, ConeFit, CylinderFit, FitData, LineFit, PlaneFit, PointFit, SphereFit, Vec3 } from '../src/core/types'
import { mulberry32 } from '../src/core/fit/ransac'
import { fitCylinderClipped } from '../src/core/fit/cylinder'
import { transformFit } from '../src/core/alignment'
import { rigidApplyToPoints, rigidFromAxisAngle } from '../src/core/deviation/rigid'
import { normalize } from '../src/core/vec'
import { english } from '../src/i18n'

const DEG = Math.PI / 180
const told = { sigma: 0.003, usedPoints: 5000, regionSize: 5000, formError: 0.02 }

/** Normal noise of deviation `s`, the same every run. */
function noise(s: number, seed = 1): () => number {
  const rand = mulberry32(seed)
  return () => s * Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand())
}

interface Wall {
  r?: number
  length?: number
  /** Where the wall's own axis runs, and its radius, at a height and an angle. */
  axis?: (z: number) => [number, number]
  radius?: (z: number, phi: number) => number
  seen?: (z: number, phi: number) => boolean
  noise?: () => number
}

/** The points of a wall standing on Z, its middle at z = 0, half a
 *  millimetre apart — off a grid, as a scan's are, but the same every run. */
function wall({ r = 10, length = 40, axis = () => [0, 0], radius = () => r, seen = () => true, noise = () => 0 }: Wall = {}): Float32Array {
  const out: number[] = []
  const around = Math.round((2 * Math.PI * r) / 0.5)
  const jitter = mulberry32(7)
  for (let z = -length / 2; z <= length / 2 + 1e-9; z += 0.5) {
    for (let k = 0; k < around; k++) {
      const phi = (2 * Math.PI * (k + jitter())) / around
      const at = Math.max(-length / 2, Math.min(length / 2, z + 0.5 * (jitter() - 0.5)))
      if (!seen(at, ((phi / DEG) % 360) as number)) continue
      const [x, y] = axis(at)
      const rho = radius(at, phi) + noise()
      out.push(x + rho * Math.cos(phi), y + rho * Math.sin(phi), at)
    }
  }
  return Float32Array.from(out)
}

const cylinder = (over: Partial<CylinderFit> = {}): CylinderFit => ({
  kind: 'cylinder', center: [0, 0, 0], axis: [0, 0, 1], radius: 10, length: 40, coverage: 360, ...told, ...over,
})
const datumAxis = cylinder({ radius: 20, length: 60 })

const plane = (center: Vec3, normal: Vec3, over: Partial<PlaneFit> = {}): PlaneFit => {
  const n = normalize(normal)!
  const u = normalize(Math.abs(n[2]) > 0.9 ? [1, 0, -n[0] / n[2]] : [-n[1], n[0], 0])!
  const v: Vec3 = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]]
  return { kind: 'plane', center, normal: n, basisU: u, basisV: v, extentU: 20, extentV: 20, ...told, ...over }
}
const point = (center: Vec3): PointFit => ({ kind: 'point', center, sigma: 0, usedPoints: 0, regionSize: 0 })
const sphere = (center: Vec3): SphereFit => ({ kind: 'sphere', center, radius: 3, ...told })
const circle = (center: Vec3, normal: Vec3 = [0, 0, 1]): CircleFit => ({ kind: 'circle', center, normal, radius: 4, ...told })
const line = (center: Vec3, dir: Vec3): LineFit => ({ kind: 'line', center, dir: normalize(dir)!, length: 40, sigma: 0, usedPoints: 0, regionSize: 0 })

/** The points of a round face about Z, its height given by `z`. */
function face(z: (x: number, y: number) => number, inner = 4, outer = 20, seen: (x: number, y: number) => boolean = () => true): Float32Array {
  const out: number[] = []
  for (let x = -outer; x <= outer; x += 0.5)
    for (let y = -outer; y <= outer; y += 0.5) {
      const r = Math.hypot(x, y)
      if (r >= inner && r <= outer && seen(x, y)) out.push(x, y, z(x, y))
    }
  return Float32Array.from(out)
}

const read = (type: string, fits: FitData[], surface?: Float32Array, opts: ToleranceOptions = {}) =>
  evaluateTolerance(type, fits, { surfaces: [surface ?? null], ...opts })

describe('circular and total run-out of a wall', () => {
  it('is twice the offset of a pin set aside, in one section as over all of them', () => {
    const pin = wall({ axis: () => [0.1, 0] })
    const fit = cylinder({ center: [0.1, 0, 0] })
    expect(read('runout-circular', [fit, datumAxis], pin).raw).toBeCloseTo(0.2, 3)
    expect(read('runout-total', [fit, datumAxis], pin).raw).toBeCloseTo(0.2, 3)
    const v = read('runout-circular', [fit, datumAxis], pin)
    expect(v.atLeast).toBeUndefined()
    expect(v.value).toBe('0.200 mm')
    expect(english(v.detail!)).toMatch(/Worst of \d+ sections/)
  })

  it('reads a taper in the total and not in the circular', () => {
    const pin = wall({ radius: (z) => 10 + 0.05 * (z / 40) })
    expect(read('runout-total', [cylinder(), datumAxis], pin).raw).toBeCloseTo(0.05, 3)
    expect(read('runout-circular', [cylinder(), datumAxis], pin).raw).toBeLessThan(0.001)
  })

  it('reads a leaning pin at the end that strays most', () => {
    const lean = 0.005
    const pin = wall({ axis: (z) => [lean * z, 0] })
    const fit = cylinder({ axis: normalize([lean, 0, 1])! })
    const v = read('runout-circular', [fit, datumAxis], pin)
    expect(v.raw).toBeGreaterThan(2 * lean * 19)
    expect(v.raw).toBeLessThan(2 * lean * 20.5)
    expect(Math.abs(v.anchor![2])).toBeGreaterThan(18)
    // Both ends stray, to opposite sides.
    expect(read('runout-total', [fit, datumAxis], pin).raw).toBeCloseTo(2 * lean * 20, 2)
  })

  it('reads an out-of-round pin on the axis, which a coaxiality calls perfect', () => {
    const pin = wall({ radius: (_z, phi) => 10 + 0.03 * Math.cos(3 * phi) })
    expect(read('runout-circular', [cylinder(), datumAxis], pin).raw).toBeCloseTo(0.06, 3)
    expect(read('loc-coaxiality', [cylinder(), datumAxis]).raw).toBeCloseTo(0, 9)
  })

  it('reads a cone square to its own wall, whichever way it and the datum point', () => {
    const half = 15 * DEG
    const cone = wall({ axis: () => [0.1, 0], radius: (z) => 10 + Math.tan(half) * z })
    const fit: ConeFit = {
      kind: 'cone', center: [0.1, 0, 0], axis: [0, 0, 1], halfAngle: 15, radius: 10, radius1: 5, radius2: 15, length: 40, coverage: 360, ...told,
    }
    for (const datum of [datumAxis, cylinder({ axis: [0, 0, -1] })])
      expect(read('runout-circular', [fit, datum], cone).raw).toBeCloseTo(0.2 * Math.cos(half), 2)
    expect(english(read('runout-total', [fit, datumAxis], cone).invalid!)).toMatch(/cylinder or a plane/)
  })

  it('is the same wherever the part lies', () => {
    const m = rigidFromAxisAngle([1, 2, -1], 1.1)
    m.t.set([120, -40, 75])
    const pin = wall({ axis: () => [0.1, 0] })
    rigidApplyToPoints(m, pin)
    const fits = [cylinder({ center: [0.1, 0, 0] }), datumAxis].map((f) => transformFit(f, m))
    expect(read('runout-circular', fits, pin).raw).toBeCloseTo(0.2, 3)
  })

  it('carries a scan’s noise, and no more than its reach', () => {
    const v = read('runout-circular', [cylinder({ center: [0.1, 0, 0] }), datumAxis], wall({ axis: () => [0.1, 0], noise: noise(0.004) }))
    expect(v.raw).toBeGreaterThan(0.2)
    expect(v.raw).toBeLessThan(0.2 + 8 * 0.004)
  })
})

describe('axial run-out of a face', () => {
  it('reads a leaning face by the ring it is widest on', () => {
    const v = read('runout-circular', [plane([0, 0, 0], [-0.002, 0, 1]), datumAxis], face((x) => 0.002 * x))
    expect(v.raw).toBeCloseTo(2 * 0.002 * 20, 2)
    expect(english(v.detail!)).toMatch(/Worst of \d+ rings, at Ø (3\d|40)/)
  })

  it('reads a dished face in the total and not in the circular', () => {
    const dished = face((x, y) => 0.0002 * (x * x + y * y))
    const flat = plane([0, 0, 0.04], [0, 0, 1])
    expect(read('runout-total', [flat, datumAxis], dished).raw).toBeCloseTo(0.0002 * (400 - 16), 3)
    expect(read('runout-circular', [flat, datumAxis], dished).raw).toBeLessThan(0.003)
  })
})

describe('what a scan did not see', () => {
  const fits = [cylinder({ center: [0.1, 0, 0] }), datumAxis]
  const aside = (seen: (z: number, phi: number) => boolean) => wall({ axis: () => [0.1, 0], seen })

  it('forgives a keyway’s width of a turn', () => {
    const v = read('runout-circular', fits, aside((_z, phi) => phi > 35))
    expect(v.atLeast).toBeUndefined()
    expect(v.raw).toBeCloseTo(0.2, 2)
  })

  it('gives no run-out of a wall seen from one side', () => {
    const v = read('runout-circular', fits, aside((_z, phi) => phi < 220))
    expect(v.raw).toBeUndefined()
    expect(english(v.invalid!)).toMatch(/^Cannot be told/)
    expect(english(read('runout-total', fits, aside((_z, phi) => phi < 220)).invalid!)).toMatch(/^Cannot be told/)
  })

  it('says at least, where a stretch of it was, and judges only what is over', () => {
    const half = aside((z, phi) => z < 5 || phi < 200)
    const v = read('runout-circular', fits, half)
    expect(v.value).toBe('≥ 0.200 mm')
    expect(english(v.atLeast!)).toMatch(/\d+ of \d+ sections were not seen/)
    const elements = fits.map((fit, i) => ({ id: i + 1, name: `E${i + 1}`, fit }))
    const judged = (max: number) =>
      evaluateDimensions(
        [{ id: 1, type: 'runout-circular', name: 'R', refs: [1, 2], limit: { kind: 'max', max } }],
        elements,
        (id) => (id === 1 ? half : null),
      )[0].verdict!
    expect(judged(0.3).pass).toBeNull()
    expect(english(judged(0.3).open!)).toMatch(/cannot be told/)
    expect(judged(0.1).pass).toBe(false)
    expect(judged(0.1).open).toBeUndefined()
  })

  it('gives nothing off a mesh with too few points, or none', () => {
    const rim: number[] = []
    for (const z of [-20, 20]) for (let k = 0; k < 8; k++) rim.push(10 * Math.cos((k * Math.PI) / 4), 10 * Math.sin((k * Math.PI) / 4), z)
    for (const type of ['runout-circular', 'runout-total', 'form-straightness', 'form-straightness-axis'])
      expect(english(read(type, [cylinder(), datumAxis], Float32Array.from(rim)).invalid!), type).toMatch(/^Cannot be told/)
    expect(english(read('runout-circular', [cylinder(), datumAxis]).invalid!)).toMatch(/no measured surface/)
  })

  it('reads a mesh whose points lie in rings further apart than their spacing', () => {
    const rings: number[] = []
    for (let z = -20; z <= 20; z += 2) for (let k = 0; k < 240; k++) rings.push(0.1 + 10 * Math.cos((k * Math.PI) / 120), 10 * Math.sin((k * Math.PI) / 120), z)
    const v = read('runout-circular', fits, Float32Array.from(rings))
    expect(v.raw).toBeCloseTo(0.2, 3)
    expect(v.atLeast).toBeUndefined()
  })

  it('refuses a feature that does not turn about the axis', () => {
    expect(english(read('runout-circular', [cylinder({ center: [30, 0, 0] }), datumAxis], wall()).invalid!)).toMatch(/does not turn/)
    expect(english(read('runout-circular', [plane([0, 0, 0], [1, 0, 0]), datumAxis], face(() => 0)).invalid!)).toMatch(/does not turn/)
  })
})

describe('straightness of an axis', () => {
  it('is the bow of a bent pin', () => {
    // An arc of 0.12 mm sagitta over the length, in one plane.
    const bent = wall({ axis: (z) => [0.12 * (1 - (z / 20) ** 2), 0] })
    const v = read('form-straightness-axis', [cylinder({ center: [0.08, 0, 0] })], bent)
    // The end sections' centres stand a little in from the ends.
    expect(v.raw).toBeGreaterThan(0.11)
    expect(v.raw).toBeLessThan(0.1205)
    expect(v.value).toMatch(/^Ø /)
  })

  it('holds a corkscrew in the cylinder it winds on', () => {
    const wound = wall({ axis: (z) => [0.05 * Math.cos(z / 3), 0.05 * Math.sin(z / 3)] })
    expect(read('form-straightness-axis', [cylinder()], wound).raw).toBeCloseTo(0.1, 2)
  })

  it('reads nothing off a straight axis: not its lean, its wall’s taper or its lobes', () => {
    const pin = wall({ axis: (z) => [0.004 * z, 0.1], radius: (z, phi) => 10 + 0.001 * z + 0.02 * Math.cos(2 * phi) })
    expect(read('form-straightness-axis', [cylinder()], pin).raw).toBeLessThan(0.002)
  })

  it('stands a scan’s noise, and an arc not seen', () => {
    const bow = (seen: (z: number, phi: number) => boolean) =>
      read('form-straightness-axis', [cylinder()], wall({ axis: (z) => [0.12 * (1 - (z / 20) ** 2), 0], noise: noise(0.005), seen }))
    expect(bow(() => true).raw).toBeCloseTo(0.12, 1.7)
    expect(Math.abs(bow((_z, phi) => phi < 240).raw! - 0.12)).toBeLessThan(0.015)
    expect(english(bow((_z, phi) => phi < 120).invalid!)).toMatch(/fewer than three sections/)
    expect(english(bow((z, phi) => z < 0 || phi < 120).atLeast!)).toMatch(/less than half a turn/)
  })
})

describe('straightness of lines', () => {
  it('is the sagitta of a barrel’s wall', () => {
    const barrel = wall({ radius: (z) => 10 + 0.08 * (1 - (z / 20) ** 2) })
    const v = read('form-straightness', [cylinder()], barrel)
    expect(v.raw).toBeGreaterThan(0.075)
    expect(v.raw).toBeLessThan(0.0805)
    expect(v.atLeast).toBeUndefined()
  })

  it('does not read a taper or an out-of-round', () => {
    expect(read('form-straightness', [cylinder()], wall({ radius: (z) => 10 + 0.002 * z })).raw).toBeLessThan(0.001)
    // The lobes' curve within one line's own width is all that is left.
    expect(read('form-straightness', [cylinder()], wall({ radius: (_z, phi) => 10 + 0.05 * Math.cos(2 * phi) })).raw).toBeLessThan(0.002)
  })

  it('says at least, of a wall seen from one side', () => {
    const v = read('form-straightness', [cylinder()], wall({ radius: (z) => 10 + 0.08 * (1 - (z / 20) ** 2), seen: (_z, phi) => phi < 200 }))
    expect(v.value).toMatch(/^≥ 0\.0[78]/)
    expect(english(v.atLeast!)).toMatch(/lines were not seen/)
  })

  it('reads a face along each side of its patch, the worse standing', () => {
    const long = plane([0, 0, 0], [0, 0, 1], { extentU: 30, extentV: 10 })
    const pts: number[] = []
    for (let x = -30; x <= 30; x += 0.5) for (let y = -10; y <= 10; y += 0.5) pts.push(x, y, 0.02 * Math.cos((2 * Math.PI * y) / 10))
    const v = read('form-straightness', [long], Float32Array.from(pts))
    expect(v.raw).toBeCloseTo(0.04, 3)
    const [along, across] = english(v.detail!).match(/\d+\.\d+/g)!.map(Number)
    expect(along).toBeLessThan(0.01)
    expect(across).toBeCloseTo(0.04, 3)
  })
})

describe('the datums’ frame', () => {
  const frameOf = (...datums: FitData[]) => {
    const f = datumFrame(datums)
    if ('problem' in f) throw new Error(f.problem)
    return f as DatumFrame
  }

  it('is made of three faces, each into the part', () => {
    const f = frameOf(plane([5, 5, 10], [0, 0, -1]), plane([-20, 3, 0], [-1, 0, 0]), plane([1, -30, 0], [0, -1, 0]))
    expect(f.open).toEqual([])
    inFrame(f, [0, 0, 0]).forEach((v, k) => expect(v).toBeCloseTo([20, 30, -10][k], 9))
  })

  it('is made of a face and two bores: zero in the first, X out to the second', () => {
    const f = frameOf(plane([0, 0, 0], [0, 0, -1]), cylinder({ center: [10, 10, 5] }), cylinder({ center: [10, 50, 5] }))
    expect(f.open).toEqual([])
    inFrame(f, [7, 30, 2]).forEach((v, k) => expect(v).toBeCloseTo([20, 3, 2][k], 9))
  })

  it('squares a leaning second and third datum to the first', () => {
    const f = frameOf(plane([0, 0, 0], [0, 0, -1]), plane([-20, 0, 0], [-1, 0.01, 0.02]), plane([0, -30, 0], [0, -1, 0]))
    expect(Math.abs(f.axes[0][2])).toBeLessThan(1e-12)
    expect(inFrame(f, [f.origin[0], f.origin[1], f.origin[2]])).toEqual([0, 0, 0])
    // The zero lies on both faces' traces.
    expect(f.origin[1]).toBeCloseTo(-30, 9)
  })

  it('says what is left open, and which datum is at fault', () => {
    expect(frameOf(plane([0, 0, 0], [0, 0, -1])).open).toEqual(['x', 'y', 'turn'])
    expect(frameOf(plane([0, 0, 0], [0, 0, -1]), cylinder()).open).toEqual(['turn'])
    expect(frameOf(plane([0, 0, 0], [0, 0, -1]), plane([-20, 0, 0], [-1, 0, 0])).open).toEqual(['y'])
    expect(frameOf(cylinder()).open).toEqual(['z', 'turn'])
    expect(frameOf(cylinder(), plane([0, 0, 5], [0, 0, 1]), sphere([20, 0, 0])).open).toEqual([])
    expect(datumFrame([sphere([0, 0, 0])])).toEqual({ problem: 'primary', datum: 0 })
    expect(datumFrame([plane([0, 0, 0], [0, 0, 1]), plane([0, 0, 9], [0, 0, 1])])).toEqual({ problem: 'redundant', datum: 1 })
    expect(datumFrame([cylinder(), cylinder({ length: 10 })])).toEqual({ problem: 'redundant', datum: 1 })
  })
})

describe('true position', () => {
  const A = plane([0, 0, 0], [0, 0, -1])
  const B = plane([-20, 0, 0], [-1, 0, 0])
  const C = plane([0, -30, 0], [0, -1, 0])
  const at = (x: number | null, y: number | null, z: number | null, dir?: Vec3): ToleranceOptions => ({ position: { at: [x, y, z], ...(dir ? { dir } : {}) } })

  it('is twice a bore’s offset, about its true axis in the datums’ frame', () => {
    const bore = cylinder({ center: [5.03, 2.04, 7] })
    const v = read('loc-position', [bore, A, B, C], undefined, at(25, 32, null))
    expect(v.raw).toBeCloseTo(0.1, 9)
    expect(v.value).toBe('Ø 0.100 mm')
    expect(english(v.detail!)).toMatch(/X 25\.030 mm · Y 32\.040 mm/)
  })

  it('takes a leaning bore at the end that strays most', () => {
    const lean = cylinder({ center: [5, 2, 7], axis: normalize([0.004, 0, 1])! })
    expect(read('loc-position', [lean, A, B, C], undefined, at(25, 32, null)).raw).toBeCloseTo(2 * 20 * Math.sin(Math.atan(0.004)), 9)
  })

  it('reads a ball about its true point, a circle in its plane, a face either side of its own', () => {
    expect(read('loc-position', [sphere([5.02, 2.02, 7.01]), A, B, C], undefined, at(25, 32, 7)).raw).toBeCloseTo(0.06, 9)
    // Held in X alone, the zone is a pair of planes.
    const one = read('loc-position', [sphere([5.02, 2.02, 7.01]), A, B, C], undefined, at(25, null, null))
    expect(one.raw).toBeCloseTo(0.04, 9)
    expect(one.value).toBe('0.040 mm')
    expect(read('loc-position', [circle([5.03, 2.04, 9]), A, B, C], undefined, at(25, 32, null)).raw).toBeCloseTo(0.1, 9)
    expect(read('loc-position', [line([5.03, 2.04, 9], [0, 0, 1]), A, B, C], undefined, at(25, 32, null)).raw).toBeCloseTo(0.1, 9)
    const top = plane([0, 0, 12.03], [0, 0, 1])
    const scanned = face(() => 12.03)
    scanned[2] += 0.02
    const flat = read('loc-position', [top, A], scanned, at(null, null, 12))
    expect(flat.raw).toBeCloseTo(0.1, 5)
    expect(flat.value).toBe('0.100 mm')
  })

  it('reads in the part’s coordinates without datums', () => {
    const v = read('loc-position', [point([1, 2, 3.05])], undefined, at(1, 2, 3))
    expect(v.raw).toBeCloseTo(0.1, 9)
    expect(english(v.detail!)).toMatch(/part's coordinate system/)
  })

  it('takes a direction off the frame’s axes when it is given', () => {
    const dir: Vec3 = [Math.sin(30 * DEG), 0, Math.cos(30 * DEG)]
    const oblique = cylinder({ center: [5 + 0.05 * Math.cos(30 * DEG), 2, 7 - 0.05 * Math.sin(30 * DEG)], axis: dir })
    expect(english(read('loc-position', [oblique, A, B, C], undefined, at(25, 32, 7)).invalid!)).toMatch(/30\.000° off the nearest axis/)
    expect(read('loc-position', [oblique, A, B, C], undefined, at(25, 32, 7, [2 * dir[0], 0, 2 * dir[2]])).raw).toBeCloseTo(0.1, 9)
  })

  it('refuses what the datums leave open, and only where the position hangs on it', () => {
    const bore = cylinder({ center: [5, 2, 7] })
    expect(english(read('loc-position', [bore, A, B], undefined, at(25, 32, null)).invalid!)).toMatch(/hangs on: Y\. Add/)
    expect(english(read('loc-position', [bore, A], undefined, at(25, 32, null)).invalid!)).toMatch(/X, Y, the turn about Z/)
    // About a datum bore a centred one needs no turn; one set aside does.
    const B2 = cylinder({ center: [5, 2, -20] })
    expect(read('loc-position', [cylinder({ center: [5.05, 2, 7] }), A, B2], undefined, at(0, 0, null)).raw).toBeCloseTo(0.1, 9)
    expect(english(read('loc-position', [bore, A, B2], undefined, at(3, 0, null)).invalid!)).toMatch(/hangs on: the turn about Z/)
  })

  it('names the coordinates it still needs, and where the feature stands', () => {
    const v = read('loc-position', [cylinder({ center: [5.03, 2.04, 7] }), A, B, C], undefined, at(25, null, null))
    expect(english(v.invalid!)).toBe('Type the true position: X, Y. The feature stands at X 25.030 mm · Y 32.040 mm.')
  })
})

describe('off a real fit', () => {
  it('reads the run-out of a noisy pin about a datum fitted beside it', () => {
    const m = rigidFromAxisAngle([3, -1, 2], 0.7)
    m.t.set([10, 220, -35])
    const pin = wall({ axis: () => [0.06, 0.08], noise: noise(0.004, 3) })
    const journal = wall({ r: 15, length: 60, noise: noise(0.004, 4) })
    for (const p of [pin, journal]) rigidApplyToPoints(m, p)
    const fitted = (p: Float32Array) => {
      const n = p.length / 3
      const idx = Uint32Array.from({ length: n }, (_, i) => i)
      const c = fitCylinderClipped(p, idx, { px: m.t[0], py: m.t[1], pz: m.t[2], ax: m.r[2], ay: m.r[5], az: m.r[8], r: 12 }, 0)!
      const f = c.cylinder
      return { fit: cylinder({ center: [f.px, f.py, f.pz], axis: [f.ax, f.ay, f.az], radius: f.r }), points: p }
    }
    const [a, b] = [fitted(pin), fitted(journal)]
    const v = read('runout-circular', [a.fit, { ...b.fit, length: 60 }], a.points)
    expect(v.raw).toBeGreaterThan(0.2)
    expect(v.raw).toBeLessThan(0.232)
  })
})
