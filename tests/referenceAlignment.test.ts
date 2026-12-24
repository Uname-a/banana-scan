// SPDX-License-Identifier: AGPL-3.0-only
// A part laid on reference points and on a coordinate system made by hand,
// against poses known beforehand: the exact 3-2-1, more references than are
// needed with an error on one, the weights, and what too few leave open.
import { describe, expect, it } from 'vitest'
import {
  computeFrameAlignment,
  computeReferenceAlignment,
  holdDirections,
  transformFit,
  type AlignReference,
  type HoldId,
} from '../src/core/alignment'
import { rigidApply, rigidApplyToPoints, rigidCompose, rigidFromAxisAngle, rigidInvert, rigidRotationAngle, type Rigid } from '../src/core/deviation/rigid'
import { freedomWords, openFreedoms, surfaceHolds, type Hold } from '../src/core/freedoms'
import type { CylinderFit, PlaneFit, SphereFit, Vec3 } from '../src/core/types'
import { mulberry32 } from '../src/core/fit/ransac'
import { english, type Words } from '../src/i18n'
import { alignmentPreview, useStore, type Element } from '../src/state/store'

/** Where the part lies on the scanner: well turned, and well off. */
const POSE: Rigid = (() => {
  const m = rigidFromAxisAngle([1, -2, 0.5], 2.1)
  m.t.set([340, -125, 60])
  return m
})()
const apply = (m: Rigid, p: Vec3): Vec3 => {
  const out = new Float64Array(3)
  rigidApply(m, ...p, out)
  return [out[0], out[1], out[2]]
}
/** A reference measured where the scanner has the part, `error` off its
 *  nominal place in the drawing's coordinates. */
const ref = (nominal: Vec3, hold: HoldId = 'xyz', error: Vec3 = [0, 0, 0], weight = 1, dir?: Vec3): AlignReference => ({
  at: apply(rigidInvert(POSE), nominal.map((v, k) => v + error[k]) as Vec3),
  nominal,
  hold: holdDirections(hold, dir),
  weight,
})
const why = (run: () => unknown): string => {
  try {
    run()
  } catch (e) {
    return english((e as { words: Words }).words)
  }
  throw new Error('It was not refused.')
}
const offPose = (m: Rigid): { deg: number; mm: number } => {
  const d = rigidCompose(m, rigidInvert(POSE))
  return { deg: (rigidRotationAngle(d) * 180) / Math.PI, mm: Math.hypot(...d.t) }
}

describe('a part laid on reference points', () => {
  it('finds the pose from three points, wherever the part lay', () => {
    const { rigid, rms, residuals } = computeReferenceAlignment([ref([0, 0, 0]), ref([200, 0, 0]), ref([0, 80, 20])])
    expect(offPose(rigid).deg).toBeLessThan(1e-6)
    expect(offPose(rigid).mm).toBeLessThan(1e-6)
    expect(rms).toBeLessThan(1e-8)
    expect(residuals).toHaveLength(3)
  })

  it('meets a 3-2-1 exactly, whatever the free directions say', () => {
    // Three held in Z, two in Y, one in X; each is off only where it is free.
    const refs = [
      ref([0, 0, 0], 'xyz'),
      ref([200, 0, 0], 'yz', [1.5, 0, 0]),
      ref([50, 90, 0], 'z', [-0.8, 0.6, 0]),
    ]
    const { rigid, residuals, rms } = computeReferenceAlignment(refs)
    expect(rms).toBeLessThan(1e-9)
    expect(offPose(rigid).deg).toBeLessThan(1e-6)
    expect(residuals[1].held).toBeLessThan(1e-9)
    residuals[1].off.forEach((v, k) => expect(v).toBeCloseTo([1.5, 0, 0][k], 8))
    residuals[2].off.forEach((v, k) => expect(v).toBeCloseTo([-0.8, 0.6, 0][k], 8))
  })

  it('shares an error out among more than are needed, and names it at each', () => {
    // Four corners in one plane, one 0.4 high: least squares lays the plane
    // 0.1 off at all four, alternately.
    const corners: Vec3[] = [[0, 0, 0], [100, 0, 0], [100, 100, 0], [0, 100, 0]]
    const refs = corners.map((c, i) => ref(c, 'xyz', i === 2 ? [0, 0, 0.4] : [0, 0, 0]))
    const { residuals } = computeReferenceAlignment(refs)
    residuals.forEach((r, i) => expect(r.off[2]).toBeCloseTo(i % 2 ? -0.1 : 0.1, 4))
    residuals.forEach((r) => expect(r.held).toBeCloseTo(0.1, 4))
  })

  it('lets a heavier reference have its way, and a weight of nought only be read', () => {
    const corners: Vec3[] = [[0, 0, 0], [100, 0, 0], [100, 100, 0], [0, 100, 0]]
    const at = (weight: number) => computeReferenceAlignment(corners.map((c, i) => ref(c, 'xyz', i === 2 ? [0, 0, 0.4] : [0, 0, 0], i === 2 ? weight : 1)))
    expect(Math.abs(at(100).residuals[2].off[2])).toBeLessThan(0.01)
    const read = at(0)
    expect(read.residuals[2].off[2]).toBeCloseTo(0.4, 6)
    expect(read.rms).toBeLessThan(1e-8)
    expect(offPose(read.rigid).mm).toBeLessThan(1e-6)
  })

  it('holds a point along a direction of its own', () => {
    const slope: Vec3 = [1, 0, 1]
    // Slides along the slope, stands 0 off it.
    const refs = [ref([0, 0, 0]), ref([200, 0, 0], 'yz'), ref([60, 90, 30], 'dir', [0.3, 0.2, -0.3], 1, slope)]
    const { rigid, residuals } = computeReferenceAlignment(refs)
    expect(offPose(rigid).deg).toBeLessThan(1e-6)
    expect(residuals[2].held).toBeLessThan(1e-9)
    expect(why(() => holdDirections('dir', [0, 0, 0]))).toMatch(/not all zero/)
  })

  it('comes within the noise of a real reading', () => {
    const rand = mulberry32(5)
    const jitter = (): Vec3 => [0, 1, 2].map(() => 0.02 * (rand() - 0.5)) as Vec3
    const balls: Vec3[] = [[0, 0, 0], [150, 10, 0], [140, 95, 30], [-5, 100, 10], [70, 50, 60]]
    const { rigid, rms } = computeReferenceAlignment(balls.map((b) => ref(b, 'xyz', jitter())))
    expect(rms).toBeLessThan(0.01)
    expect(offPose(rigid).deg).toBeLessThan(0.01)
  })

  it('refuses too few, by the freedom they leave open', () => {
    expect(why(() => computeReferenceAlignment([ref([0, 0, 0]), ref([100, 0, 0]), ref([50, 0, 0])]))).toMatch(/leave the part free: turning about X\./)
    expect(why(() => computeReferenceAlignment([ref([0, 0, 0], 'z'), ref([100, 0, 0], 'z'), ref([50, 80, 0], 'z')]))).toMatch(
      /free: moving along X, moving along Y, turning about Z\./,
    )
    expect(why(() => computeReferenceAlignment([ref([0, 0, 0], 'yz'), ref([100, 0, 0], 'yz'), ref([50, 80, 0], 'z')]))).toMatch(/free: moving along X\./)
    expect(why(() => computeReferenceAlignment([ref([0, 0, 0]), ref([0, 0, 100]), ref([50, 80, 0], 'xyz', [0, 0, 0], 0)]))).toMatch(/free: turning about Z\./)
    expect(why(() => computeReferenceAlignment([ref([0, 0, 0], 'xyz', [0, 0, 0], 0)]))).toMatch(/weight 0/)
  })

  it('refuses measured points that stand on one another', () => {
    const refs = [ref([0, 0, 0]), ref([100, 0, 0]), ref([0, 80, 0])]
    refs[2] = { ...refs[2], at: refs[1].at }
    expect(why(() => computeReferenceAlignment(refs))).toMatch(/on one line/)
  })
})

describe('what holds leave open', () => {
  const holds = (...h: [Vec3, Vec3][]): Hold[] => h.map(([at, dir]) => ({ at, dir }))
  it('names a direction that is none of the axes by its figures', () => {
    const s = Math.SQRT1_2
    // Everything but the slide along (1, 1, 0).
    const across: Vec3 = [s, -s, 0]
    const open = openFreedoms(holds([[0, 0, 0], across], [[10, 10, 0], across], [[0, 0, 10], across], [[0, 0, 0], [0, 0, 1]], [[10, 0, 0], [0, 0, 1]], [[0, 10, 0], [0, 0, 1]]), 1e-4)!
    expect(open.turns).toEqual([])
    expect(english(freedomWords(open))).toBe('moving along (0.71, 0.71, 0.00)')
  })
  it('leaves everything open with no holds, and nothing with six well placed', () => {
    expect(openFreedoms([], 1e-4)).toEqual({ moves: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], turns: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] })
    expect(
      openFreedoms(holds([[0, 0, 0], [0, 0, 1]], [[10, 0, 0], [0, 0, 1]], [[0, 10, 0], [0, 0, 1]], [[0, 0, 0], [0, 1, 0]], [[10, 0, 0], [0, 1, 0]], [[0, 0, 0], [1, 0, 0]]), 1e-4),
    ).toBeNull()
  })

  const told = { sigma: 0.01, usedPoints: 1000, regionSize: 1000, formError: 0.05 }
  const bore: CylinderFit = { kind: 'cylinder', center: [40, 0, 0], axis: [0, 0, 1], radius: 5, length: 10, coverage: 360, ...told }
  const base: PlaneFit = { kind: 'plane', center: [0, 0, 0], normal: [0, 0, 1], basisU: [1, 0, 0], basisV: [0, 1, 0], extentU: 50, extentV: 50, ...told }
  const ball: SphereFit = { kind: 'sphere', center: [0, 0, 0], radius: 8, ...told }
  /** Points about a fit, noisy, as its region holds them. */
  const points = (fit: CylinderFit | PlaneFit | SphereFit): Float32Array => {
    const rand = mulberry32(3)
    const out: number[] = []
    for (let i = 0; i < 3000; i++) {
      const [a, b, e] = [2 * Math.PI * rand(), 2 * rand() - 1, 0.05 * (rand() - 0.5)]
      if (fit.kind === 'plane') out.push(50 * (2 * rand() - 1), 50 * b, e)
      else if (fit.kind === 'cylinder') out.push(40 + (5 + e) * Math.cos(a), (5 + e) * Math.sin(a), 5 * b)
      else out.push((8 + e) * Math.sqrt(1 - b * b) * Math.cos(a), (8 + e) * Math.sqrt(1 - b * b) * Math.sin(a), (8 + e) * b)
    }
    return Float32Array.from(out)
  }
  const left = (...fits: (CylinderFit | PlaneFit | SphereFit)[]) => {
    const open = openFreedoms(fits.flatMap((f) => surfaceHolds(points(f), f)!), 1e-3)
    return open ? english(freedomWords(open)) : null
  }
  it('reads what fitted surfaces hold off their shapes, not their noise', () => {
    expect(left(base)).toBe('moving along X, moving along Y, turning about Z')
    expect(left(bore)).toBe('moving along Z, turning about Z')
    expect(left(ball)).toBe('turning about X, turning about Y, turning about Z')
    expect(left(base, bore)).toBe('turning about Z')
    const other: CylinderFit = { ...bore, center: [-40, 0, 0] }
    const moved = points(bore).map((v, i) => (i % 3 === 0 ? v - 80 : v))
    expect(openFreedoms([...surfaceHolds(points(base), base)!, ...surfaceHolds(points(bore), bore)!, ...surfaceHolds(moved, other)!], 1e-3)).toBeNull()
  })
  it('gives a cone and a torus normals of their own, and a circle none', () => {
    const cone = surfaceHolds(Float32Array.from([10, 0, 0]), { kind: 'cone', center: [0, 0, 0], axis: [0, 0, 1], halfAngle: 45, radius: 10, radius1: 5, radius2: 15, length: 10, coverage: 360, ...told })!
    cone[0].dir.forEach((v, k) => expect(v).toBeCloseTo([Math.SQRT1_2, 0, -Math.SQRT1_2][k], 9))
    const torus = surfaceHolds(Float32Array.from([20, 0, 3]), { kind: 'torus', center: [0, 0, 0], axis: [0, 0, 1], majorRadius: 20, minorRadius: 3, tubeCoverage: 360, spineCoverage: 360, ...told })!
    torus[0].dir.forEach((v, k) => expect(v).toBeCloseTo([0, 0, 1][k], 9))
    expect(surfaceHolds(new Float32Array(3), { kind: 'circle', center: [0, 0, 0], normal: [0, 0, 1], radius: 4, ...told })).toBeNull()
  })
})

describe('a coordinate system made by hand', () => {
  it('lays its zero point, its Z and its X on the global ones', () => {
    const m = computeFrameAlignment({ origin: [10, 20, 30], z: [0, 3, 0], x: [0, 0, -2] })
    apply(m, [10, 20, 30]).forEach((v) => expect(v).toBeCloseTo(0, 9))
    apply(m, [10, 25, 30]).forEach((v, k) => expect(v).toBeCloseTo([0, 0, 5][k], 9))
    apply(m, [10, 20, 25]).forEach((v, k) => expect(v).toBeCloseTo([5, 0, 0][k], 9))
    // Never a mirror image.
    apply(m, [11, 20, 30]).forEach((v, k) => expect(v).toBeCloseTo([0, -1, 0][k], 9))
  })
  it('keeps Z and squares X to it', () => {
    const m = computeFrameAlignment({ origin: [0, 0, 0], z: [0, 0, 1], x: [1, 0, 0.2] })
    expect(rigidRotationAngle(m)).toBeLessThan(1e-9)
  })
  it('turns no further than Z asks without an X, and puts back a known pose', () => {
    const tilt = computeFrameAlignment({ origin: [0, 0, 0], z: [0.1, 0, 1], x: null })
    expect((rigidRotationAngle(tilt) * 180) / Math.PI).toBeCloseTo((Math.atan(0.1) * 180) / Math.PI, 6)
    const back = rigidInvert(POSE)
    const at = apply(back, [0, 0, 0])
    const along = (d: Vec3): Vec3 => apply(back, d).map((v, k) => v - at[k]) as Vec3
    const m = computeFrameAlignment({ origin: at, z: along([0, 0, 1]), x: along([1, 0, 0]) })
    expect(offPose(m).deg).toBeLessThan(1e-5)
    expect(offPose(m).mm).toBeLessThan(1e-6)
  })
  it('refuses directions that make no frame', () => {
    expect(why(() => computeFrameAlignment({ origin: [0, 0, 0], z: [0, 0, 0], x: null }))).toMatch(/not all zero/)
    expect(why(() => computeFrameAlignment({ origin: [0, 0, 0], z: [0, 0, 1], x: [0, 0, -4] }))).toMatch(/parallel/)
  })
  it('moves what was measured with it', () => {
    const m = computeFrameAlignment({ origin: [40, 0, 0], z: [1, 0, 0], x: [0, 1, 0] })
    const p = Float32Array.from([40, 0, 0])
    rigidApplyToPoints(m, p)
    expect(Array.from(p).every((v) => Math.abs(v) < 1e-6)).toBe(true)
    const fit = transformFit({ kind: 'line', center: [40, 0, 0], dir: [1, 0, 0], length: 1, sigma: 0, usedPoints: 0, regionSize: 0 }, m)
    expect((fit as { dir: Vec3 }).dir[2]).toBeCloseTo(1, 9)
  })
})

describe('the box of reference points', () => {
  const point = (id: number, center: Vec3, kind = 'sphere') =>
    ({ id, kind, name: `Ball ${id}`, color: '#000000', status: 'done', visible: true, source: { type: 'picked' }, fit: { kind, center, radius: 5, normal: [0, 0, 1], sigma: 0, usedPoints: 0, regionSize: 0 } }) as unknown as Element
  const rows = () => useStore.getState().alignDraft!.references!

  it('takes a click on the scan into the row that asked, and an element into the first free one', () => {
    useStore.setState({ ...useStore.getInitialState(), fileName: 'part.stl', elements: [point(1, [1, 2, 3]), point(2, [4, 5, 6]), point(3, [0, 0, 0], 'plane')] }, true)
    const s = useStore.getState()
    s.startAlignment('references')
    expect(rows()).toHaveLength(3)
    s.beginReferencePick(1)
    s.addAlignmentPick([7, 8, 9], [0, 0, 1])
    expect(rows()[1].pick).toEqual([7, 8, 9])
    expect(useStore.getState().alignDraft!.pickSlot).toBeNull()
    s.selectAlignmentElement(1)
    s.selectAlignmentElement(2)
    // A face is no point.
    s.selectAlignmentElement(3)
    expect(rows().map((r) => r.ref)).toEqual([1, null, 2])
    // A second click takes it out again, and so does removing the element.
    s.selectAlignmentElement(1)
    s.removeElement(2)
    expect(rows().map((r) => r.ref)).toEqual([null, null, null])
    // A row still being filled in is not an error, only no answer yet.
    expect(alignmentPreview(useStore.getState().alignDraft!, [], 50, null)).toMatchObject({ preview: null, error: null })
    s.cancelAlignment()
    expect(useStore.getState().alignDraft).toBeNull()
  })
})
