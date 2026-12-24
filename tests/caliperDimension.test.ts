// SPDX-License-Identifier: AGPL-3.0-only
// The caliper as a dimension: put by command and by clicks, listed, limited
// and reported like the others, carried with the part when that is moved or
// scaled, and kept in a project.
import * as THREE from 'three'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { attachSurfaceScene, caliperReader } from '../src/app/surfaces'
import { buildMeshGraph } from '../src/core/geometry/buildGraph'
import { evaluateDimensions, judgeValue, type Dimension } from '../src/core/dimensions'
import { buildSummary } from '../src/core/summary'
import { buildSolidIndex } from '../src/core/thickness/thickness'
import { english } from '../src/i18n'
import { dimHolds } from '../src/state/historyStore'
import { usePrefs } from '../src/state/prefsStore'
import { useStore } from '../src/state/store'
import type { SceneManager } from '../src/viewer/SceneManager'
import { boxMesh } from './helpers'
import { refused, run, startHeadless, stlBytes, type Headless } from './commandKit'

type Vec3 = [number, number, number]
interface Row {
  dimension: {
    id: number; name: string; type: string; value: number; unit: string; detail?: string; warning?: string; refs: number[]
    verdict?: { pass: boolean }
    caliper: { mode: string; direction: unknown; width: number; opposite: Vec3; oppositeFound: boolean; along: Vec3; mean: number; jaws: { contact: Vec3; points: number; spread: number; offSquare: number }[] }
  }
}

const SOUP = boxMesh(40, 40)

/** A stage with the scan on it, carried by `move`. */
function stage(move: (p: Vec3) => Vec3 = (p) => p): void {
  const soup = SOUP.slice()
  for (let i = 0; i < soup.length; i += 3) soup.set(move([soup[i], soup[i + 1], soup[i + 2]]), i)
  const g = buildMeshGraph({ kind: 'soup', positions: soup })
  const index = Uint32Array.from(g.indices)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(g.positions, 3))
  geometry.setAttribute('normal', new THREE.BufferAttribute(g.normals, 3))
  ;(geometry as { boundsTree?: unknown }).boundsTree = buildSolidIndex(g.positions, index)
  geometry.setIndex(new THREE.BufferAttribute(index, 1))
  attachSurfaceScene(() => ({ scanGeometry: () => geometry, markingChannel: () => ({}) }) as unknown as SceneManager)
}

let headless: Headless
beforeAll(async () => {
  headless = await startHeadless()
})
afterAll(() => {
  attachSurfaceScene(() => null)
  headless.stop()
})
beforeEach(async () => {
  await run('scan.open', { bytes: stlBytes(SOUP), name: 'box.stl', discard: true })
  stage()
})

const store = () => useStore.getState()
const read = () => evaluateDimensions(store().dimensions, store().elements, undefined, 'mm', caliperReader)

describe('dimension.caliper', () => {
  it('reads the part at one spot with no element made, as one undo step', async () => {
    const { dimension: d } = await run<Row>('dimension.caliper', { at: { point: [3, 4, 20] }, width: 6, limit: { kind: 'band', nominal: 40, plus: 0.05, minus: 0.05 } })
    expect(d).toMatchObject({ name: 'Caliper 1', type: 'caliper', unit: 'mm', refs: [], verdict: { pass: true } })
    expect(d.value).toBeCloseTo(40, 4)
    expect(d.caliper).toMatchObject({ mode: 'outside', direction: 'normal', width: 6, oppositeFound: true })
    expect(d.caliper.opposite[2]).toBeCloseTo(-20, 4)
    expect(d.caliper.along[2]).toBeCloseTo(1, 6)
    expect(d.caliper.jaws[0].points).toBeGreaterThan(20)
    expect(store().dimDraft).toBeNull()
    await run('history.undo')
    expect(store().dimensions).toHaveLength(0)
    await run('history.redo')
    expect(read()[0].value.raw).toBeCloseTo(40, 4)
  })

  it('stands along an element, and goes when that does', async () => {
    const { element } = await run<{ element: { id: number; name: string } }>('element.fit', { kind: 'plane', at: { point: [0, 0, 20] } })
    const { dimension: d } = await run<Row>('dimension.caliper', { at: { point: [3, 4, 20] }, direction: { along: element.name }, name: 'Height here' })
    expect(d.name).toBe('Height here')
    expect(d.caliper.direction).toEqual({ element: element.id, square: false })
    expect((await refused('dimension.caliper', { at: { point: [3, 4, 20] }, direction: { across: element.name } })).message).toMatch(/no axis to stand across/)
    await run('element.remove', { element: element.id })
    expect(store().dimensions).toHaveLength(0)
  })

  it('refuses a spot with nothing to read, and is not a type of dimension.add', async () => {
    const no = await refused('dimension.caliper', { at: { point: [3, 4, 20] }, mode: 'inside' })
    expect(no.message).toBe('There is no wall opposite this one: the inside jaws need a gap.')
    expect(store().dimensions).toHaveLength(0)
    expect(store().dimDraft).toBeNull()
    expect((await refused('dimension.add', { refs: [1], type: 'caliper' })).code).toBe('invalid_input')
  })
})

describe('a caliper set up on the scan', () => {
  const up: Vec3 = [0, 0, 1]
  it('puts the first jaw, moves it on its own side, and takes the second by hand on the other', () => {
    store().startDimension('caliper')
    // Eight hundredths of the part's half diagonal, 34.6 mm.
    expect(store().dimDraft!.caliper).toMatchObject({ mode: 'outside', width: 3, a: null, b: null })
    expect(dimHolds(store().dimDraft)).toBe(false)
    store().commitDimension()
    expect(store().dimensions).toHaveLength(0)
    store().putCaliperJaw({ point: [0, 0, 20], normal: up })
    expect(dimHolds(store().dimDraft)).toBe(true)
    store().putCaliperJaw({ point: [1, 0, -20], normal: [0, 0, -1] })
    expect(store().dimDraft!.caliper!.b!.point).toEqual([1, 0, -20])
    store().putCaliperJaw({ point: [5, 5, 20], normal: up })
    expect(store().dimDraft!.caliper).toMatchObject({ a: { point: [5, 5, 20] }, b: null })
    store().setCaliper({ width: 4 })
    store().commitDimension()
    // The box stays open for the next one, set up the same, its jaws off.
    expect(store().dimDraft!.caliper).toMatchObject({ width: 4, a: null, b: null })
    store().cancelDimension()
    store().editDimension(store().dimensions[0].id)
    expect(store().dimDraft!.caliper).toMatchObject({ width: 4, a: { point: [5, 5, 20] }, pick: null })
    store().setCaliper({ pick: 'b' })
    store().putCaliperJaw({ point: [5, 5, -20], normal: [0, 0, -1] })
    store().commitDimension()
    expect(store().dimensions).toHaveLength(1)
    expect(store().dimensions[0].caliper!.b!.point).toEqual([5, 5, -20])
  })

  it('starts as wide as the last one, but not on a part that is no size for it', () => {
    usePrefs.getState().setCaliperWidth(5)
    store().startDimension('caliper')
    expect(store().dimDraft!.caliper!.width).toBe(5)
    usePrefs.getState().setCaliperWidth(500)
    store().startDimension('caliper')
    expect(store().dimDraft!.caliper!.width).toBe(3)
    usePrefs.setState({ caliperWidth: undefined })
  })
})

describe('a caliper on the list', () => {
  const at = (more: Partial<Dimension> = {}): Dimension => ({
    id: 1, type: 'caliper', name: 'Caliper 1', refs: [],
    caliper: { mode: 'outside', direction: { kind: 'normal' }, width: 6, a: { point: [3, 4, 20], normal: [0, 0, 1] }, b: null },
    ...more,
  })

  it('goes with the part when that is turned and moved, and when it is scaled', () => {
    useStore.setState({ dimensions: [at()] })
    // A quarter turn about x, and 7 mm along it.
    const turn = (p: Vec3): Vec3 => [p[0] + 7, -p[2], p[1]]
    store().applyAlignment({ r: Float64Array.from([1, 0, 0, 0, 0, -1, 0, 1, 0]), t: Float64Array.from([7, 0, 0]) })
    stage(turn)
    expect(store().dimensions[0].caliper!.a.point.map((v) => +v.toFixed(6))).toEqual([10, -20, 4])
    expect(read()[0].value.raw).toBeCloseTo(40, 3)
    store().applyScale(2, null as never)
    stage((p) => turn(p).map((v) => v * 2) as Vec3)
    expect(store().dimensions[0].caliper!.width).toBe(12)
    expect(read()[0].value.raw).toBeCloseTo(80, 3)
  })

  it('is only a bound with too few points under a jaw, and never passes on it', () => {
    const thin = { ...at().caliper!, width: 0.5 }
    const judged = (nominal: number) =>
      evaluateDimensions([at({ caliper: thin, limit: { kind: 'band', nominal, plus: 0.05, minus: 0.05 } })], [], undefined, 'mm', caliperReader)
    const [row] = judged(40)
    expect(row.value.value).toBe('≥ 40.000 mm')
    expect(english(row.value.atLeast!)).toMatch(/points? of the scan (is|are) under jaw A/)
    expect(row.value.warning).toBeUndefined()
    expect(row.verdict).toMatchObject({ pass: null })
    const text = buildSummary('box.stl', [], [row])
    expect(text).toContain('CANNOT BE TOLD')
    expect(text).toContain('0 pass, 0 fail, 1 cannot be told')
    // Too wide already is too wide; too narrow so far may be wide enough.
    expect(judged(39)[0].verdict).toMatchObject({ pass: false })
    expect(judged(41)[0].verdict).toMatchObject({ pass: null, alarm: undefined })
    // The other way round for a gap, which can only be narrower.
    const gap = { ...row.value, atLeast: undefined, atMost: row.value.atLeast }
    const verdict = (nominal: number) => judgeValue(gap, { kind: 'band', nominal, plus: 0.05, minus: 0.05 }, 'mm')!.pass
    expect([39, 40, 41].map(verdict)).toEqual([null, null, false])
    // With enough of them it is a reading like any other.
    expect(evaluateDimensions([at({ limit: { kind: 'band', nominal: 40, plus: 0.05, minus: 0.05 } })], [], undefined, 'mm', caliperReader)[0].verdict!.pass).toBe(true)
  })

  it('is written out with its jaws, and has no value without a scan rather than breaking', () => {
    const text = buildSummary('box.stl', [], evaluateDimensions([at()], [], undefined, 'mm', caliperReader))
    expect(text).toContain('Caliper 1 — Outside caliper: 40.000 mm')
    expect(text).toContain('outside jaws 6.000 mm wide, square to the surface (0.0000, 0.0000, 1.0000)')
    expect(text).toMatch(/jaw B touches at \(3\.0+, 4\.0+, -20\.0+\), over \d+ points within 0\.000 mm, found across from the first/)
    const [bare] = evaluateDimensions([at()], [])
    expect(english(bare.value.invalid!)).toBe('There is no scan to read.')
  })
})
