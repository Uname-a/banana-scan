// SPDX-License-Identifier: AGPL-3.0-only
// The mean of several planes, a line parallel to another, and the scan's
// furthest point and plane along a direction: their geometry, what they are
// said to be, how they are filled in the box and by an agent, and that they
// follow what they are made from — the furthest place found once, turned
// about when its direction moves, looked for again when it is chosen anew.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { creationMethod, describeConstruction, evaluateConstruction, scanFreeMethods, slotAt, slotCount } from '../src/core/elements/construct'
import { furthestAlong } from '../src/core/geometry/furthest'
import { scaleSource } from '../src/core/scanScale'
import { english } from '../src/i18n'
import type { FitData, LineFit, PlaneFit, PointFit, SphereFit, Vec3 } from '../src/core/types'
import { reevaluateConstructions, transformSource, unlinkedSource } from '../src/state/elementModel'
import { originPickOf } from '../src/state/originPick'
import { useStore } from '../src/state/store'
import { refused, run, startHeadless, stlBytes, type Headless } from './commandKit'
import { boxMesh } from './helpers'

const stats = { sigma: 0, usedPoints: 0, regionSize: 0 }
const plane = (center: Vec3, normal: Vec3, extent = 10): PlaneFit => {
  const l = Math.hypot(...normal)
  const u: Vec3 = Math.abs(normal[0] / l) < 0.9 ? [1, 0, 0] : [0, 1, 0]
  return { kind: 'plane', center, normal: [normal[0] / l, normal[1] / l, normal[2] / l], basisU: u, basisV: u, extentU: extent, extentV: extent, ...stats }
}
const line = (center: Vec3, dir: Vec3, length = 20): LineFit => ({ kind: 'line', center, dir, length, ...stats })
const sphere = (center: Vec3, radius: number): SphereFit => ({ kind: 'sphere', center, radius, ...stats })
const build = (method: string, refs: FitData[], params: number[] = []) => evaluateConstruction(method, refs, params, 100)
const close = (a: readonly number[], b: readonly number[], digits = 9) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], digits))

describe('their geometry', () => {
  it('takes the mean of planes facing either way, each counting the same', () => {
    const m = build('plane-mean', [plane([0, 0, 1], [0, 0, 1], 4), plane([3, 0, 2], [0, 0, -1], 8), plane([0, 6, 6], [0, 0, 1])]) as PlaneFit
    close(m.normal, [0, 0, 1])
    close(m.center, [1, 2, 3])
    expect(m.extentU).toBe(10)
    // Two that lean opposite ways: midway between.
    close((build('plane-mean', [plane([0, 0, 0], [0.1, 0, 1]), plane([0, 0, 0], [-0.1, 0, 1])]) as PlaneFit).normal, [0, 0, 1])
    // Its own axes stay square to it.
    const leaning = build('plane-mean', [plane([0, 0, 0], [0.4, 0, 1]), plane([0, 0, 0], [0.2, 0.1, 1])]) as PlaneFit
    expect(leaning.basisU.reduce((s, v, i) => s + v * leaning.normal[i], 0)).toBeCloseTo(0, 12)
    expect(() => build('plane-mean', [plane([0, 0, 0], [0, 0, 1]), plane([0, 0, 0], [1, 0, 0])])).toThrow(/too many ways/)
  })

  it('runs a line parallel to another, or to an axis, through a point', () => {
    const l = build('line-parallel-point', [line([9, 9, 9], [0, 1, 0], 30), sphere([1, 2, 3], 5)]) as LineFit
    expect(l.center).toEqual([1, 2, 3])
    expect(l.dir).toEqual([0, 1, 0])
    expect(l.length).toBe(30)
  })

  it('stands at the furthest point on the side taken, a plane facing outward', () => {
    const found = [1, 2, 9, 4, 5, -7]
    const up = plane([0, 0, 0], [0, 0, 1])
    expect((build('point-furthest', [up], [1, ...found]) as PointFit).center).toEqual([1, 2, 9])
    expect((build('point-furthest', [up], [-1, ...found]) as PointFit).center).toEqual([4, 5, -7])
    const under = build('plane-furthest', [line([0, 0, 0], [0, 0, 1])], [-1, ...found]) as PlaneFit
    expect(under.center).toEqual([4, 5, -7])
    close(under.normal, [0, 0, -1])
    expect(() => build('point-furthest', [up], [0, ...found])).toThrow(/Enter 1/)
  })

  it('reads the furthest vertex both ways, of those given alone', () => {
    const p = Float32Array.from([0, 0, 0, 0, 0, 5, 1, 0, 9, 0, 0, 50])
    expect(furthestAlong(p, Uint32Array.from([0, 1, 2]), [0, 0, 2])).toEqual({ front: [1, 0, 9], back: [0, 0, 0] })
    expect(furthestAlong(p, Uint32Array.from([]), [0, 0, 1])).toBeNull()
    expect(furthestAlong(p, Uint32Array.from([0]), [0, 0, 0])).toBeNull()
  })

  it('says what each is made of', () => {
    const is = (method: string, names: string[], params: number[] = []) => english(describeConstruction(method, names, params))
    expect(is('plane-mean', ['A', 'B'])).toBe('mean of A and B')
    expect(is('plane-mean', ['A', 'B', 'C', 'D'])).toBe('mean of A, B, C and D')
    expect(is('plane-furthest', ['A'], [-1])).toMatch(/against A/)
    expect(is('line-parallel-point', ['A', 'P'])).toBe('parallel to A through P')
  })

  it('goes with the scan when it is moved or scaled, and is frozen by an unlink', () => {
    const source = { type: 'constructed' as const, method: 'plane-furthest', refs: [1], params: [-1, 1, 2, 3, 4, 5, 6] }
    // A quarter turn about Z and 10 up.
    const moved = transformSource(source, { r: Float64Array.from([0, -1, 0, 1, 0, 0, 0, 0, 1]), t: Float64Array.from([0, 0, 10]) })
    if (moved.type !== 'constructed') throw new Error('not constructed')
    close(moved.params, [-1, -2, 1, 13, -5, 4, 16])
    const scaled = scaleSource(source, 2)
    expect(scaled.type === 'constructed' && scaled.params).toEqual([-1, 2, 4, 6, 8, 10, 12])
    const frozen = unlinkedSource({ id: 2, kind: 'plane', name: 'End', color: '#fff', status: 'done', visible: true, source, fit: build('plane-furthest', [plane([0, 0, 0], [0, 0, 1])], source.params) })
    expect(frozen).toMatchObject({ method: 'plane-coords', refs: [] })
  })

  it('needs the scan for the furthest place alone', () => {
    expect(scanFreeMethods('plane').map((m) => m.id)).toContain('plane-mean')
    expect(scanFreeMethods('plane').map((m) => m.id)).not.toContain('plane-furthest')
  })
})

interface El { id: number; name: string; fit?: { center: Vec3; normal?: Vec3; dir?: Vec3 }; source: { method: string; refs: number[]; params: number[] } }
let headless: Headless

describe('made in the app', () => {
  beforeAll(async () => {
    headless = await startHeadless()
    // 40 × 40 × 40 about the origin.
    await run('scan.open', { bytes: stlBytes(boxMesh(40, 8)), name: 'box.stl', discard: true })
  }, 60_000)
  afterAll(() => headless.stop())
  beforeEach(() => {
    const s = useStore.getState()
    s.elements.forEach((e) => useStore.getState().removeElement(e.id))
  })
  const make = async (kind: string, method: string, rest: Record<string, unknown>) => (await run<{ element: El }>('element.construct', { kind, method, ...rest })).element
  const at = (z: number, nx = 0) => make('plane', 'plane-coords', { params: [nx, 0, 1, 0, 0, z] })

  it('means as many planes as are given, and follows them', async () => {
    const [a, b, c] = [await at(1), await at(2), await at(6)]
    const mean = await make('plane', 'plane-mean', { refs: [a.name, b.name, c.name] })
    expect(mean.source.refs).toEqual([a.id, b.id, c.id])
    close(mean.fit!.center, [0, 0, 3])
    // One of its planes moved: it moves.
    const els = useStore.getState().elements.map((e) => (e.id === c.id && e.source.type === 'constructed' ? { ...e, source: { ...e.source, params: [0, 0, 1, 0, 0, 12] } } : e))
    close(reevaluateConstructions(els, 40).find((e) => e.id === mean.id)!.fit!.center, [0, 0, 5])
    expect((await refused('element.construct', { kind: 'plane', method: 'plane-mean', refs: [a.name] })).message).toMatch(/2 or more/)
    expect((await refused('element.construct', { kind: 'plane', method: 'plane-mean', refs: [a.name, b.name, a.name] })).message).toMatch(/named twice/)
    // A coordinate plane by its name is the element already made of it,
    // whatever that is called.
    const zero = await make('plane', 'plane-coords', { params: [0, 0, 1, 0, 0, 0], name: 'Origin' })
    const count = useStore.getState().elements.length
    for (const refs of [['XY', zero.name], [zero.name, a.name, 'XY'], ['XY', a.name, 'XY'], ['XZ', 'XZ']]) {
      expect((await refused('element.construct', { kind: 'plane', method: 'plane-mean', refs })).message, refs.join()).toMatch(/(Origin|XZ plane) is named twice/)
    }
    expect(useStore.getState().elements.length).toBe(count)
    expect((await make('plane', 'plane-mean', { refs: ['XY', a.name] })).source.refs).toEqual([zero.id, a.id])
  })

  it('finds the furthest place both ways, on a marked surface, and turns with its direction', async () => {
    const top = await make('plane', 'plane-furthest', { refs: ['XY'] })
    close(top.fit!.center.slice(2), [20])
    close(top.fit!.normal!, [0, 0, 1])
    const under = await make('point', 'point-furthest', { refs: ['XY'], params: { side: -1 } })
    close(under.fit!.center.slice(2), [-20])
    // Along an axis.
    const x = await make('line', 'line-coords', { params: [1, 0, 0, 0, 0, 0, 10] })
    close((await make('point', 'point-furthest', { refs: [x.name] })).fit!.center.slice(0, 1), [20])
    // On the vertices given alone.
    const low = await run<{ vertices: number[] }>('scan.query', { box: { min: [-30, -30, -30], max: [30, 30, -10] }, limit: 1000 })
    const confined = await make('point', 'point-furthest', { refs: ['XY'], vertices: low.vertices })
    expect(confined.fit!.center[2]).toBeLessThanOrEqual(-10 + 1e-6)
    // Its direction leaning: the plane leans with it, about the point found.
    const leaning = await at(0, 0.1)
    const end = await make('plane', 'plane-furthest', { refs: [leaning.name] })
    const before = end.fit!.center
    const els = useStore.getState().elements.map((e) => (e.id === leaning.id && e.source.type === 'constructed' ? { ...e, source: { ...e.source, params: [0, 0, 1, 0, 0, 0] } } : e))
    const after = reevaluateConstructions(els, 40).find((e) => e.id === end.id)!.fit as PlaneFit
    close(after.center, before)
    close(after.normal, [0, 0, 1])
  })

  it('is filled in the box: one slot more than are filled, the direction chosen anew looked along anew', async () => {
    const [a, b, c] = [await at(1), await at(2), await at(3)]
    const x = await make('line', 'line-coords', { params: [1, 0, 0, 0, 0, 0, 10] })
    const s = () => useStore.getState()
    headless.session.measure.startDraft('plane')
    s().setDraftMethod('plane-mean')
    const m = creationMethod('plane', 'plane-mean')
    expect(slotCount(m, s().draft!.refs)).toBe(2)
    s().setDraftRef(0, a.id)
    s().setDraftRef(1, b.id)
    expect(s().draft!.status).toBe('ready')
    expect(slotCount(m, s().draft!.refs)).toBe(3)
    expect(english(slotAt(m, 2)!.label)).toBe('Plane 3')
    s().setDraftRef(2, c.id)
    close(s().draft!.fit!.center, [0, 0, 2])
    // The first taken out: the others drawn together, still a mean of two.
    s().setDraftRef(0, null)
    expect(s().draft!.refs).toEqual([b.id, c.id])
    // The Origin rows fill the slot past the last.
    const offer = originPickOf(s(), { setDraftRef: s().setDraftRef, setSectionDraftRef: () => {} })!
    offer.pick('z')
    expect(s().draft!.refs).toHaveLength(3)
    expect(() => originPickOf(s(), { setDraftRef: s().setDraftRef, setSectionDraftRef: () => {} })!.title('z')).not.toThrow()

    s().setDraftMethod('plane-furthest')
    const ready = async () => {
      for (let i = 0; i < 200 && s().draft!.status !== 'ready'; i++) await new Promise((r) => setTimeout(r, 10))
      return s().draft!
    }
    s().setDraftRef(0, a.id)
    close((await ready()).fit!.center.slice(2), [20])
    // The other side needs no second look.
    s().setDraftParam(0, -1)
    expect(s().draft!.status).toBe('ready')
    close(s().draft!.fit!.center.slice(2), [-20])
    s().setDraftRef(0, x.id)
    expect(s().draft!.fit).toBeUndefined()
    close((await ready()).fit!.center.slice(0, 1), [-20])
    s().cancelDraft()
  })
})
