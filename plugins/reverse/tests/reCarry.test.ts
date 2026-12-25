// SPDX-License-Identifier: AGPL-3.0-only
// The model carried with the scan (core/carry.ts) and coordinate systems
// (src/core/systems.ts), through the commands: a part of every kind of
// feature told on the axes, turned and moved with its scan and the same
// solid after, at the same distance off the scan; back again, undone in one
// step; a sketch laid on a named system, and STEP written in one.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { boxMesh } from '../../../tests/helpers'
import { refused, run, startHeadless, stlBytes, undoLabels, type Headless } from '../../../tests/commandKit'
import { rigidApply, type Rigid } from '../../../src/core/deviation/rigid'
import type { Vec3 } from '../../../src/core/types'
import { useStore } from '../../../src/state/store'
import { createReverseSession, installReverseSession, type ReverseSession } from '../app/reSession'
import { followAlignment } from '../app/alignFollow'
import { applyReversePart, collectReversePart, validateReversePart } from '../app/projectSection'
import { ReClient } from '../core/reClient'
import { useReverse } from '../state/reStore'
import { localKernel } from './reLocal'
import plugin from '../plugin'
import { resetReverse } from './reReset'

vi.setConfig({ testTimeout: 240_000 })

interface Result { status: string; message?: string; warning?: string }
interface Face { area: number; centroid: Vec3; kind: string }
interface Applied { applied: { rotation: number[]; translation: number[] }; carried?: Record<string, number> }

let headless: Headless
let session: ReverseSession
const stops: (() => void)[] = []

beforeAll(async () => {
  plugin.install?.()
  headless = await startHeadless()
  session = createReverseSession({ sceneRef: { current: null }, kernel: () => new ReClient(localKernel()) })
  stops.push(installReverseSession(session), session.watch(), followAlignment())
  await run('scan.open', { bytes: stlBytes(boxMesh(40, 40)), name: 'box.stl', discard: true })
}, 120_000)
afterAll(() => {
  for (const stop of stops) stop()
  headless.stop()
})
beforeEach(async () => {
  resetReverse()
  if (useStore.getState().appliedAlignment) await run('align.clear')
  for (const s of useStore.getState().systems) await run('align.system.remove', { name: s.name })
})

const add = async (feature: Record<string, unknown>) => {
  const { result } = await run<{ result: Result }>('reverse.feature.add', { feature })
  if (feature.kind !== 'sketch') expect(result.status, `${String(feature.name)}: ${result.message}`).toBe('ok')
  return result
}
const world = (axis: string, offset?: number) => ({ kind: 'world', axis, ...(offset === undefined ? {} : { offset }) })
const bodies = () => useReverse.getState().bodies
const faces = async () => (await run<{ bodies: { faceList: Face[] }[] }>('reverse.body.describe', {})).bodies.map((b) => b.faceList)
const built = async () => {
  await run('reverse.build')
  for (const f of useReverse.getState().features) if (f.kind !== 'sketch') expect(useReverse.getState().results[f.id], f.name).toMatchObject({ status: 'ok' })
}
const at = (m: Rigid, p: Vec3): Vec3 => {
  const out = new Float64Array(3)
  rigidApply(m, p[0], p[1], p[2], out)
  return [out[0], out[1], out[2]]
}
const rigidOf = (a: Applied['applied']): Rigid => ({ r: Float64Array.from(a.rotation), t: Float64Array.from(a.translation) })
const areaOf = (list: Face[], kind: string) => list.filter((f) => f.kind === kind).reduce((s, f) => s + f.area, 0)
/** Every flat face of the bodies is where the move takes it, of the same
 *  size, and the others come to the same areas: a round one may be split
 *  elsewhere, where its seam falls. */
const sameMoved = (before: Face[][], after: Face[][], m: Rigid, mm = 2e-3) => {
  expect(after).toHaveLength(before.length)
  before.forEach((list, b) => {
    for (const kind of new Set(list.map((f) => f.kind))) expect(areaOf(after[b], kind) / areaOf(list, kind), kind).toBeCloseTo(1, 4)
    for (const f of list.filter((x) => x.kind === 'plane')) {
      const to = at(m, f.centroid)
      const near = after[b].filter((g) => g.kind === f.kind && Math.hypot(g.centroid[0] - to[0], g.centroid[1] - to[1], g.centroid[2] - to[2]) < mm)
      expect(near.some((g) => Math.abs(g.area - f.area) < 1e-3 * f.area + 1e-3), `${f.kind} of ${f.area} at ${f.centroid.join(', ')}`).toBe(true)
    }
  })
}
/** A turn about no axis of the part's, and a carry. */
const TILTED = { origin: { point: [12, -7, 5] }, z: { direction: [0.3, -0.2, -1] }, x: { direction: [-0.5, 1, 0.1] } }

const part = async () => {
  await add({ kind: 'sketch', name: 'Plan', plane: world('z', 0), sketch: { shapes: [{ kind: 'rectangle', id: 1, from: [-40, -30], to: [40, 30], fixed: true }] } })
  await add({ kind: 'extrude', name: 'Plate', sketchId: 'Plan', regions: 'all', extent: { kind: 'distance', from: 0, to: 10 }, op: 'new' })
  await add({ kind: 'sketch', name: 'Spot', plane: world('z', 10), sketch: { entities: [{ id: 1, kind: 'circle', c: [-20, 10], r: 5, fixed: true }] } })
  await add({ kind: 'extrude', name: 'Boss', sketchId: 'Spot', regions: 'all', extent: { kind: 'toPlane', from: 0, plane: world('z', 25) }, op: 'join' })
  await add({ kind: 'thread', name: 'Screw', body: 'Plate', face: { kind: 'cylinder', near: { at: [-20, 10, 17.5], radius: 2 } }, size: 'M10', length: 6, start: 2 })
  await add({ kind: 'sketch', name: 'Mark', plane: world('z', 0), sketch: { entities: [{ id: 1, kind: 'circle', c: [0, 0], r: 3, fixed: true }] } })
  await add({ kind: 'extrude', name: 'Bore', sketchId: 'Mark', regions: 'all', extent: { kind: 'distance', from: -1, to: 11 }, op: 'cut' })
  await add({ kind: 'pattern', name: 'Row', body: 'Plate', features: ['Bore'], mode: 'linear', axis: world('x'), count: 3, step: 12 })
  await add({ kind: 'cutPlane', name: 'End', body: 'Plate', plane: world('y', -25), keep: 1 })
  await add({ kind: 'fillet', name: 'Corners', body: 'Plate', radius: 2, edges: [{ box: { min: [39.9, -30, 4.9], max: [40.1, 31, 5.1] } }] })
  await add({ kind: 'draft', name: 'Lean', body: 'Plate', neutral: world('z', 0), faces: [{ near: { at: [-40, 2.5, 5], radius: 1 } }], angleDeg: 5 })
  await add({ kind: 'moveBody', name: 'Twin', bodies: ['Plate'], pivot: [0, 0, 0], translate: [5, 0, 50], rotate: [20, 0, 30], copy: true })
}

describe('a model carried with its scan', () => {
  it('is the same solids, moved, whatever they are told on — and back again to the numbers it had', async () => {
    await part()
    const was = await faces()
    const volumes = bodies().map((b) => b.volume)
    const features = JSON.parse(JSON.stringify(useReverse.getState().features))
    const steps = undoLabels().length

    const moved = await run<Applied>('align.frame', { ...TILTED, carry: true })
    expect(moved.carried).toEqual({ features: features.length, elements: 0, sections: 0, notes: 0, systems: 0 })
    expect(undoLabels()).toHaveLength(steps + 1)
    await built()
    bodies().forEach((b, i) => expect(b.volume).toBeCloseTo(volumes[i], 2))
    sameMoved(was, await faces(), rigidOf(moved.applied))

    // The numbers read as they did, on the axes they were given on.
    const twin = useReverse.getState().features.find((f) => f.name === 'Twin')
    expect(twin).toMatchObject({ translate: [5, 0, 50], rotate: [20, 0, 30], pivot: [0, 0, 0] })
    // And are still what an edit changes: the bores 10 apart, along the
    // plate as it lies.
    await run('reverse.feature.update', { feature: 'Row', set: { step: 10 } })
    await built()
    const last = at(rigidOf(moved.applied), [20, 0, 5])
    expect((await faces())[0].some((f) => f.kind === 'cylinder' && Math.hypot(...last.map((v, k) => v - f.centroid[k])) < 1e-3)).toBe(true)
    await run('history.undo')

    await run('history.undo')
    expect(useStore.getState().appliedAlignment).toBeNull()
    expect(JSON.parse(JSON.stringify(useReverse.getState().features))).toEqual(features)
    await built()
    sameMoved(was, await faces(), { r: Float64Array.from([1, 0, 0, 0, 1, 0, 0, 0, 1]), t: new Float64Array(3) })
  })

  it('fits the scan as it did, goes on carried, and comes back clear of it all', async () => {
    // The scan is a box: a model of it, off by a tenth on one side.
    const c = useStore.getState().modelCenter
    const box = (await run<{ scan: { bounds: { min: Vec3; max: Vec3 } } }>('session.state')).scan.bounds
    await add({ kind: 'sketch', name: 'Plan', plane: world('z', box.min[2]), sketch: { shapes: [{ kind: 'rectangle', id: 1, from: [box.min[0], box.min[1]], to: [c[0], box.max[1] + 0.1], fixed: true }] } })
    await add({ kind: 'extrude', name: 'Half', sketchId: 'Plan', regions: 'all', extent: { kind: 'toPlane', from: 0, plane: world('z', box.max[2]) }, op: 'new' })
    await add({ kind: 'mirror', name: 'Other half', body: 'Half', plane: world('x', c[0]), join: true })
    const fit = async () => {
      const r = await run<{ rms: number; p95?: number }>('reverse.body.compare')
      return r.rms
    }
    const before = await fit()
    expect(before).toBeGreaterThan(0.005)
    const original = JSON.stringify(useReverse.getState().features)
    await run('align.frame', { ...TILTED, carry: true })
    expect(await fit()).toBeCloseTo(before, 4)
    // Moved once with the model, the next alignment takes it along too.
    await run('align.datum', { origin: { point: [3, 4, 5] }, carry: true })
    expect(await fit()).toBeCloseTo(before, 4)
    await run('align.clear', { carry: true })
    expect(await fit()).toBeCloseTo(before, 4)
    for (const f of useReverse.getState().features) {
      expect(f.pose, f.name).toBeUndefined()
      if ('plane' in f && f.plane?.kind === 'world') expect(f.plane).toEqual(JSON.parse(original).find((x: { id: number }) => x.id === f.id).plane)
    }
  })

  it('is saved and opened as it stands, and a pose that is none refused', async () => {
    await part()
    await run('align.frame', { ...TILTED, carry: true })
    await built()
    const was = await faces()
    const saved = JSON.parse(JSON.stringify(collectReversePart()))
    resetReverse()
    applyReversePart(validateReversePart(saved))
    await built()
    sameMoved(was, await faces(), { r: Float64Array.from([1, 0, 0, 0, 1, 0, 0, 0, 1]), t: new Float64Array(3) })
    const cut = saved.features.find((f: { kind: string }) => f.kind === 'cutPlane')
    expect(cut.plane.pose).toHaveLength(12)
    cut.plane.pose[0] = 2
    expect(() => validateReversePart(saved)).toThrow(/plane\.pose/)
  })

  it('stays as it was without: the sketches go, the axes they were told on do not', async () => {
    await add({ kind: 'sketch', name: 'Plan', plane: world('z', 0), sketch: { shapes: [{ kind: 'rectangle', id: 1, from: [-5, -5], to: [5, 5], fixed: true }] } })
    await add({ kind: 'extrude', name: 'Block', sketchId: 'Plan', regions: 'all', extent: { kind: 'distance', from: 0, to: 10 }, op: 'new' })
    await add({ kind: 'moveBody', name: 'Shift', bodies: ['Block'], translate: [5, 0, 0], rotate: [0, 0, 0] })
    const moved = await run<Applied>('align.datum', { origin: { point: [1, 2, 3] } })
    expect(moved.carried).toBeUndefined()
    const [plan, , shift] = useReverse.getState().features
    expect(plan).toMatchObject({ plane: world('z', 0), frame: { origin: [-1, -2, -3] } })
    expect(shift.pose).toBeUndefined()
  })
})

describe('coordinate systems', () => {
  const stepBounds = async (input: Record<string, unknown>) => {
    const out = await run<{ file: { bytes: Uint8Array }; system?: { name: string; origin: Vec3 }; verify: { ok: boolean }; status: string }>('reverse.export.step', { verify: true, ...input })
    expect(out.verify.ok, out.status).toBe(true)
    // Every point in the file: the corners, and the frames' zeros.
    const at = [...new TextDecoder().decode(out.file.bytes).replace(/\s+/g, '').matchAll(/CARTESIAN_POINT\('[^']*',\(([^)]*)\)\)/g)].map((m) => m[1].split(',').map(Number)).filter((p) => p.length === 3)
    const min = [0, 1, 2].map((k) => Math.min(...at.map((p) => p[k])))
    const max = [0, 1, 2].map((k) => Math.max(...at.map((p) => p[k])))
    return { out, at, min, max }
  }

  it('are named without moving anything, go with the scan, and write the STEP where they lie', async () => {
    const made = await run<{ system: { name: string; origin: Vec3; z: Vec3 }; systems: { name: string }[] }>('align.system.add', { name: 'Assembly' })
    expect(made.system).toMatchObject({ name: 'Assembly', origin: [0, 0, 0], z: [0, 0, 1] })
    expect(made.systems.map((s) => s.name)).toEqual(['Assembly', 'scanner'])
    expect(undoLabels().at(-1)).toBe('Agent: coordinate system Assembly')
    expect(useStore.getState().appliedAlignment).toBeNull()

    // The part is laid square to its own faces, and modelled there.
    await run('align.frame', TILTED)
    await run('align.system.add', { name: 'Mating face', origin: { point: [0, 0, 20] }, z: { direction: [1, 0, 0] }, x: { direction: [0, 1, 0] } })
    await add({ kind: 'sketch', name: 'Plan', plane: world('z', 0), sketch: { shapes: [{ kind: 'rectangle', id: 1, from: [0, 0], to: [20, 10], fixed: true }] } })
    await add({ kind: 'extrude', name: 'Block', sketchId: 'Plan', regions: 'all', extent: { kind: 'distance', from: 0, to: 30 }, op: 'new' })

    const own = await stepBounds({})
    expect(own.out.system).toBeUndefined()
    expect([...own.min, ...own.max].map((v) => +v.toFixed(3) + 0)).toEqual([0, 0, 0, 20, 10, 30])
    // Told on the face: X along the part's Y, Y along its Z, Z along its X.
    const face = await stepBounds({ system: 'mating FACE' })
    expect(face.out.system).toMatchObject({ name: 'Mating face', origin: [0, 0, 20] })
    expect([...face.min, ...face.max].map((v) => +v.toFixed(3) + 0)).toEqual([0, -20, 0, 10, 10, 20])
    // The assembly's frame is the scanner's here: where the part was found.
    const back = (p: Vec3) => {
      const a = useStore.getState().appliedAlignment!
      const d = p.map((v, i) => v - a.t[i])
      return [0, 1, 2].map((i) => a.r[i] * d[0] + a.r[3 + i] * d[1] + a.r[6 + i] * d[2])
    }
    const corners = [0, 20].flatMap((x) => [0, 10].flatMap((y) => [0, 30].map((z) => back([x, y, z]))))
    for (const system of ['Assembly', 'scanner']) {
      const there = await stepBounds({ system })
      for (const c of corners) expect(there.at.some((p) => Math.hypot(...p.map((v, k) => v - c[k])) < 1e-3), `${system}: ${c.join(', ')}`).toBe(true)
    }
    expect((await refused('reverse.export.step', { system: 'Fixture' })).message).toBe('There is no coordinate system “Fixture”: there are Assembly, Mating face, scanner. align.system.add makes one.')
    expect((await refused('align.system.add', { name: 'assembly' })).message).toContain('called assembly already')
    expect((await refused('align.system.add', { name: 'Scanner' })).code).toBe('invalid_input')
    expect((await refused('align.system.remove', { name: 'scanner' })).message).toContain('stays')
  })

  it('take a sketch and an axis, which stay on them as the scan moves and when they are taken away', async () => {
    await run('align.system.add', { name: 'Jig', origin: { point: [10, 0, 0] }, z: { direction: [1, 0, 0] }, x: { direction: [0, 1, 0] } })
    await add({ kind: 'sketch', name: 'Pad', plane: { kind: 'world', axis: 'z', offset: 4, system: 'jig' }, sketch: { shapes: [{ kind: 'rectangle', id: 1, from: [1, 2], to: [5, 8], fixed: true }] } })
    await add({ kind: 'extrude', name: 'Block', sketchId: 'Pad', regions: 'all', extent: { kind: 'distance', from: 0, to: 2 }, op: 'new' })
    await add({ kind: 'pattern', name: 'Row', body: 'Block', mode: 'linear', axis: { kind: 'world', axis: 'x', system: 'Jig' }, count: 2, step: 20 })
    const list = await run<{ features: { plane?: string }[] }>('reverse.feature.list')
    expect(list.features[0].plane).toBe('XY plane of Jig at Z = 4.00')
    const middle = (b: { box?: { min: Vec3; max: Vec3 } }) => [0, 1, 2].map((k) => +((b.box!.min[k] + b.box!.max[k]) / 2).toFixed(4) + 0)
    // u along the part's Y, v along its Z, out along its X from 10 + 4.
    expect(bodies().map(middle)).toEqual([[15, 3, 5], [15, 23, 5]])
    await run('align.system.remove', { name: 'Jig' })
    await built()
    expect(bodies().map(middle)).toEqual([[15, 3, 5], [15, 23, 5]])
    // As the list gives a reference, it is taken back.
    const pad = useReverse.getState().features[0]
    const { result } = await run<{ result: Result }>('reverse.feature.update', { feature: 'Pad', set: { plane: { ...('plane' in pad ? pad.plane : {}), offset: 6 } } })
    expect(result).toBeDefined()
    await built()
    expect(middle(bodies()[0])).toEqual([17, 3, 5])
  })

  it('stay with an axis a plane is laid through and with a plane stacked at offsets, the system taken away', async () => {
    await run('align.system.add', { name: 'Jig', origin: { point: [4, 3, 2] }, z: { direction: [1, 0, 0] }, x: { direction: [0, 1, 0.5] } })
    type Frame = Record<'origin' | 'normal' | 'basisU' | 'basisV', Vec3>
    const frame = async (plane: unknown): Promise<number[]> => {
      const { frame: f, ...o } = await run<{ frame?: Frame } & Frame>('reverse.plane.describe', { plane })
      const g = f ?? o
      return [g.origin, g.normal, g.basisU, g.basisV].flat().map((v) => +v.toFixed(6) + 0)
    }
    const stack = async (plane: unknown) => JSON.stringify(await run('reverse.section.stack', { plane, offsets: [-2, 0, 3] }))
    const radial = { kind: 'radial', axis: { ...world('x'), system: 'Jig' }, angleDeg: 30 }
    const flat = { ...world('z'), system: 'Jig' }
    const [through, stacked, upright] = [await frame(radial), await stack(flat), await stack({ ...flat, up: 'x' })]
    expect(through.slice(0, 3)).toEqual([4, 3, 2])
    expect(stacked).not.toBe(await stack(world('z')))
    expect(upright).not.toBe(stacked)
    await add({ kind: 'sketch', name: 'Half', plane: radial, sketch: { shapes: [{ kind: 'rectangle', id: 1, from: [1, 0], to: [5, 8], fixed: true }] } })
    await add({ kind: 'extrude', name: 'Block', sketchId: 'Half', regions: 'all', extent: { kind: 'distance', from: 0, to: 2 }, op: 'new' })
    await add({ kind: 'pattern', name: 'Row', body: 'Block', mode: 'linear', axis: radial.axis, count: 2, step: 20 })
    await run('align.system.remove', { name: 'Jig' })

    // The axis as the pattern has it, and the planes as the sketch has them.
    const [half, , row] = useReverse.getState().features as unknown as [{ plane: { pose: number[] } }, unknown, { axis: Record<string, unknown> }]
    expect(row.axis.pose).toHaveLength(12)
    expect(await frame({ ...radial, axis: row.axis })).toEqual(through)
    expect(await frame(half.plane)).toEqual(through)
    const { system: _name, ...unnamed } = row.axis
    void _name
    expect(await frame({ ...radial, axis: unnamed })).toEqual(through)
    const carried = { ...flat, pose: row.axis.pose }
    expect(await stack(carried)).toBe(stacked)
    expect(await stack({ ...carried, up: 'x' })).toBe(upright)
    // Told on two sets of axes at once, it is on neither.
    const other = [1, 0, 0, 9, 0, 1, 0, 0, 0, 0, 1, 0]
    expect((await refused('reverse.plane.describe', { plane: { ...radial, axis: row.axis, pose: other } })).message).toContain('its axis on others')
  })

  it('are read with the scan, and undone', async () => {
    await run('align.system.add', { name: 'Assembly', origin: { point: [1, 2, 3] } })
    expect((await run<{ scan: { systems: unknown[] } }>('session.state')).scan.systems).toEqual([{ name: 'Assembly', origin: [1, 2, 3], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }])
    await run('history.undo')
    expect(useStore.getState().systems).toEqual([])
  })
})
