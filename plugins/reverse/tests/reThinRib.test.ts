// SPDX-License-Identifier: AGPL-3.0-only
// Walls along a sketch's lines (core/thinWall.ts) and ribs (core/rib.ts),
// through the commands: volumes against what is calculated by hand, a wall
// that follows its parameter, a tray's ribs and a bracket's gusset, and what
// is refused.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { refused, run, startHeadless, type Headless } from '../../../tests/commandKit'
import { applyReversePart, collectReversePart, validateReversePart } from '../app/projectSection'
import { createReverseSession, installReverseSession, type ReverseSession } from '../app/reSession'
import { ReClient } from '../core/reClient'
import plugin from '../plugin'
import { localKernel } from './reLocal'
import { resetReverse } from './reReset'

vi.setConfig({ testTimeout: 120_000 })

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any

let headless: Headless
let session: ReverseSession
const stops: (() => void)[] = []

beforeAll(async () => {
  plugin.install?.()
  headless = await startHeadless()
  session = createReverseSession({ sceneRef: { current: null }, kernel: () => new ReClient(localKernel()) })
  stops.push(installReverseSession(session), session.watch())
}, 120_000)
afterAll(() => {
  for (const stop of stops) stop()
  headless.stop()
})
beforeEach(resetReverse)

const tried = async (feature: Record<string, unknown>) => (await run<A>('reverse.feature.add', { feature })).result as A
const add = async (feature: Record<string, unknown>) => {
  const r = await tried(feature)
  if (feature.kind !== 'sketch') expect(r.status, r.message).toBe('ok')
  return r
}
const sketch = (name: string, axis: string, offset: number, entities: Record<string, unknown>[]) => add({ kind: 'sketch', name, plane: { kind: 'world', axis, offset }, sketch: { entities } })
const line = (id: number, a: number[], b: number[]) => ({ id, kind: 'line', a, b })
const box = (name: string, from: number[], to: number[], z: [number, number], op = 'new') =>
  add({ kind: 'sketch', name: `${name} outline`, plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { shapes: [{ kind: 'rectangle', from, to }] } }).then(() => add({ kind: 'extrude', name, sketchId: `${name} outline`, extent: { kind: 'distance', from: z[0], to: z[1] }, op }))
const volume = async () => {
  const c = await run<A>('reverse.body.check')
  for (const b of c.bodies) expect(b, JSON.stringify(b)).toMatchObject({ closed: true })
  return c.bodies.reduce((n: number, b: A) => n + b.volume, 0) as number
}
const thin = (sketchId: string, wall: Record<string, unknown>, more: Record<string, unknown> = {}) => ({ kind: 'extrude', name: 'Wall', sketchId, thin: wall, extent: { kind: 'distance', from: 0, to: 10 }, op: 'new', ...more })
const set = (feature: string, fields: Record<string, unknown>) => run<A>('reverse.feature.update', { feature, set: fields })

describe('a wall along a sketch’s lines', () => {
  it('stands to either side or half to each, by a parameter, back to regions, saved', async () => {
    await sketch('L', 'z', 0, [line(1, [0, 0], [30, 0]), line(2, [30, 0], [30, 20])])
    await run('reverse.parameter.add', { name: 'wall', expression: '2' })
    await add(thin('L', { thickness: 2 }, { exprs: { 'thin.thickness': 'wall' } }))
    expect(await volume()).toBeCloseTo(1000, 6)
    await set('Wall', { thin: { thickness: 2, side: 'left' }, exprs: { 'thin.thickness': 'wall' } })
    expect(await volume()).toBeCloseTo(960, 6)
    await set('Wall', { thin: { thickness: 2, side: 'right' }, exprs: { 'thin.thickness': 'wall' } })
    expect(await volume()).toBeCloseTo(1040, 6)
    await run('reverse.parameter.set', { parameter: 'wall', expression: '3' })
    expect(await volume()).toBeCloseTo((30 + 20 + 3) * 30, 6)
    // It follows the line.
    await run('reverse.sketch.edit', { sketch: 'L', set: { 2: { b: [30, 40] } } })
    expect(await volume()).toBeCloseTo((30 + 40 + 3) * 30, 6)
    const part = JSON.parse(JSON.stringify(collectReversePart()!))
    resetReverse()
    validateReversePart(part)
    applyReversePart(part)
    await run('reverse.build')
    expect(await volume()).toBeCloseTo((30 + 40 + 3) * 30, 6)
    expect((await refused('reverse.feature.update', { feature: 'Wall', set: { regions: 'all', thin: { thickness: 1 } } })).message).toMatch(/not both/)
  })

  it('goes round a bend, a closed outline and a spline', async () => {
    await sketch('Bend', 'z', 0, [line(1, [0, 0], [30, 0]), { id: 2, kind: 'arc', c: [30, 10], r: 10, start: -Math.PI / 2, sweep: Math.PI / 2 }, line(3, [40, 10], [40, 30])])
    await add(thin('Bend', { thickness: 3 }))
    expect(await volume()).toBeCloseTo((50 + 5 * Math.PI) * 30, 5)
    resetReverse()
    await sketch('Ring', 'z', 0, [line(1, [0, 0], [30, 0]), line(2, [30, 0], [30, 20]), line(3, [30, 20], [0, 20]), line(4, [0, 20], [0, 0]), { id: 5, kind: 'circle', c: [60, 10], r: 8 }])
    await add(thin('Ring', { thickness: 2 }))
    expect(await volume()).toBeCloseTo((32 * 22 - 28 * 18 + Math.PI * (81 - 49)) * 10, 5)
    // Back to its regions, all of them named.
    await set('Wall', { thin: null, regions: 'all' })
    expect(await volume()).toBeCloseTo((600 + 64 * Math.PI) * 10, 5)
    resetReverse()
    await sketch('Wave', 'z', 0, [{ id: 1, kind: 'spline', pts: [[0, 0], [15, 8], [30, 0], [45, -8], [60, 0]] }])
    await add(thin('Wave', { thickness: 2 }))
    const both = await volume()
    // Half to each side of a line that bends both ways alike: its length
    // times the wall, and the two sides together the whole.
    await set('Wall', { thin: { thickness: 1, side: 'left' } })
    const left = await volume()
    await set('Wall', { thin: { thickness: 1, side: 'right' } })
    expect((await volume()) + left).toBeCloseTo(both, 1)
    expect((await run<A>('reverse.export.step', { verify: true })).verify).toMatchObject({ ok: true })
  })

  it('is refused where the wall does not fit, with the place', async () => {
    await sketch('Bend', 'z', 0, [line(1, [0, 0], [30, 0]), { id: 2, kind: 'arc', c: [30, 3], r: 3, start: -Math.PI / 2, sweep: Math.PI }, line(3, [30, 6], [0, 6])])
    const r = await tried(thin('Bend', { thickness: 7 }))
    expect(r.status).toBe('failed')
    expect(r.message).toMatch(/^A wall of 7 mm does not go along the sketch: at \(30, 0\) its radius of 3 mm leaves no room for the wall inside it\./)
    const hit = await tried({ ...thin('Bend', { thickness: 6.5, side: 'right' }), name: 'Out' })
    expect(hit.status, hit.message).toBe('ok')
    await sketch('Fork', 'z', 0, [line(1, [0, 0], [20, 0]), line(2, [20, 0], [0, 2])])
    const f = await tried({ ...thin('Fork', { thickness: 4 }), name: 'Forked' })
    expect(f.status).toBe('failed')
    expect(f.message).toMatch(/too tight|runs into itself/)
  })
})

describe('a wall whose ends run on to the part', () => {
  const TRAY = 72000 - 56 * 36 * 28
  const tray = async () => {
    await box('Tray', [0, 0], [60, 40], [0, 30])
    await add({ kind: 'shell', name: 'Hollow', body: 'Tray', faces: [{ near: { at: [30, 20, 30], radius: 1 } }], thickness: 2 })
  }
  const joined = (thickness: number, more: Record<string, unknown> = {}) => thin('L', { thickness, toPart: true }, { extent: { kind: 'distance', from: 1, to: 20 }, op: 'join', ...more })

  it('meets a tray’s walls from a line drawn short of them, follows them, and is saved', async () => {
    await tray()
    await sketch('L', 'z', 0, [line(1, [10, 20], [50, 20])])
    // From the floor, 2 thick, up to 20: 18 high from wall to wall.
    await add(joined(3))
    expect(await volume()).toBeCloseTo(TRAY + 56 * 3 * 18, 4)
    expect((await run<A>('reverse.export.step', { verify: true })).verify).toMatchObject({ ok: true })
    await set('Hollow', { thickness: 4 })
    expect(await volume()).toBeCloseTo(72000 - 52 * 32 * 26 + 52 * 3 * 16, 4)
    await set('Hollow', { thickness: 2 })
    const part = JSON.parse(JSON.stringify(collectReversePart()!))
    resetReverse()
    validateReversePart(part)
    applyReversePart(part)
    await run('reverse.build')
    expect(await volume()).toBeCloseTo(TRAY + 56 * 3 * 18, 4)
    await set('Wall', { thin: { thickness: 3, toPart: false } })
    expect(await volume()).toBeCloseTo(TRAY + 40 * 3 * 18, 4)
    expect((await run<A>('reverse.feature.list', { feature: 'Wall' })).thin).toEqual({ thickness: 3, side: 'both' })
  })

  it('runs on at a slant and to a line of the sketch, and leaves an end that meets nothing', async () => {
    await tray()
    // A T: the stem ends on the bar, and only its other end runs on.
    await sketch('L', 'z', 0, [line(1, [10, 20], [50, 20]), line(2, [30, 20], [30, 10])])
    await add(joined(2))
    expect(await volume()).toBeCloseTo(TRAY + (56 * 2 + 17 * 2) * 18, 4)
    // Turned 45° towards a wall: its middle line is √2 as long as deep.
    await run('reverse.feature.remove', { feature: 'Wall' })
    await sketch('Slant', 'z', 0, [line(1, [20, 15], [25, 20])])
    await add({ ...joined(2), sketchId: 'Slant' })
    expect(await volume()).toBeCloseTo(TRAY + 36 * Math.SQRT2 * 2 * 18, 4)
    // Higher than the walls it runs over them: both ends as drawn, and told.
    const over = (await set('Wall', { extent: { kind: 'distance', from: 1, to: 40 } })).result
    expect(over.status).toBe('ok')
    expect(over.warning).toMatch(/The wall’s ends at \(20, 15, 0\) and at \(25, 20, 0\) meet nothing of .* running on over their whole height, and stay as drawn/)
    expect(await volume()).toBeCloseTo(TRAY + 5 * Math.SQRT2 * 2 * 38, 4)
    // It has to be joined to something, by a distance.
    const alone = await tried({ ...joined(2, { op: 'new' }), name: 'Alone' })
    expect(alone).toMatchObject({ status: 'failed', message: expect.stringMatching(/run on to the part it is joined to: join it/) })
    const next = await tried({ ...joined(2, { extent: { kind: 'toNext', from: 0 } }), name: 'Next' })
    expect(next).toMatchObject({ status: 'failed', message: expect.stringMatching(/ends at a distance or at a plane/) })
  })
})

describe('a rib', () => {
  /** A tray 60 × 40 × 30 with walls and floor of 2, open at the top. */
  async function tray() {
    await box('Tray', [0, 0], [60, 40], [0, 30])
    await add({ kind: 'shell', name: 'Hollow', body: 'Tray', faces: [{ near: { at: [30, 20, 30], radius: 1 } }], thickness: 2 })
  }
  const TRAY = 72000 - 56 * 36 * 28

  it('fills a tray from a line to its floor and walls, with a draft, by a parameter', async () => {
    await tray()
    // On y = 20: u is z, v is x.
    await sketch('Line', 'y', 20, [line(1, [20, 10], [20, 50])])
    await run('reverse.parameter.add', { name: 't', expression: '3' })
    await add({ kind: 'rib', name: 'Rib', body: 'Tray', sketchId: 'Line', thickness: 3, exprs: { thickness: 't' } })
    expect(await volume()).toBeCloseTo(TRAY + 56 * 18 * 3, 4)
    await run('reverse.parameter.set', { parameter: 't', expression: '4' })
    expect(await volume()).toBeCloseTo(TRAY + 56 * 18 * 4, 4)
    await set('Rib', { draftDeg: 2 })
    expect(await volume()).toBeCloseTo(TRAY + 56 * (18 * 4 + 18 * 18 * Math.tan(Math.PI / 90)), 4)
    await set('Rib', { draftDeg: 0, side: 'left' })
    const b = await run<A>('reverse.body.describe', { body: 'Tray', where: { kind: 'plane', madeBy: 'Rib' } })
    expect(b.bodies[0].faceList.filter((f: A) => Math.abs(f.normal[1]) > 0.99).map((f: A) => Math.round(f.centroid[1] * 1e6) / 1e6).sort()).toEqual([20, 24])
    expect((await run<A>('reverse.export.step', { verify: true })).verify).toMatchObject({ ok: true })
    const part = JSON.parse(JSON.stringify(collectReversePart()!))
    resetReverse()
    validateReversePart(part)
    applyReversePart(part)
    await run('reverse.build')
    expect(await volume()).toBeCloseTo(TRAY + 56 * 18 * 4, 4)
  })

  it('fills a tray under an arc, with a draft as thick as asked where the arc stands highest', async () => {
    await tray()
    // Up 6 over a chord of 56, u is z and v is x.
    const r = (28 * 28 + 36) / 12
    const half = Math.asin(28 / r)
    await sketch('Bow', 'y', 20, [{ id: 1, kind: 'arc', c: [16 - r, 30], r, start: -half, sweep: 2 * half, fixed: true }])
    await add({ kind: 'rib', name: 'Rib', body: 'Tray', sketchId: 'Bow', thickness: 2 })
    // Down to the floor at 2, by slices across.
    const deep = (x: number) => Math.sqrt(r * r - x * x) + 16 - r - 2
    const over = (f: (x: number) => number) => Array.from({ length: 4000 }, (_, i) => f(-28 + (56 * (i + 0.5)) / 4000)).reduce((s, v) => s + v, 0) * (56 / 4000)
    expect(await volume()).toBeCloseTo(TRAY + over((x) => 2 * deep(x)), 2)
    await set('Rib', { draftDeg: 2 })
    const lean = Math.tan(Math.PI / 90)
    expect(await volume()).toBeCloseTo(TRAY + over((x) => 2 * deep(x) + lean * (14 * 14 - (14 - deep(x)) ** 2)), 2)
  })

  it('fills a corner under a slanting line, and a T of ribs', async () => {
    await box('Floor', [0, 0], [60, 40], [0, 5])
    await box('Upright', [0, 0], [5, 40], [0, 50], 'join')
    const bare = await volume()
    await sketch('Slant', 'y', 20, [line(1, [30, 5], [5, 35])])
    await add({ kind: 'rib', name: 'Gusset', sketchId: 'Slant', thickness: 4 })
    expect(await volume()).toBeCloseTo(bare + (25 * 30 * 4) / 2, 4)
    const wrong = await run<A>('reverse.feature.update', { feature: 'Gusset', set: { reverse: true } })
    const other = await run<A>('reverse.feature.update', { feature: 'Gusset', set: { reverse: false } })
    const said = [wrong, other].map((x) => x.result)
    expect(said.map((x) => x.status).sort()).toEqual(['failed', 'ok'])
    expect(said.find((x) => x.status === 'failed').message).toMatch(/^The part does not close the rib: filled from its line towards \(.*\), it runs on past the part\. Carry the ends of the line to faces of the body, or fill its other side \(reverse\)\.$/)
  })

  it('is refused over the part, and inside it', async () => {
    await tray()
    await sketch('Over', 'y', 20, [line(1, [40, 10], [40, 50])])
    const over = await tried({ kind: 'rib', name: 'Rib', sketchId: 'Over', thickness: 3 })
    expect(over.message).toMatch(/does not close the rib/)
    await sketch('In', 'y', 20, [line(1, [1, 10], [1, 50])])
    const inside = await tried({ kind: 'rib', name: 'Rib 2', body: 'Tray', sketchId: 'In', thickness: 1, reverse: true })
    expect(inside.status).toBe('failed')
  })
})
