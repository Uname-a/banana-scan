// SPDX-License-Identifier: AGPL-3.0-only
// A face replaced by a surface, and a face split along a line
// (core/kernelReplace.ts), through the commands: a housing's flat roof made
// the dome fitted to it, above and below where the roof stood, and after
// its walls were made higher; the round at its edge healed over; a boss
// that stands on it refused; a wall split along a sketch, a sheet and a
// plane, half of it moved and drafted, and still split past a later cut.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { boxMesh } from '../../../tests/helpers'
import { refused, run, startHeadless, stlBytes, type Headless } from '../../../tests/commandKit'
import type { Vec3 } from '../../../src/core/types'
import { createReverseSession, installReverseSession, type ReverseSession } from '../app/reSession'
import { applyReversePart, collectReversePart } from '../app/projectSection'
import { ReClient } from '../core/reClient'
import { useReverse } from '../state/reStore'
import { localKernel } from './reLocal'
import plugin from '../plugin'
import { resetReverse } from './reReset'

vi.setConfig({ testTimeout: 180_000 })

interface Result { status: string; message?: string; warning?: string; replaced?: { off: [number, number]; area: number; healed?: number; carriedOn?: boolean }; parted?: { faces: number; length: number; pieces: { at: Vec3; area: number }[] } }
interface Face { area: number; centroid: Vec3; kind: string }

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

const attempt = async (feature: Record<string, unknown>) => (await run<{ result: Result }>('reverse.feature.add', { feature })).result
const add = async (feature: Record<string, unknown>) => {
  const r = await attempt(feature)
  if (feature.kind !== 'sketch') expect(r.status, `${String(feature.name)}: ${r.message}`).toBe('ok')
  return r
}
const Z = (offset: number) => ({ kind: 'world', axis: 'z', offset })
const X = (offset: number) => ({ kind: 'world', axis: 'x', offset })
const TOP = [{ box: { min: [-21, -16, 19.5], max: [21, 16, 60] } }]
const faces = async () => (await run<{ bodies: { faceList: Face[] }[] }>('reverse.body.describe', { body: 'Housing' })).bodies[0].faceList
const body = () => useReverse.getState().bodies.find((b) => !b.surface)!
const checked = async () => expect((await run<{ bodies: unknown[] }>('reverse.body.check')).bodies[0]).toMatchObject({ valid: true, closed: true, shells: [1], edges: { free: 0, nonManifold: 0 } })

/** 40 × 30 × 20 on z = 0, about the origin. */
const housing = async () => {
  await add({ kind: 'sketch', name: 'Plan', plane: Z(0), sketch: { shapes: [{ kind: 'rectangle', id: 1, from: [-20, -15], to: [20, 15], fixed: true }] } })
  await add({ kind: 'extrude', name: 'Housing', sketchId: 'Plan', regions: 'all', extent: { kind: 'distance', from: 0, to: 20 }, op: 'new' })
}
/** An arch over it along Y: a round of radius R about y, its top at `top`,
 *  from x = −w to w. */
const R = 101
const arch = async (top: number, w = 40) => {
  // u is Z and v is X on the XZ plane.
  await add({ kind: 'sketch', name: 'Arch', plane: { kind: 'world', axis: 'y', offset: 0 }, sketch: { entities: [{ id: 1, kind: 'arc', c: [top - R, 0], r: R, start: -Math.asin(w / R), sweep: 2 * Math.asin(w / R), fixed: true }] } })
  await add({ kind: 'sheet', name: 'Dome', sketchId: 'Arch', from: -25, to: 25 })
}
/** What lies under the arch over the 40 × 30 plan. */
const under = (top: number) => 30 * (40 * (top - R) + 20 * Math.sqrt(R * R - 400) + R * R * Math.asin(20 / R))

describe('a face replaced', () => {
  it('ends the body on the surface, the walls carried on to it or cut back, and still does with the walls made higher', async () => {
    await housing()
    await arch(24)
    const r = await add({ kind: 'replaceFace', name: 'Crowned', body: 'Housing', faces: TOP, sheet: 'Dome' })
    expect(r.replaced!.carriedOn).toBeUndefined()
    // Two hundredths of the sagitta short: read just inside the edges.
    expect(r.replaced!.off[1]).toBeCloseTo(4, 2)
    expect(r.replaced!.off[0]).toBeCloseTo(4 - (R - Math.sqrt(R * R - 400)), 0)
    expect(body().volume).toBeCloseTo(under(24), 1)
    expect(body().faces).toBe(6)
    // It went into the body, and the walls are the walls they were.
    expect(useReverse.getState().bodies).toHaveLength(1)
    await checked()

    // Higher walls, the surface where the scan has it: cut back now.
    await run('reverse.feature.update', { feature: 'Housing', set: { extent: { kind: 'distance', from: 0, to: 26 } } })
    expect(useReverse.getState().results[useReverse.getState().features.at(-1)!.id]).toMatchObject({ status: 'ok' })
    expect(body().volume).toBeCloseTo(under(24), 1)
    // A surface that crosses the face, below it at the sides.
    await run('reverse.feature.update', { feature: 'Housing', set: { extent: { kind: 'distance', from: 0, to: 23 } } })
    expect(body().volume).toBeCloseTo(under(24), 1)
    await checked()

    const saved = JSON.parse(JSON.stringify(collectReversePart()))
    resetReverse()
    applyReversePart(saved)
    await run('reverse.build')
    expect(body().volume).toBeCloseTo(under(24), 1)
  })

  it('carries a short surface on, and can leave it standing', async () => {
    await housing()
    await arch(24, 19)
    const r = await add({ kind: 'replaceFace', name: 'Crowned', body: 'Housing', faces: TOP, sheet: 'Dome', keep: true })
    expect(r.replaced!.carriedOn).toBe(true)
    // Straight on past x = ±19: a hair over the arch at the walls.
    expect(Math.abs(body().volume - under(24))).toBeLessThan(1)
    expect(useReverse.getState().bodies.map((b) => Boolean(b.surface))).toEqual([false, true])
  })

  it('heals the round at its edge over first, and says so without it', async () => {
    await housing()
    await add({ kind: 'fillet', name: 'Rim', body: 'Housing', radius: 2, edges: [{ box: { min: [-21, -16, 19.9], max: [21, 16, 20.1] } }] })
    await arch(24)
    const alone = await attempt({ kind: 'replaceFace', name: 'Crowned', body: 'Housing', faces: TOP, sheet: 'Dome' })
    expect(alone.status, JSON.stringify(alone)).toBe('failed')
    expect(alone.message).toContain('Pick the rounds with the face')
    await run('history.undo')
    const r = await add({ kind: 'replaceFace', name: 'Crowned', body: 'Housing', faces: [...TOP, { madeBy: 'Rim' }], sheet: 'Dome' })
    expect(r.replaced!.healed).toBeGreaterThanOrEqual(4)
    expect(body().volume).toBeCloseTo(under(24), 1)
    await checked()
  })

  it('is refused where a boss stands on it, where the surface is elsewhere, and by a solid', async () => {
    await housing()
    await arch(24)
    await add({ kind: 'sketch', name: 'Spot', plane: Z(20), sketch: { entities: [{ id: 1, kind: 'circle', c: [0, 0], r: 4, fixed: true }] } })
    await add({ kind: 'extrude', name: 'Boss', sketchId: 'Spot', regions: 'all', extent: { kind: 'distance', from: 0, to: 12 }, op: 'join' })
    const boss = await attempt({ kind: 'replaceFace', name: 'Crowned', body: 'Housing', faces: [{ near: { at: [0, 0, 20], radius: 1 } }], sheet: 'Dome' })
    expect(boss).toMatchObject({ status: 'failed' })
    expect(boss.message).toContain('a boss that stands on the face')
    await run('history.undo')
    const side = await attempt({ kind: 'replaceFace', name: 'Crowned', body: 'Housing', faces: [{ near: { at: [0, 15, 10], radius: 1 } }], sheet: 'Dome' })
    expect(side.status).toBe('failed')
    await run('history.undo')
    expect((await refused('reverse.feature.add', { feature: { kind: 'replaceFace', body: 'Housing', faces: TOP, sheet: 'Housing' } })).message).toContain('is a solid')
  })
})

/** A scanned roof: domed over 44 × 34, 24 high in the middle. */
const dome = (x: number, y: number) => 24 - (x * x) / 100 - (y * y) / 112.5
function roofScan(): Float32Array {
  const out: number[] = []
  const at = (i: number, j: number) => {
    const x = -22 + i
    const y = -17 + j
    return [x, y, dome(x, y)]
  }
  for (let i = 0; i < 44; i++) for (let j = 0; j < 34; j++) out.push(...at(i, j), ...at(i + 1, j), ...at(i + 1, j + 1), ...at(i, j), ...at(i + 1, j + 1), ...at(i, j + 1))
  return Float32Array.from(out)
}

describe('a flat roof on a scanned dome', () => {
  it('is the surface fitted there in one feature, whatever the walls’ height', async () => {
    await run('scan.open', { bytes: stlBytes(roofScan()), name: 'roof.stl', discard: true })
    try {
      await housing()
      // The middle of the roof alone: the fit is carried on to the walls.
      await add({ kind: 'surface', name: 'Fitted', region: { box: { min: [-16, -11, 0], max: [16, 11, 30] } }, fit: { expandPct: 0 } })
      const r = await add({ kind: 'replaceFace', name: 'Domed', body: 'Housing', faces: TOP, sheet: 'Fitted' })
      expect(r.replaced!.carriedOn).toBe(true)
      expect(body().faces).toBe(6)
      // The dome over the plan: its middle less the means of x² and y².
      const want = 1200 * (24 - 400 / 300 - 225 / 337.5)
      expect(Math.abs(body().volume / want - 1)).toBeLessThan(2e-3)
      await run('reverse.feature.update', { feature: 'Housing', set: { extent: { kind: 'distance', from: 0, to: 26 } } })
      expect(Math.abs(body().volume / want - 1)).toBeLessThan(2e-3)
      expect(useReverse.getState().results[useReverse.getState().features.at(-1)!.id]).toMatchObject({ status: 'ok' })
      await checked()
    } finally {
      resetReverse()
      await run('scan.open', { bytes: stlBytes(boxMesh(40, 40)), name: 'box.stl', discard: true })
    }
  })
})

describe('a face split', () => {
  const WALL = [{ near: { at: [20, 0, 10], radius: 1 } }]
  it('comes apart along a plane, half of it moved and leaned alone, and stays apart past a cut', async () => {
    await housing()
    const r = await add({ kind: 'splitFace', name: 'Parting', body: 'Housing', faces: WALL, plane: Z(12) })
    expect(r.parted).toMatchObject({ faces: 1, length: 30 })
    expect(r.parted!.pieces.map((p) => [p.area, p.at.map((v) => +v.toFixed(6) + 0)])).toEqual([[360, [20, 0, 6]], [240, [20, 0, 16]]])
    expect(body()).toMatchObject({ faces: 7 })
    expect(body().volume).toBeCloseTo(24000, 4)
    await checked()
    // A hole through the roof: the two halves are not made one again.
    await add({ kind: 'sketch', name: 'Spot', plane: Z(0), sketch: { entities: [{ id: 1, kind: 'circle', c: [0, 0], r: 4, fixed: true }] } })
    await add({ kind: 'extrude', name: 'Hole', sketchId: 'Spot', regions: 'all', extent: { kind: 'distance', from: -1, to: 21 }, op: 'cut' })
    expect((await faces()).filter((f) => f.centroid[0] > 19.99)).toHaveLength(2)
    const was = body().volume
    await add({ kind: 'moveFace', name: 'Step', body: 'Housing', faces: [{ near: { at: [20, 0, 16], radius: 1 } }], offset: -2 })
    expect(body().volume).toBeCloseTo(was - 2 * 240, 3)
    await checked()
    // And with the line put elsewhere.
    await run('reverse.feature.update', { feature: 'Parting', set: { plane: Z(10) } })
    expect(body().volume).toBeCloseTo(was - 2 * 300, 3)
  })

  it('answers a point on each piece of a round wall and of a wall split round a hole', async () => {
    // A drum with a hole through its wall, cut across the hole's middle.
    await add({ kind: 'sketch', name: 'Plan', plane: Z(0), sketch: { entities: [{ id: 1, kind: 'circle', c: [0, 0], r: 15, fixed: true }] } })
    await add({ kind: 'extrude', name: 'Housing', sketchId: 'Plan', regions: 'all', extent: { kind: 'distance', from: 0, to: 20 }, op: 'new' })
    await add({ kind: 'sketch', name: 'Port', plane: X(0), sketch: { entities: [{ id: 1, kind: 'circle', c: [0, 10], r: 4, fixed: true }] } })
    await add({ kind: 'extrude', name: 'Bore', sketchId: 'Port', regions: 'all', extent: { kind: 'distance', from: 0, to: 20 }, op: 'cut' })
    const r = await add({ kind: 'splitFace', name: 'Round', body: 'Housing', faces: [{ kind: 'cylinder', minArea: 1000 }], plane: Z(10) })
    expect(r.parted!.pieces.length).toBeGreaterThanOrEqual(2)
    for (const piece of r.parted!.pieces) {
      expect(Math.hypot(piece.at[0], piece.at[1])).toBeCloseTo(15, 3)
      const { bodies: [found] } = await run<{ bodies: { matched: { faces: number }; faceList: Face[] }[] }>('reverse.body.describe', { body: 'Housing', where: { through: { at: piece.at } } })
      expect(found.matched.faces).toBe(1)
      expect(found.faceList[0].area).toBeCloseTo(piece.area, 2)
    }
  })

  it('leans from the line up', async () => {
    await housing()
    await add({ kind: 'splitFace', name: 'Parting', body: 'Housing', faces: WALL, plane: Z(12) })
    await add({ kind: 'draft', name: 'Lean', body: 'Housing', neutral: Z(12), faces: [{ near: { at: [20, 0, 16], radius: 1 } }], angleDeg: 5 })
    expect(body().volume).toBeCloseTo(24000 - (30 * 8 * 8 * Math.tan((5 * Math.PI) / 180)) / 2, 2)
    await checked()
  })

  it('takes a sketch, an open line or a closed outline on it, and a sheet', async () => {
    await housing()
    // u is Y and v is Z on the YZ plane.
    await add({ kind: 'sketch', name: 'Outline', plane: X(0), sketch: { entities: [{ id: 1, kind: 'circle', c: [0, 10], r: 5, fixed: true }] } })
    const pad = await add({ kind: 'splitFace', name: 'Pad', body: 'Housing', faces: WALL, sketchId: 'Outline' })
    expect(pad.parted!.length).toBeCloseTo(10 * Math.PI, 3)
    expect(pad.parted!.pieces.map((p) => p.area)).toEqual([expect.closeTo(600 - 25 * Math.PI, 2), expect.closeTo(25 * Math.PI, 2)])
    // A disc and the wall round it have one middle: each has a point of its
    // own, on it and well off the other, which picks it alone.
    const [wall, disc] = pad.parted!.pieces
    expect(wall.at[0]).toBeCloseTo(20, 6)
    expect(Math.hypot(wall.at[1], wall.at[2] - 10)).toBeGreaterThan(6)
    expect(Math.hypot(disc.at[1], disc.at[2] - 10)).toBeLessThan(4)
    for (const piece of [wall, disc]) {
      const { bodies: [found] } = await run<{ bodies: { matched: { faces: number }; faceList: Face[] }[] }>('reverse.body.describe', { body: 'Housing', where: { through: { at: piece.at } } })
      expect(found.matched.faces).toBe(1)
      expect(found.faceList[0].area).toBeCloseTo(piece.area, 3)
    }
    // Two faces meet in a point on the line between them.
    const between = await run<{ bodies: { matched: { faces: number } }[] }>('reverse.body.describe', { body: 'Housing', where: { through: { at: [20, 5, 10] } } })
    expect(between.bodies[0].matched.faces).toBe(2)
    await add({ kind: 'moveFace', name: 'Raised', body: 'Housing', faces: [{ through: { at: disc.at } }], offset: 3 })
    expect(body().volume).toBeCloseTo(24000 + 75 * Math.PI, 2)
    // And finds it again in the build, the wall grown.
    await run('reverse.feature.update', { feature: 'Housing', set: { extent: { kind: 'distance', from: 0, to: 24 } } })
    expect(useReverse.getState().results[useReverse.getState().features.at(-1)!.id]).toMatchObject({ status: 'ok' })
    expect(useReverse.getState().results[useReverse.getState().features.at(-1)!.id].warning).toBeUndefined()
    expect(body().volume).toBeCloseTo(28800 + 75 * Math.PI, 2)
    await run('reverse.feature.update', { feature: 'Housing', set: { extent: { kind: 'distance', from: 0, to: 20 } } })
    expect((await refused('reverse.body.describe', { body: 'Housing', where: { through: { at: 'here' } } })).code).toBe('invalid_input')
    expect((await refused('reverse.feature.add', { feature: { kind: 'moveFace', body: 'Housing', faces: [{ through: { at: [0, 0, 10] } }], offset: 1 } })).message).toMatch(/^No face of .* answers/)
    await arch(18, 45)
    const over = await add({ kind: 'splitFace', name: 'Curve', body: 'Housing', faces: [{ near: { at: [0, 15, 10], radius: 1 } }], sheet: 'Dome' })
    expect(over.parted!.length).toBeCloseTo(2 * R * Math.asin(20 / R), 3)
    expect(useReverse.getState().bodies).toHaveLength(2)
    await checked()
  })

  it('is refused where the line ends in the face or misses it, and unless one thing is given', async () => {
    await housing()
    await add({ kind: 'sketch', name: 'Short', plane: X(0), sketch: { entities: [{ id: 1, kind: 'line', a: [-30, 10], b: [0, 10], fixed: true }] } })
    const short = await attempt({ kind: 'splitFace', name: 'Half', body: 'Housing', faces: WALL, sketchId: 'Short' })
    expect(short).toMatchObject({ status: 'failed' })
    expect(short.message).toContain('from edge to edge')
    await run('history.undo')
    const off = await attempt({ kind: 'splitFace', name: 'Half', body: 'Housing', faces: WALL, plane: Z(40) })
    expect(off.message).toContain('nothing given to split along crosses it')
    await run('history.undo')
    expect((await refused('reverse.feature.add', { feature: { kind: 'splitFace', body: 'Housing', faces: WALL } })).message).toContain('none is given')
    expect((await refused('reverse.feature.add', { feature: { kind: 'splitFace', body: 'Housing', faces: WALL, plane: Z(5), sketchId: 'Short' } })).message).toContain('sketchId and plane')
  })
})
