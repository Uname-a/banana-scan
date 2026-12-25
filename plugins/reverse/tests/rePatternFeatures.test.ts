// SPDX-License-Identifier: AGPL-3.0-only
// Features repeated on the body they work on, and copies left out
// (core/patternFeatures.ts), through the commands: a hole and its chamfer
// about an axis, a boss and the round at its foot in a grid, volumes worked
// out by hand; the copies' faces found by the feature that made the
// original; what lands off the part said, what would stand apart refused;
// and a pattern as before answered as before.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { boxMesh } from '../../../tests/helpers'
import { refused, run, startHeadless, stlBytes, type Headless } from '../../../tests/commandKit'
import { createReverseSession, installReverseSession, type ReverseSession } from '../app/reSession'
import { applyReversePart, collectReversePart } from '../app/projectSection'
import { ReClient } from '../core/reClient'
import { useReverse } from '../state/reStore'
import { localKernel } from './reLocal'
import plugin from '../plugin'
import { resetReverse } from './reReset'

vi.setConfig({ testTimeout: 180_000 })

interface Result { status: string; message?: string; warning?: string; copied?: { made: number[]; skipped?: number[]; idle?: number[] } }

let headless: Headless
let session: ReverseSession
const stops: (() => void)[] = []

beforeAll(async () => {
  plugin.install?.()
  headless = await startHeadless()
  session = createReverseSession({ sceneRef: { current: null }, kernel: () => new ReClient(localKernel()) })
  stops.push(installReverseSession(session), session.watch())
  await run('scan.open', { bytes: stlBytes(boxMesh(40, 40)), name: 'box.stl', discard: true })
}, 120_000)
afterAll(() => {
  for (const stop of stops) stop()
  headless.stop()
})
beforeEach(resetReverse)

const tried = async (feature: Record<string, unknown>) => (await run<{ result: Result }>('reverse.feature.add', { feature })).result
const add = async (feature: Record<string, unknown>) => {
  const r = await tried(feature)
  if (feature.kind !== 'sketch') expect(r.status, r.message).toBe('ok')
  return r
}
const Z = { kind: 'world', axis: 'z' }
const at = (offset: number) => ({ kind: 'world', axis: 'z', offset })
const bodies = () => useReverse.getState().bodies
const volume = () => bodies()[0].volume
/** A plate 80 by 60 by 10 about the origin, its top at z = 10. */
const plate = async () => {
  await add({ kind: 'sketch', name: 'Plan', plane: at(0), sketch: { shapes: [{ kind: 'rectangle', id: 1, from: [-40, -30], to: [40, 30], fixed: true }] } })
  await add({ kind: 'extrude', name: 'Plate', sketchId: 'Plan', regions: 'all', extent: { kind: 'distance', from: 0, to: 10 }, op: 'new' })
}
/** A hole Ø6 at (20, 0), its rim broken by 1 mm, a slot between the two in the tree. */
const hole = async () => {
  await add({ kind: 'sketch', name: 'Spot', plane: at(0), sketch: { entities: [{ id: 1, kind: 'circle', c: [20, 0], r: 3, fixed: true }] } })
  await add({ kind: 'extrude', name: 'Bore', sketchId: 'Spot', regions: 'all', extent: { kind: 'distance', from: -1, to: 11 }, op: 'cut' })
  await add({ kind: 'sketch', name: 'Slot plan', plane: at(0), sketch: { shapes: [{ kind: 'rectangle', id: 1, from: [-38, -28], to: [-30, -26], fixed: true }] } })
  await add({ kind: 'extrude', name: 'Slot', sketchId: 'Slot plan', regions: 'all', extent: { kind: 'distance', from: -1, to: 11 }, op: 'cut' })
  await add({ kind: 'chamfer', name: 'Break', body: 'Plate', edges: [{ kind: 'circle', through: { at: [23, 0, 10] } }], distance: 1 })
}
const PLATE = 48_000 - 160
const HOLE = 90 * Math.PI + (10 * Math.PI) / 3

describe('features repeated', () => {
  it('turns a hole and its chamfer about an axis, one copy left out, their faces the original’s', async () => {
    await plate()
    await hole()
    expect(volume()).toBeCloseTo(PLATE - HOLE, 3)
    const r = await add({ kind: 'pattern', name: 'Ring', features: ['Bore', 'Break'], mode: 'circular', axis: Z, count: 4, step: 360, skip: [2] })
    expect(r.copied).toEqual({ made: [1, 3], skipped: [2] })
    expect(r.warning).toBeUndefined()
    expect(bodies()).toHaveLength(1)
    expect(volume()).toBeCloseTo(PLATE - 3 * HOLE, 3)
    // Every bore answers to the feature that made the first.
    const bores = (await run<{ bodies: { faceList: { kind: string; centroid: number[] }[] }[] }>('reverse.body.describe', { body: bodies()[0].id, where: { kind: 'cylinder', madeBy: 'Bore' } })).bodies[0].faceList
    expect(bores.map((f) => f.centroid.slice(0, 2).map((v) => Math.round(v) + 0)).sort()).toEqual([[0, -20], [0, 20], [20, 0]].sort())
    // The chamfer made smaller, the copies follow; the skip taken off, all four.
    const all = (await run<{ result: Result }>('reverse.feature.update', { feature: 'Ring', set: { skip: null } })).result
    expect(all.status, all.message).toBe('ok')
    expect(all.copied).toEqual({ made: [1, 2, 3] })
    expect(volume()).toBeCloseTo(PLATE - 4 * HOLE, 3)
    await run('reverse.feature.update', { feature: 'Break', set: { distance: 0.5 } })
    const ring = (Math.PI / 3) * (3.5 ** 2 + 3.5 * 3 + 9) * 0.5 - Math.PI * 9 * 0.5
    expect(volume()).toBeCloseTo(PLATE - 4 * (90 * Math.PI + ring), 3)
    const saved = JSON.parse(JSON.stringify(collectReversePart()))
    const was = volume()
    resetReverse()
    applyReversePart(saved)
    await run('reverse.build', {})
    expect(volume()).toBeCloseTo(was, 6)
    expect((await refused('reverse.feature.remove', { feature: 'Bore' })).message).toMatch(/Ring/)
  })

  it('repeats a boss with the round at its foot in a grid, and refuses one that would stand apart', async () => {
    await plate()
    await add({ kind: 'sketch', name: 'Pad', plane: at(10), sketch: { shapes: [{ kind: 'rectangle', id: 1, from: [-35, -25], to: [-29, -19], fixed: true }] } })
    await add({ kind: 'extrude', name: 'Boss', sketchId: 'Pad', regions: 'all', extent: { kind: 'distance', from: 0, to: 5 }, op: 'join' })
    await add({ kind: 'fillet', name: 'Foot', body: 'Plate', edges: [{ kind: 'line', box: { min: [-36, -26, 9.9], max: [-28, -18, 10.1] } }], radius: 1 })
    const one = volume() - 48_000
    expect(one).toBeGreaterThan(180)
    const r = await add({ kind: 'pattern', name: 'Grid', features: ['Foot', 'Boss'], body: 'Plate', mode: 'linear', axis: { kind: 'world', axis: 'x' }, count: 4, step: 20, axis2: { kind: 'world', axis: 'y' }, count2: 2, step2: 30, skip: [5] })
    expect(r.copied).toEqual({ made: [1, 2, 3, 4, 6, 7], skipped: [5] })
    expect(volume()).toBeCloseTo(48_000 + 7 * one, 3)
    expect(bodies()).toHaveLength(1)
    const apart = (await run<{ result: Result }>('reverse.feature.update', { feature: 'Grid', set: { step: 40, skip: null } })).result
    expect(apart.status).toBe('failed')
    expect(apart.message).toMatch(/Copies 2, 3, 6, 7 of Boss would stand apart from the body.*skip: \[2, 3, 6, 7\]/)
  })

  it('refuses a copy any part of which would stand apart, and takes one held by the copy before it', async () => {
    await plate()
    // Two pads in one feature.
    await add({ kind: 'sketch', name: 'Pads', plane: at(10), sketch: { shapes: [{ kind: 'rectangle', id: 1, from: [-35, -5], to: [-30, 5], fixed: true }, { kind: 'rectangle', id: 11, from: [-20, -5], to: [-15, 5], fixed: true }] } })
    await add({ kind: 'extrude', name: 'Pair', sketchId: 'Pads', regions: 'all', extent: { kind: 'distance', from: 0, to: 5 }, op: 'join' })
    const x = { kind: 'world', axis: 'x' }
    const row = (step: number, count = 2) => ({ kind: 'pattern', name: 'Row', features: ['Pair'], mode: 'linear', axis: x, count, step })
    // Copy 2's inner pad lands on the plate, its outer one past the end.
    const loose = await tried(row(32, 3))
    expect(loose.status).toBe('failed')
    expect(loose.message).toMatch(/Copy 2 of Pair would stand apart from the body.*skip: \[2\]/)
    await run('history.undo', {})
    // Its foot on the plate's edge: they touch along a line and are not one.
    const edge = await tried(row(60))
    expect(edge.status).toBe('failed')
    expect(edge.message).toMatch(/Copy 1 of Pair would stand apart/)
    await run('history.undo', {})
    await add(row(50))
    expect(volume()).toBeCloseTo(48_000 + 4 * 250, 3)
    expect(bodies()).toHaveLength(1)
    // A step out past the plate's end: copy 1 half on it, copy 2 on copy 1.
    await add({ kind: 'sketch', name: 'Step plan', plane: at(10), sketch: { shapes: [{ kind: 'rectangle', id: 1, from: [30, 15], to: [38, 25], fixed: true }] } })
    await add({ kind: 'extrude', name: 'Step', sketchId: 'Step plan', regions: 'all', extent: { kind: 'distance', from: 0, to: 5 }, op: 'join' })
    await add({ kind: 'pattern', name: 'Steps', features: ['Step'], mode: 'linear', axis: x, count: 3, step: 8 })
    expect(volume()).toBeCloseTo(48_000 + 4 * 250 + 3 * 400, 3)
    expect((await run<{ bodies: unknown[] }>('reverse.body.check')).bodies[0]).toMatchObject({ valid: true, closed: true, shells: [1] })
  })

  it('runs a row, a grid and a turn the other way, by the sign or by back', async () => {
    await plate()
    await add({ kind: 'sketch', name: 'Spot', plane: at(0), sketch: { entities: [{ id: 1, kind: 'circle', c: [20, 0], r: 3, fixed: true }] } })
    await add({ kind: 'extrude', name: 'Bore', sketchId: 'Spot', regions: 'all', extent: { kind: 'distance', from: -1, to: 11 }, op: 'cut' })
    const bores = async () => (await run<{ bodies: { faceList: { kind: string; at: number[]; centroid: number[] }[] }[] }>('reverse.body.describe', { body: 'Plate' })).bodies[0].faceList.filter((f) => f.kind === 'cylinder').map((f) => (f.centroid ?? f.at).slice(0, 2).map((x) => Math.round(x * 1000) / 1000 || 0)).sort((a, b) => a[0] - b[0] || a[1] - b[1])
    await add({ kind: 'pattern', name: 'Row', features: ['Bore'], mode: 'linear', axis: { kind: 'world', axis: 'x' }, count: 3, step: -15, axis2: { kind: 'world', axis: 'y' }, count2: 2, step2: -12 })
    expect(await bores()).toEqual([[-10, -12], [-10, 0], [5, -12], [5, 0], [20, -12], [20, 0]])
    const row = () => useReverse.getState().features.find((f) => f.name === 'Row')
    expect(row()).toMatchObject({ step: 15, back: true, step2: 12, back2: true })
    expect((await refused('reverse.feature.update', { feature: 'Row', set: { step: -5, back: false } })).message).toMatch(/the other way already/)
    // Kept by a project; and back the way it was.
    const saved = JSON.parse(JSON.stringify(collectReversePart()))
    resetReverse()
    applyReversePart(saved)
    await run('reverse.build', {})
    expect((await bores())[0]).toEqual([-10, -12])
    await run('reverse.feature.update', { feature: 'Row', set: { back2: false } })
    expect(await bores()).toEqual([[-10, 0], [-10, 12], [5, 0], [5, 12], [20, 0], [20, 12]])
    await run('reverse.feature.update', { feature: 'Row', set: { mode: 'circular', axis: Z, count: 2, step: -90, axis2: null } })
    expect(await bores()).toEqual([[0, -20], [20, 0]])
  })

  it('repeats a rib about an axis', async () => {
    await plate()
    // A round tray cut into the plate, 6 deep, a rib from its wall inwards.
    await add({ kind: 'sketch', name: 'Tray', plane: at(0), sketch: { entities: [{ id: 1, kind: 'circle', c: [0, 0], r: 25, fixed: true }] } })
    await add({ kind: 'extrude', name: 'Hollow', sketchId: 'Tray', regions: 'all', extent: { kind: 'distance', from: 4, to: 11 }, op: 'cut' })
    const open = volume()
    await add({ kind: 'sketch', name: 'Line', plane: { kind: 'world', axis: 'y', offset: 0 }, sketch: { entities: [{ id: 1, kind: 'line', a: [8, 10], b: [8, 20], fixed: true }] } })
    await add({ kind: 'sketch', name: 'Post plan', plane: at(0), sketch: { entities: [{ id: 1, kind: 'circle', c: [0, 0], r: 6, fixed: true }] } })
    await add({ kind: 'extrude', name: 'Post', sketchId: 'Post plan', regions: 'all', extent: { kind: 'distance', from: 3, to: 9 }, op: 'join' })
    const before = volume()
    expect(before - open).toBeCloseTo(36 * Math.PI * 5, 2)
    await add({ kind: 'rib', name: 'Rib', body: 'Plate', sketchId: 'Line', thickness: 2 })
    const one = volume() - before
    // 19 long from post to wall, 2 thick, 4 high, less and more by the arcs.
    expect(one).toBeGreaterThan(150)
    await add({ kind: 'pattern', name: 'Ribs', features: ['Rib'], mode: 'circular', axis: Z, count: 6, step: 360 })
    expect(volume() - before).toBeCloseTo(6 * one, 3)
    expect(bodies()).toHaveLength(1)
  })

  it('says the copies that land off the part, and refuses what cannot be repeated', async () => {
    await plate()
    await hole()
    const r = await add({ kind: 'pattern', name: 'Row', features: ['Bore', 'Break'], mode: 'linear', axis: { kind: 'world', axis: 'x' }, count: 4, step: 10 })
    expect(r.copied).toEqual({ made: [1, 2, 3], idle: [3] })
    expect(r.warning).toMatch(/Copy 3 lands off .* skip: \[3\]/)
    await run('history.undo', {})
    const none = await tried({ kind: 'pattern', features: ['Bore'], mode: 'linear', axis: { kind: 'world', axis: 'x' }, count: 2, step: 100 })
    expect(none.message).toMatch(/No copy lands on/)
    await run('history.undo', {})
    const base = { kind: 'pattern', mode: 'circular', axis: Z, count: 4, step: 360 }
    expect((await refused('reverse.feature.add', { feature: { ...base, features: ['Spot'] } })).message).toMatch(/Spot is a sketch/)
    expect((await refused('reverse.feature.add', { feature: { ...base, features: ['Plate'] } })).message).toMatch(/makes a body of its own/)
    expect((await refused('reverse.feature.add', { feature: { ...base, features: ['Bore'], skip: [4] } })).message).toMatch(/no copy 4 — the pattern makes 4, 0 the original and 1 to 3 its copies/)
    expect((await refused('reverse.feature.add', { feature: { ...base, features: ['Bore'], skip: [1, 2, 3] } })).message).toMatch(/leaves every copy out/)
    expect((await refused('reverse.feature.add', { feature: base })).message).toMatch(/the body it copies \(body\), or the features/)
  })
})

describe('copies of a body left out', () => {
  it('leaves two teeth of a ring out, the rest one body', async () => {
    await add({ kind: 'sketch', name: 'Bar', plane: at(0), sketch: { shapes: [{ kind: 'rectangle', id: 1, from: [-5, -1], to: [20, 1], fixed: true }] } })
    await add({ kind: 'extrude', name: 'Tooth', sketchId: 'Bar', regions: 'all', extent: { kind: 'distance', from: 0, to: 3 }, op: 'new' })
    const whole = await add({ kind: 'pattern', name: 'Star', body: 'Tooth', mode: 'circular', axis: Z, count: 4, step: 360 })
    expect(whole.copied).toBeUndefined()
    const full = volume()
    const r = (await run<{ result: Result }>('reverse.feature.update', { feature: 'Star', set: { skip: [1, 3] } })).result
    expect(r.status, r.message).toBe('ok')
    expect(r.copied).toEqual({ made: [2], skipped: [1, 3] })
    // The two that lie in line: 40 by 2 by 3.
    expect(volume()).toBeCloseTo(240, 6)
    expect(full).toBeCloseTo(2 * 240 - 12, 6)
    expect(bodies()).toHaveLength(1)
  })
})
