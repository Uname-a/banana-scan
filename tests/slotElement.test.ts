// SPDX-License-Identifier: AGPL-3.0-only
// A slot as an element among the others: typed in, built on, moved and
// scaled, measured and toleranced, a datum, a target of a deviation map, and
// written to STEP and read back.
import { describe, expect, it } from 'vitest'
import { transformFit } from '../src/core/alignment'
import { datumFrame } from '../src/core/datumFrame'
import { computeElementDeviation, describeTarget, isDeviationTarget } from '../src/core/deviation/elementField'
import { rigidFromAxisAngle } from '../src/core/deviation/rigid'
import { evaluateDimension, resolveDimensionType } from '../src/core/dimensions'
import { creationMethod, evaluateConstruction } from '../src/core/elements/construct'
import { providesRole } from '../src/core/elements/refs'
import { buildStepFile } from '../src/core/exportStep'
import { slotOf, slotResidual } from '../src/core/fit/slot'
import { parseSTEP } from '../src/core/parsers/step'
import { scaleFit, scaleSource } from '../src/core/scanScale'
import { cutAxisOf } from '../src/core/section/frame'
import { formatPrimary } from '../src/core/summary'
import type { CircleFit, CylinderFit, FitData, LineFit, PlaneFit, PointFit, SlotFit, Vec3 } from '../src/core/types'
import { english } from '../src/i18n'
import { transformSource } from '../src/state/elementModel'
import { openEdgeCount } from './helpers'
import { stepBuffer } from './stepFixtures'

const stats = { sigma: 0, usedPoints: 0, regionSize: 0 }
const SLOT: SlotFit = { kind: 'slot', center: [10, 5, -3], axis: [0, 0, 1], dir: [1, 0, 0], length: 24, width: 8, depth: 6, endCoverage: [180, 180], ...stats }
const seen = { sigma: 0.01, usedPoints: 4000, regionSize: 4000, residualMin: -0.02, residualMax: 0.03 }
const COORDS = [24, 8, 6, 0, 0, 1, 1, 0, 0, 10, 5, -3]
const build = (method: string, refs: FitData[], params: number[] = []) => evaluateConstruction(method, refs, params, 100)
const plane = (center: Vec3, normal: Vec3): PlaneFit => {
  const u: Vec3 = Math.abs(normal[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]
  const v: Vec3 = [normal[1] * u[2] - normal[2] * u[1], normal[2] * u[0] - normal[0] * u[2], normal[0] * u[1] - normal[1] * u[0]]
  return { kind: 'plane', center, normal, basisU: u, basisV: v, extentU: 20, extentV: 20, ...stats }
}
const cylinder = (center: Vec3, axis: Vec3 = [0, 0, 1]): CylinderFit => ({ kind: 'cylinder', center, axis, radius: 5, length: 20, coverage: 360, ...stats })
const close = (a: readonly number[], b: readonly number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 9))

describe('a slot built and built on', () => {
  it('is typed in by its sizes, its directions and its centre', () => {
    expect(build('slot-coords', [], COORDS)).toEqual(SLOT)
    // A length that is not quite across the depth is squared to it.
    const tilted = build('slot-coords', [], [24, 8, 6, 0, 0, 2, 1, 0, 0.1, 0, 0, 0]) as SlotFit
    close(tilted.axis, [0, 0, 1])
    close(tilted.dir, [1, 0, 0])
    const wrong = (at: number, v: number) => () => build('slot-coords', [], COORDS.map((c, i) => (i === at ? v : c)))
    expect(wrong(0, 7)).toThrow(/at least as long as it is wide/)
    expect(wrong(1, 0)).toThrow(/larger than zero/)
    expect(wrong(4, NaN)).toThrow(/two directions/)
    expect(wrong(5, 0)).toThrow(/direction/i)
    expect(() => build('slot-coords', [], [24, 8, 6, 1, 0, 0, 1, 0, 0, 0, 0, 0])).toThrow(/across it/)
  })

  it('gives its centre, its axis, its centre line and its middle plane', () => {
    expect((build('point-center', [SLOT]) as PointFit).center).toEqual([10, 5, -3])
    expect(creationMethod('point', 'point-center').slots[0].kinds).toContain('slot')
    const axis = build('line-axis', [SLOT]) as LineFit
    close(axis.dir, [0, 0, 1])
    close(axis.center, [10, 5, -3])
    const along = build('line-slot-length', [SLOT]) as LineFit
    close(along.dir, [1, 0, 0])
    expect(along.length).toBeGreaterThanOrEqual(24)
    const middle = build('plane-slot-middle', [SLOT]) as PlaneFit
    close(middle.normal.map(Math.abs), [0, 1, 0])
    close(middle.center, [10, 5, -3])
    expect([providesRole('slot', 'axis'), providesRole('slot', 'point'), providesRole('slot', 'plane')]).toEqual([true, true, false])
    for (const method of ['line-slot-length', 'plane-slot-middle']) expect(() => build(method, [cylinder([0, 0, 0])])).toThrow(/has to be a slot/)
  })

  it('moves and scales with the part, typed in as fitted', () => {
    const m = rigidFromAxisAngle([0, 0, 1], Math.PI / 2)
    m.t.set([1, 2, 3])
    const moved = transformFit(SLOT, m) as SlotFit
    close(moved.center, [-4, 12, 0])
    close(moved.dir, [0, 1, 0])
    expect(moved.length).toBe(24)
    const source = transformSource({ type: 'constructed', method: 'slot-coords', refs: [], params: COORDS }, m) as { params: number[] }
    const again = build('slot-coords', [], source.params) as SlotFit
    close(again.center, moved.center)
    close(again.dir, moved.dir)
    const big = scaleFit(SLOT, 2) as SlotFit
    expect([big.length, big.width, big.depth, ...big.center]).toEqual([48, 16, 12, 20, 10, -6])
    expect(big.dir).toEqual(SLOT.dir)
    const typed = scaleSource({ type: 'constructed', method: 'slot-coords', refs: [], params: COORDS }, 2) as { params: number[] }
    expect(build('slot-coords', [], typed.params)).toEqual(big)
  })

  it('is cut square to its depth, the length across the sheet', () => {
    const cut = cutAxisOf(SLOT)!
    close(cut.dir, [0, 0, 1])
    close(cut.basisU!, [1, 0, 0])
  })
})

describe('a slot measured', () => {
  it('has its length and its width as dimensions, with the range and an end not seen', () => {
    expect(evaluateDimension('size-slot-length', [SLOT])).toMatchObject({ raw: 24, value: '24.000 mm', anchor: SLOT.center })
    const w = evaluateDimension('size-slot-width', [{ ...SLOT, ...seen, endCoverage: [170, 80] }])
    expect(w.raw).toBe(8)
    close(w.range!, [7.96, 8.06])
    expect(w.warning).toBeUndefined()
    const l = evaluateDimension('size-slot-length', [{ ...SLOT, ...seen, endCoverage: [170, 80] }])
    expect(english(l.warning!)).toMatch(/Only 80° of the 180°/)
    expect(evaluateDimension('size-slot-width', [cylinder([0, 0, 0])]).invalid).toBeDefined()
    // Picking one alone offers a size of it, a cylinder keeps its diameter.
    expect(resolveDimensionType('size-diameter', ['slot'])).toBe('size-slot-length')
    expect(resolveDimensionType('size-slot-width', ['cylinder'])).toBe('size-diameter')
    expect(formatPrimary(SLOT)).toBe('24.000 × 8.000 mm')
    expect(formatPrimary(SLOT, 'in')).toBe('0.9449 × 0.3150 in')
  })

  it('is as far from a hole as their axes, and stands square to its face', () => {
    expect(evaluateDimension('dist-axis-axis', [SLOT, cylinder([0, 5, 40])]).raw).toBeCloseTo(10, 9)
    expect(evaluateDimension('dist-axis-plane', [SLOT, plane([0, 0, 0], [0, 1, 0])]).raw).toBeCloseTo(5, 9)
  })

  it('is positioned by its axis, as a hole is, and warns of an end not seen', () => {
    const f: SlotFit = { ...SLOT, ...seen, center: [10.03, 5.04, -3] }
    const frame = [plane([0, 0, 0], [0, 0, 1]), plane([0, 0, 0], [0, 1, 0]), plane([0, 0, 0], [1, 0, 0])]
    const v = evaluateDimension('loc-position', [f, ...frame], { position: { at: datumBasic(frame, SLOT.center) } })
    expect(v.raw).toBeCloseTo(0.1, 6)
    const weak = evaluateDimension('loc-position', [{ ...f, endCoverage: [60, 170] }, ...frame], { position: { at: datumBasic(frame, SLOT.center) } })
    expect(english(weak.warning!)).toMatch(/Only 60° of the 180°/)
  })

  it('sets a datum frame as a hole does', () => {
    const face = plane([0, 0, 0], [0, 0, 1])
    const bySlot = datumFrame([face, cylinder([0, 0, 0]), SLOT])
    const byHole = datumFrame([face, cylinder([0, 0, 0]), cylinder(SLOT.center)])
    expect(bySlot).toEqual(byHole)
    expect('open' in bySlot && bySlot.open).toEqual([])
  })

  it('is a target the scan is mapped against', () => {
    const positions = Float32Array.from([10, 9.1, -3, 22.2, 5, -3, 10, 9, 30])
    const normals = Float32Array.from([0, 1, 0, 1, 0, 0, 0, 1, 0])
    const v = computeElementDeviation(SLOT, positions, normals, { side: 1, maxNormalDeviation: 1 })
    expect(v[0]).toBeCloseTo(0.1, 5)
    expect(v[1]).toBeCloseTo(0.2, 5)
    // Past the slot as drawn.
    expect(v[2]).toBeNaN()
    expect(isDeviationTarget(SLOT)).toBe(true)
    expect(english(describeTarget(SLOT))).toBe('slot, 24.000 × 8.000 mm')
  })
})

/** The coordinates of a place in the frame of a control frame's datums. */
function datumBasic(datums: FitData[], p: Vec3): Vec3 {
  const f = datumFrame(datums)
  if ('problem' in f) throw new Error(f.problem)
  return f.axes.map((e) => e.reduce((s, c, k) => s + c * (p[k] - f.origin[k]), 0)) as Vec3
}

describe('a slot in STEP', () => {
  it('comes back as a closed body of the fitted sizes', () => {
    const fit: SlotFit = { ...SLOT, axis: [0.6, 0, 0.8], dir: [0, 1, 0] }
    const { mesh, info } = parseSTEP(stepBuffer(buildStepFile([{ name: 'Slot 1', fit }], 'scan.stl', '2026-08-16T12:00:00', 'solids')))
    expect(info.warning).toBeNull()
    expect(info.unsound).toBe(false)
    expect(openEdgeCount(mesh.indices!)).toBe(0)
    const s = slotOf(fit)
    let along = 0, down = 0
    for (let i = 0; i < mesh.positions.length; i += 3) {
      const [x, y, z] = mesh.positions.subarray(i, i + 3)
      const d = [x - fit.center[0], y - fit.center[1], z - fit.center[2]]
      const off = slotResidual(s, x, y, z)
      const depth = Math.abs(0.6 * d[0] + 0.8 * d[2])
      expect(off).toBeLessThan(info.surfaceDeviation + 1e-4)
      // Off the wall only over the two lids.
      if (depth < 2.999) expect(off).toBeGreaterThan(-info.surfaceDeviation - 1e-4)
      along = Math.max(along, Math.abs(d[1]))
      down = Math.max(down, depth)
    }
    expect(along).toBeCloseTo(12, 1)
    expect(down).toBeCloseTo(3, 4)
  })

  it('is written as surfaces beside a circle too', () => {
    const circle: CircleFit = { kind: 'circle', center: [0, 0, 0], normal: [0, 0, 1], radius: 3, ...stats }
    const text = buildStepFile([{ name: 'Slot 1', fit: SLOT }, { name: 'Circle 1', fit: circle }], 'scan.stl', '2026-08-16T12:00:00', 'surfaces')
    expect(text.match(/RECTANGULAR_TRIMMED_SURFACE\('Slot 1/g)).toHaveLength(4)
  })
})
