// SPDX-License-Identifier: AGPL-3.0-only
// The lines read off a region of the scan and the plane drawn across the
// view, made in the app: what an agent asks and is told, the box's own way of
// making them — and that they follow: a surface fitted anew, an alignment, a
// step back and forward, each takes the line and what is built on it along.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { describeConstruction, evaluateConstruction } from '../src/core/elements/construct'
import { foundOf, FOUND_KEYS, foundParams } from '../src/core/elements/found'
import { viewLine } from '../src/core/elements/viewLine'
import { scaleSource } from '../src/core/scanScale'
import type { CylinderFit, LineFit, PlaneFit, Vec3 } from '../src/core/types'
import { addScaled, cross, dot, len, sub } from '../src/core/vec'
import { english } from '../src/i18n'
import { transformSource } from '../src/state/elementModel'
import { installHistory } from '../src/state/historyStore'
import { useStore } from '../src/state/store'
import { refused, run, startHeadless, stlBytes, type Headless } from './commandKit'
import { sheets, soup, straight, pulledSheet, turnedSheet, type Sheet } from './regionKit'

interface Found { spreadMm: number; spreadDeg: number; share: number; points: number; errorMm: number; errorDeg: number; guess: boolean; turnDeg?: number; leanDeg?: number; assumed?: boolean; note: string }
interface El { id: number; name: string; fit: { center: Vec3; dir?: Vec3; normal?: Vec3 }; source: { method: string; refs: number[]; params: number[]; found?: Found; markedPoints?: number } }

// Two thirds of a turn standing apart, 60 mm between their axes and the
// second leaning 5°; a ball; three walls of a box leaning 1.5°.
const LEAN = (5 * Math.PI) / 180
const leaning = (at: Sheet): Sheet => (s, t) => {
  const [x, y, z] = at(s, t)
  return [60 + x * Math.cos(LEAN) + z * Math.sin(LEAN), y, z * Math.cos(LEAN) - x * Math.sin(LEAN)]
}
const post = turnedSheet((t) => [20, 30 * t], 120)
const wall = (a: [number, number], b: [number, number]): Sheet => {
  const at = pulledSheet(straight(a, b), 20, 1.5)
  return (s, t) => {
    const [x, y, z] = at(s, t)
    return [x, y + 100, z]
  }
}
const part = sheets(
  [
    { at: post, across: 60, along: 45 },
    { at: leaning(post), across: 60, along: 45 },
    { at: (s, t) => [15 * Math.cos(2 * s) * Math.cos(t), -80 + 15 * Math.sin(2 * s) * Math.cos(t), 15 * Math.sin(t)], across: 50, along: 40 },
    { at: wall([0, 0], [30, 0]), across: 50, along: 34 },
    { at: wall([30, 0], [30, 25]), across: 42, along: 34 },
    { at: wall([30, 25], [0, 25]), across: 50, along: 34 },
  ],
  0.05,
  3,
)
const FIRST = { at: [0, 0, 0] as Vec3, dir: [0, 0, 1] as Vec3 }
const SECOND = { at: [60, 0, 0] as Vec3, dir: [Math.sin(LEAN), 0, Math.cos(LEAN)] as Vec3 }
const deg = (a: Vec3, b: Vec3) => (Math.asin(Math.min(1, len(cross(a, b)))) * 180) / Math.PI
const apart = (p: Vec3, axis: typeof FIRST) => {
  const w = sub(p, axis.at)
  return len(addScaled(w, axis.dir, -dot(w, axis.dir)))
}
const onAxis = (el: { fit?: unknown }, axis: typeof FIRST) => {
  const f = el.fit as LineFit
  expect(apart(f.center, axis)).toBeLessThan(0.02)
  expect(deg(f.dir, axis.dir)).toBeLessThan(0.1)
}

let headless: Headless
let uninstall = () => {}
/** The scan's own vertex numbers of each piece, by where they lie. */
let pieces: number[][] = []
const s = () => useStore.getState()
const element = (id: number) => s().elements.find((e) => e.id === id)!
const until = async (done: () => boolean) => {
  for (let i = 0; i < 600 && !done(); i++) await new Promise((r) => setTimeout(r, 10))
  expect(done()).toBe(true)
}
const construct = async (kind: string, method: string, rest: Record<string, unknown> = {}) => (await run<{ element: El }>('element.construct', { kind, method, ...rest })).element
const fitted = async (kind: string, piece: number) => (await run<{ element: El }>('element.fit_marked', { kind, vertices: pieces[piece] })).element

/** An element opened in its box, given another surface and saved. */
const refit = async (id: number, piece: number) => {
  s().editElement(id)
  await headless.session.measure.runDraftPaintFit(s().draft!.kind, Uint32Array.from(pieces[piece]))
  expect(headless.session.measure.confirmDraft()).toBe(id)
}

beforeAll(async () => {
  headless = await startHeadless()
  uninstall = installHistory()
}, 60_000)
afterAll(() => {
  uninstall()
  headless.stop()
})
beforeEach(async () => {
  await run('scan.open', { bytes: stlBytes(soup(part)), name: 'part.stl', discard: true })
  const boxes: [Vec3, Vec3][] = [
    [[-30, -30, -5], [21, 30, 35]],
    [[40, -30, -10], [90, 30, 40]],
    [[-30, -110, -20], [30, -60, 20]],
    [[-2, 99, -2], [32, 126, 22]],
  ]
  pieces = await Promise.all(boxes.map(async ([min, max]) => (await run<{ vertices: number[] }>('scan.query', { box: { min, max }, limit: 20_000 })).vertices))
}, 60_000)

describe('asked for by an agent', () => {
  it('gives the axis a fitted surface is turned about, with how well it is told', async () => {
    const post1 = await fitted('cylinder', 0)
    const axis = await construct('line', 'line-turned-axis', { refs: [post1.name] })
    onAxis(axis, FIRST)
    expect(axis.source.refs).toEqual([post1.id])
    const found = axis.source.found!
    expect(found).toMatchObject({ guess: false })
    expect(found.share).toBeGreaterThan(0.95)
    expect(found.spreadMm).toBeGreaterThan(0.03)
    expect(found.turnDeg!).toBeGreaterThan(110)
    expect(found.note).toMatch(/% of the surface agrees, to 0\.0\d+ mm/)
    const report = await run<{ text: string }>('report.get', { format: 'text' })
    expect(report.text).toContain(`constructed: axis ${post1.name} is turned about`)
    expect(report.text).toContain(found.note)
  })

  it('reads vertices alone, or beside the elements', async () => {
    const marked = await construct('line', 'line-turned-axis', { vertices: pieces[1] })
    onAxis(marked, SECOND)
    expect(marked.source).toMatchObject({ refs: [], markedPoints: pieces[1].length })
    const walls = await construct('line', 'line-pull-direction', { vertices: pieces[3] })
    expect(deg(walls.fit.dir!, [0, 0, 1])).toBeLessThan(0.1)
    expect(Math.abs(walls.source.found!.leanDeg!)).toBeCloseTo(1.5, 1)
    // Two posts are turned about no one axis; each alone is.
    const post1 = await fitted('cylinder', 0)
    expect((await refused('element.construct', { kind: 'line', method: 'line-turned-axis', refs: [post1.id], vertices: pieces[1] })).message).toMatch(/^No axis/)
  })

  it('says plainly when there is no answer, and leaves nothing behind', async () => {
    const ball = await fitted('sphere', 2)
    const flat = (await run<{ element: El }>('element.fit_marked', { kind: 'plane', box: { min: [2, 99, 0], max: [28, 101, 20] } })).element
    const count = s().elements.length
    const says = async (input: Record<string, unknown>) => (await refused('element.construct', { kind: 'line', ...input })).message
    expect(await says({ method: 'line-turned-axis', refs: [ball.id] })).toMatch(/ball has no one axis/)
    expect(await says({ method: 'line-turned-axis', refs: [flat.id] })).toMatch(/flat surface is turned about no one axis/)
    expect(await says({ method: 'line-pull-direction', refs: [flat.id] })).toMatch(/flat wall alone can be pulled many ways/)
    expect(await says({ method: 'line-turned-axis' })).toMatch(/takes refs .* or vertices, or both/)
    const plane = await construct('plane', 'plane-coords', { params: [0, 0, 1, 0, 0, 0] })
    expect(await says({ method: 'line-turned-axis', refs: [plane.id] })).toMatch(/holds no surface of the scan/)
    expect(await says({ method: 'line-turned-axis', refs: ['XY'] })).toMatch(/holds no surface of the scan/)
    expect(await says({ method: 'line-turned-axis', refs: [ball.id, ball.id] })).toMatch(/named twice/)
    expect(s().elements.length).toBe(count + 1)
    expect(s().draft).toBeNull()
  })
})

describe('follows', () => {
  it('a surface fitted anew, with what is built on it, as one step back and forward', async () => {
    const post1 = await fitted('cylinder', 0)
    const axis = await construct('line', 'line-turned-axis', { refs: [post1.id] })
    const origin = await construct('point', 'point-coords', { params: [0, 0, 50] })
    const beside = await construct('line', 'line-parallel-point', { refs: [axis.id, origin.id] })
    onAxis(axis, FIRST)
    await refit(post1.id, 1)
    await until(() => apart((element(axis.id).fit as LineFit).center, SECOND) < 1)
    onAxis(element(axis.id), SECOND)
    expect(deg((element(beside.id).fit as LineFit).dir, SECOND.dir)).toBeLessThan(0.1)
    await run('history.undo')
    onAxis(element(axis.id), FIRST)
    expect(deg((element(beside.id).fit as LineFit).dir, FIRST.dir)).toBeLessThan(0.1)
    await run('history.redo')
    onAxis(element(axis.id), SECOND)
    // The same way as before, whichever way it was found.
    expect(dot((element(axis.id).fit as LineFit).dir, axis.fit.dir!)).toBeGreaterThan(0)
  })

  it('a surface that has no answer any more: the line says so, and comes back with the surface', async () => {
    const post1 = await fitted('cylinder', 0)
    const axis = await construct('line', 'line-turned-axis', { refs: [post1.id] })
    await refit(post1.id, 2).catch(() => undefined)
    await until(() => element(axis.id).fit === undefined)
    expect(english(element(axis.id).message!)).toMatch(/ball has no one axis/)
    await refit(post1.id, 0)
    await until(() => element(axis.id).fit !== undefined)
    onAxis(element(axis.id), FIRST)
  })

  it('an alignment, and a surface fitted anew after it', async () => {
    const post2 = await fitted('cylinder', 1)
    const axis = await construct('line', 'line-turned-axis', { refs: [post2.id] })
    const cut = await construct('plane', 'plane-view-line', { params: [0, 0, 0, 10, 0, 0, 0, 1, 0] })
    await run('align.datum', { primary: { element: axis.id } })
    const [post, line] = [element(post2.id).fit as CylinderFit, element(axis.id).fit as LineFit]
    // The part turned so that the line is a coordinate axis, the cylinder with it.
    expect(Math.max(...line.dir.map(Math.abs))).toBeCloseTo(1, 9)
    expect(deg(post.axis, line.dir)).toBeLessThan(0.1)
    expect(apart(post.center, { at: line.center, dir: line.dir })).toBeLessThan(0.05)
    expect(deg((element(cut.id).fit as PlaneFit).normal, line.dir)).toBeCloseTo(5, 1)
    // Fitted anew in the new pose, it is found in the new pose.
    await refit(post2.id, 0)
    await until(() => deg((element(axis.id).fit as LineFit).dir, line.dir) > 1)
    const [post1, again] = [element(post2.id).fit as CylinderFit, element(axis.id).fit as LineFit]
    expect(deg(post1.axis, again.dir)).toBeLessThan(0.1)
    expect(apart(post1.center, { at: again.center, dir: again.dir })).toBeLessThan(0.05)
  })

  it('by its numbers alone: written out and read, moved, and at another size', () => {
    const source = { type: 'constructed' as const, method: 'line-turned-axis', refs: [1], params: foundParams({ at: [1, 2, 3], dir: [0, 0, 1], length: 30, spreadMm: 0.05, spreadDeg: 4, share: 0.9, points: 900, errorMm: 0.004, errorDeg: 0.02, turnDeg: 120, guess: false }) }
    const read = JSON.parse(JSON.stringify(source)) as typeof source
    expect(read).toEqual(source)
    // A quarter turn about X and 10 up; then twice the size.
    const moved = transformSource(read, { r: Float64Array.from([1, 0, 0, 0, 0, -1, 0, 1, 0]), t: Float64Array.from([0, 0, 10]) })
    const line = evaluateConstruction('line-turned-axis', [], (moved as typeof source).params, 100) as LineFit
    line.center.forEach((v, i) => expect(v).toBeCloseTo([1, -3, 12][i], 9))
    line.dir.forEach((v, i) => expect(v).toBeCloseTo([0, -1, 0][i], 9))
    expect(line).toMatchObject({ length: 30, sigma: 0.05, usedPoints: 900, regionSize: 1000 })
    const larger = foundOf('line-turned-axis', (scaleSource(read, 2) as typeof source).params)
    expect(larger).toEqual({ at: [2, 4, 6], dir: [0, 0, 1], length: 60, spreadMm: 0.1, spreadDeg: 4, share: 0.9, points: 900, errorMm: 0.008, errorDeg: 0.02, turnDeg: 120, guess: false })
    // Every reason goes through the numbers and back.
    for (const why of ['flat', 'ball', 'none', 'shallow', 'few', 'opposite', 'surface'] as const) {
      expect(foundOf('line-pull-direction', foundParams({ why }))).toEqual({ why })
      expect(foundParams({ why })).toHaveLength(FOUND_KEYS.length)
    }
  })
})

describe('in the box', () => {
  it('looks the moment a surface is chosen, and again for each one more or marked', async () => {
    const [post1, ball] = [await fitted('cylinder', 0), await fitted('sphere', 2)]
    headless.session.measure.startDraft('line')
    s().setDraftMethod('line-turned-axis')
    expect(s().draft!.status).toBe('empty')
    s().setDraftRef(0, post1.id)
    await until(() => s().draft!.status === 'ready')
    onAxis(s().draft!, FIRST)
    s().setDraftRef(1, ball.id)
    await until(() => s().draft!.status === 'failed' || s().draft!.status === 'ready')
    s().setDraftRef(1, null)
    s().setDraftRef(0, null)
    expect(s().draft!.status).toBe('empty')
    s().setDraftSelection(Uint32Array.from(pieces[1]))
    await until(() => s().draft!.status === 'ready')
    onAxis(s().draft!, SECOND)
    const id = headless.session.measure.confirmDraft()!
    expect(element(id).source).toMatchObject({ refs: [], method: 'line-turned-axis' })
    // Opened again and saved as it is, it stays.
    s().editElement(id)
    expect(s().draft!.status).toBe('ready')
    headless.session.measure.confirmDraft()
    onAxis(element(id), SECOND)
  })
})

describe('a plane from a line drawn across the view', () => {
  it('stands on the line, seen edge on, is said and named by it, and follows nothing', async () => {
    const plane = await construct('plane', 'plane-view-line', { params: { x1: 0, y1: 0, z1: 5, x2: 10, y2: 0, z2: 15, vx: 0, vy: 2, vz: 0 } })
    expect(plane.name).toBe('Plane across the view')
    expect(plane.source.refs).toEqual([])
    // Square to the view and to the line: both lie in it.
    expect(dot(plane.fit.normal!, [0, 1, 0])).toBeCloseTo(0, 12)
    expect(dot(plane.fit.normal!, [1, 0, 1])).toBeCloseTo(0, 12)
    expect(english(describeConstruction('plane-view-line', [], plane.source.params))).toBe('line drawn across the front view')
    expect(english(describeConstruction('plane-view-line', [], [0, 0, 0, 1, 0, 0, 1, 1, 0]))).toMatch(/view along \(0\.707, 0\.707, 0\.000\)/)
    expect((await construct('plane', 'plane-view-line', { params: [0, 0, 0, 1, 0, 0, 0, 0, -1] })).name).toBe('Plane across the view 2')
    // The kind's own numbers are not used up by it.
    expect((await construct('plane', 'plane-coords', { params: [0, 0, 1, 0, 0, 0] })).name).toBe('Plane 1')
    expect((await refused('element.construct', { kind: 'plane', method: 'plane-view-line', params: [0, 0, 0, 0, 5, 0, 0, 1, 0] })).message).toMatch(/runs along the view/)
  })

  it('is laid along an axis drawn within a degree and a half, as that is seen', () => {
    const level = viewLine([0, 0, 0], [100, 0, 2], [0, 1, 0])!
    expect(level.snapped).toEqual({ axis: 'X', deg: expect.closeTo(1.146, 3) })
    const [a, b] = [level.params.slice(0, 3), level.params.slice(3, 6)]
    expect(a[2]).toBeCloseTo(1, 9)
    expect(b[2]).toBeCloseTo(1, 9)
    expect(b[0]).toBeGreaterThan(a[0])
    expect(viewLine([0, 0, 0], [100, 0, 3], [0, 1, 0])!.snapped).toBeNull()
    // Seen from a corner, along the upright as it shows there: the plane holds it.
    const way: Vec3 = [-1, 1, -0.6]
    const seen = sub([0, 0, 1], addScaled([0, 0, 0], way, dot([0, 0, 1], way) / dot(way, way)))
    const corner = viewLine([0, 0, 0], addScaled(seen, [0.005, 0.005, 0], 1), way)!
    expect(corner.snapped?.axis).toBe('Z')
    const plane = evaluateConstruction('plane-view-line', [], corner.params, 100) as PlaneFit
    expect(plane.normal[2]).toBeCloseTo(0, 9)
    expect(viewLine([1, 1, 1], [1, 1, 1], [0, 0, 1])).toBeNull()
    expect(viewLine([0, 0, 0], [0, 0, 5], [0, 0, 1])).toBeNull()
  })
})
