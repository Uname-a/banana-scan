// SPDX-License-Identifier: AGPL-3.0-only
// Lines read off the scan with a part standing on them, laid with the scan by
// every alignment that carries the model: the lines are where they were on
// the scan, told as well as they were and not looked for again, the part is
// the same solids moved, and an undo has all of it as it was — and once a
// surface is fitted anew after it, line and part follow in the new pose.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
// The plugin first: the command modules load in its order.
import plugin from '../plugin'
import { rigidApply, rigidRotate, type Rigid } from '../../../src/core/deviation/rigid'
import type { CylinderFit, ElementKind, LineFit, Vec3 } from '../../../src/core/types'
import { addScaled, cross, dot, len, sub } from '../../../src/core/vec'
import { installHistory } from '../../../src/state/historyStore'
import { useStore } from '../../../src/state/store'
import { run, startHeadless, stlBytes, undoLabels, type Headless } from '../../../tests/commandKit'
import { posed, pulledSheet, sheets, soup, straight, turnedSheet, type Sheet } from '../../../tests/regionKit'
import { followAlignment } from '../app/alignFollow'
import { createReverseSession, installReverseSession, type ReverseSession } from '../app/reSession'
import { ReClient } from '../core/reClient'
import { useReverse } from '../state/reStore'
import { localKernel } from './reLocal'
import { resetReverse } from './reReset'

vi.setConfig({ testTimeout: 240_000 })

interface Face { area: number; centroid: Vec3; kind: string }
interface Applied { applied: { rotation: number[]; translation: number[] }; carried?: Record<string, number> }

let headless: Headless
let session: ReverseSession
/** How often a line was looked for on the scan. */
let looks = 0
const stops: (() => void)[] = []
beforeAll(async () => {
  plugin.install?.()
  headless = await startHeadless()
  session = createReverseSession({ sceneRef: { current: null }, kernel: () => new ReClient(localKernel()) })
  stops.push(installReverseSession(session), session.watch(), followAlignment(), installHistory())
  const client = headless.session.clientRef.current!
  const ask = client.regionLine.bind(client)
  client.regionLine = (...input) => {
    looks++
    return ask(...input)
  }
}, 120_000)
afterAll(() => {
  for (const stop of stops) stop()
  headless.stop()
})

// Two posts standing apart, the second leaning 4°; three walls of a box
// leaning in by 1.5°, and three more that stand 3° over.
const lean = (deg: number, by: Vec3, at: Sheet): Sheet => (s, t) => {
  const [x, y, z] = at(s, t)
  const [c, d] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)]
  return [by[0] + x * c + z * d, by[1] + y, by[2] + z * c - x * d]
}
const post = turnedSheet((t) => [20, 30 * t], 120)
const walls = ([[[0, 0], [30, 0]], [[30, 0], [30, 25]], [[30, 25], [0, 25]]] as [[number, number], [number, number]][]).map(([a, b]) => pulledSheet(straight(a, b), 20, 1.5))
const list = [
  { at: post, across: 60, along: 45 },
  { at: lean(4, [60, 0, 0], post), across: 60, along: 45 },
  ...walls.map((at) => ({ at: lean(0, [0, 100, 0], at), across: 40, along: 34 })),
  ...walls.map((at) => ({ at: lean(3, [60, 100, 0], at), across: 40, along: 34 })),
]
const scan = sheets(list, 0.03, 3)
/** The same part as another file has it, somewhere else. */
const elsewhere = sheets(list, 0.03, 3, (p) => posed(p))

const s = () => useStore.getState()
const element = (id: number) => s().elements.find((e) => e.id === id)!
const line = (id: number) => element(id).fit as LineFit
const deg = (a: Vec3, b: Vec3) => (Math.asin(Math.min(1, len(cross(a, b)))) * 180) / Math.PI
const off = (p: Vec3, at: Vec3, dir: Vec3) => len(addScaled(sub(p, at), dir, -dot(sub(p, at), dir)))
const put = (m: Rigid, p: Vec3): Vec3 => {
  const out = new Float64Array(3)
  rigidApply(m, ...p, out)
  return [out[0], out[1], out[2]]
}
const turn = (m: Rigid, v: Vec3): Vec3 => {
  const out = new Float64Array(3)
  rigidRotate(m, ...v, out)
  return [out[0], out[1], out[2]]
}
const rigidOf = (a: Applied['applied']): Rigid => ({ r: Float64Array.from(a.rotation), t: Float64Array.from(a.translation) })

/** The vertices of each sheet as the scan has numbered them. */
let pieces: number[][] = []
const construct = async (kind: string, method: string, rest: Record<string, unknown>) => (await run<{ element: { id: number } }>('element.construct', { kind, method, ...rest })).element.id
const fitted = async (kind: string, piece: number) => (await run<{ element: { id: number } }>('element.fit_marked', { kind, vertices: pieces[piece] })).element.id
const add = async (feature: Record<string, unknown>) => {
  const { result } = await run<{ result: { status: string; message?: string } }>('reverse.feature.add', { feature })
  if (feature.kind !== 'sketch') expect(result, String(feature.name)).toMatchObject({ status: 'ok' })
}
const rectangle = (from: [number, number], to: [number, number]) => ({ shapes: [{ kind: 'rectangle', id: 1, from, to, fixed: true }] })

/** Elements and features: a found axis and a found pull, a plane square
 *  to the axis, and a part standing on all three. */
const model = async () => {
  const cylinder = await fitted('cylinder', 0)
  const planes = [await fitted('plane', 2), await fitted('plane', 3), await fitted('plane', 4)]
  const axis = await construct('line', 'line-turned-axis', { refs: [cylinder] })
  const pull = await construct('line', 'line-pull-direction', { refs: planes })
  const marked = await construct('line', 'line-turned-axis', { vertices: pieces[1] })
  const spot = await construct('point', 'point-coords', { params: [0, 50, 4] })
  const square = await construct('plane', 'plane-line-point', { refs: [axis, spot] })
  const world = (axisName: string, offset = 0) => ({ kind: 'world', axis: axisName, offset })
  await add({ kind: 'sketch', name: 'Profile', plane: world('y'), sketch: rectangle([0, 30], [10, 40]) })
  await add({ kind: 'revolve', name: 'Ring', sketchId: 'Profile', axis: { kind: 'element', id: axis }, op: 'new' })
  await add({ kind: 'sketch', name: 'Plan', plane: world('z'), sketch: rectangle([-60, -60], [100, 60]) })
  await add({ kind: 'extrude', name: 'Plate', sketchId: 'Plan', regions: 'all', extent: { kind: 'distance', from: -20, to: -5 }, op: 'new' })
  await add({ kind: 'sketch', name: 'Bar', plane: { kind: 'radial', axis: { kind: 'element', id: axis }, angleDeg: 30 }, sketch: rectangle([50, 0], [60, 12]) })
  await add({ kind: 'extrude', name: 'Post', sketchId: 'Bar', regions: 'all', extent: { kind: 'distance', from: 0, to: 8 }, op: 'new' })
  await add({ kind: 'cutPlane', name: 'Upper', body: 'Ring', plane: { kind: 'plane', id: square }, keep: 1 })
  await add({ kind: 'cutPlane', name: 'Slant', body: 'Plate', plane: { kind: 'radial', axis: { kind: 'element', id: pull }, angleDeg: 40, offset: 60 }, keep: 1 })
  await add({ kind: 'hole', name: 'Bore', body: 'Plate', axis: { kind: 'element', id: cylinder }, radius: 25, depth: null })
  await add({ kind: 'sketch', name: 'Pin', plane: { kind: 'plane', id: square }, sketch: rectangle([2, 2], [6, 8]) })
  await add({ kind: 'extrude', name: 'Peg', sketchId: 'Pin', regions: 'all', extent: { kind: 'distance', from: 0, to: 5 }, op: 'new' })
  await add({ kind: 'sketch', name: 'Off', plane: world('y'), sketch: rectangle([0, 130], [8, 140]) })
  await add({ kind: 'revolve', name: 'Collar', sketchId: 'Off', axis: { kind: 'element', id: pull }, angleDeg: 90, op: 'new' })
  await session.settled()
  return { cylinder, planes, axis, pull, marked, square }
}
const faces = async () => (await run<{ bodies: { faceList: Face[] }[] }>('reverse.body.describe', {})).bodies.map((b) => b.faceList)
const volumes = () => useReverse.getState().bodies.map((b) => b.volume)
const allBuilt = () => {
  const { features, results } = useReverse.getState()
  for (const f of features) if (f.kind !== 'sketch' && !f.suppressed) expect(results[f.id], f.name).toMatchObject({ status: 'ok' })
}
/** Every flat face where the move takes it, and as large. */
const sameMoved = (before: Face[][], after: Face[][], m: Rigid, mm = 3e-3) => {
  expect(after).toHaveLength(before.length)
  before.forEach((was, b) => {
    for (const f of was.filter((x) => x.kind === 'plane')) {
      const to = put(m, f.centroid)
      expect(after[b].some((g) => g.kind === f.kind && len(sub(g.centroid, to)) < mm && Math.abs(g.area - f.area) < 1e-3 * f.area + 1e-3), `body ${b}: ${f.kind} of ${f.area} at ${f.centroid.join(', ')}`).toBe(true)
    }
  })
}
const refit = async (id: number, kind: ElementKind, piece: number) => {
  s().editElement(id)
  await headless.session.measure.runDraftPaintFit(kind, Uint32Array.from(pieces[piece]))
  expect(headless.session.measure.confirmDraft()).toBe(id)
  await headless.session.measure.linesSettled()
}
/** What the workspace does as the elements change (useReverseWorkspace). */
const follow = async () => {
  if (!session.measuredChanged()) return false
  useReverse.setState((x) => ({ buildVersion: x.buildVersion + 1 }))
  await session.settled()
  return true
}
const kept = () => JSON.parse(JSON.stringify({ features: useReverse.getState().features, elements: s().elements }))

const open = async () => {
  resetReverse()
  await run('scan.open', { bytes: stlBytes(soup(scan)), name: 'part.stl', discard: true })
  pieces = await Promise.all(
    scan.parts.map(async (own) => {
      const [min, max]: [Vec3, Vec3] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]]
      for (const v of own) for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], scan.positions[v * 3 + k])
        max[k] = Math.max(max[k], scan.positions[v * 3 + k])
      }
      return (await run<{ vertices: number[] }>('scan.query', { box: { min, max }, limit: 20_000 })).vertices
    }),
  )
}
beforeEach(open, 60_000)

const ways: [string, () => Promise<Applied>][] = [
  ['align.datum', () => run('align.datum', { primary: { element: 'Plane 1' }, origin: { point: [3, 4, 5] }, carry: true })],
  ['align.frame', () => run('align.frame', { origin: { point: [12, -7, 5] }, z: { direction: [0.3, -0.2, -1] }, x: { direction: [-0.5, 1, 0.1] }, carry: true })],
  ['align.auto', () => run('align.auto', { carry: true })],
  ['deviation.align onto beside', async () => {
    await run('deviation.open_reference', { bytes: stlBytes(soup(elsewhere)), name: 'as-built.stl', beside: true })
    const at = [scan.parts[0][0], scan.parts[1][900], scan.parts[4][300], scan.parts[6][700]]
    const of = (p: Float32Array, v: number) => Array.from(p.subarray(v * 3, v * 3 + 3))
    return run('deviation.align', { onto: 'beside', mode: 'points', pairs: at.map((v) => ({ scan: of(scan.positions, v), reference: of(elsewhere.positions, v) })), carry: true })
  }],
]

describe('a part on lines read off the scan, carried', () => {
  it.each(ways)('%s: the same lines and the same solids, moved, and all of it back in one step', async (_name, align) => {
    const m = await model()
    const [was, told] = [kept(), { faces: await faces(), volumes: volumes() }]
    const lines = [m.axis, m.pull, m.marked]
    const before = new Map(s().elements.map((e) => [e.id, structuredClone(e)]))
    const rms = async () => (await run<{ rms: number }>('reverse.body.compare')).rms
    const stood = await rms()
    looks = 0
    const move = rigidOf((await align()).applied)
    // More than a nudge, or it proves nothing.
    expect(len(sub(put(move, [0, 0, 0]), [0, 0, 0])) + len(sub(turn(move, [0, 0, 1]), [0, 0, 1])) * 10).toBeGreaterThan(1)
    await session.settled()
    allBuilt()
    expect(session.measuredChanged()).toBe(false)
    volumes().forEach((v, i) => expect(v / told.volumes[i]).toBeCloseTo(1, 5))
    sameMoved(told.faces, await faces(), move)
    expect(await rms()).toBeCloseTo(stood, 3)
    await headless.session.measure.linesSettled()
    expect(looks).toBe(0)
    for (const id of lines) {
      const [a, b] = [before.get(id)!, element(id)]
      const [f, g] = [a.fit as LineFit, b.fit as LineFit]
      expect(off(put(move, f.center), g.center, g.dir)).toBeLessThan(1e-6)
      // The way it points too, not the line alone.
      expect(dot(turn(move, f.dir), g.dir)).toBeCloseTo(1, 9)
      expect(g.length).toBeCloseTo(f.length, 6)
      if (a.source.type !== 'constructed' || b.source.type !== 'constructed') throw new Error('a line made anew')
      expect(b.source.params[0]).toBe(a.source.params[0])
      expect(b.source.params.slice(7)).toEqual(a.source.params.slice(7))
    }
    const c = element(m.cylinder).fit as CylinderFit
    expect(off(c.center, line(m.axis).center, line(m.axis).dir)).toBeLessThan(0.02)

    await run('history.undo')
    expect(s().appliedAlignment).toBeNull()
    expect(kept()).toEqual(was)
    await session.settled()
    await follow()
    allBuilt()
    volumes().forEach((v, i) => expect(v / told.volumes[i]).toBeCloseTo(1, 6))
    sameMoved(told.faces, await faces(), { r: Float64Array.from([1, 0, 0, 0, 1, 0, 0, 0, 1]), t: new Float64Array(3) })
    expect(looks).toBe(0)
  })

  it('a surface fitted anew after it: line and part are what they would have been, moved', async () => {
    const anew = async (m: Awaited<ReturnType<typeof model>>) => {
      const steps = undoLabels().length
      await refit(m.cylinder, 'cylinder', 1)
      for (const [i, id] of m.planes.entries()) await refit(id, 'plane', 5 + i)
      expect(undoLabels()).toHaveLength(steps + 4)
      expect(await follow()).toBe(true)
      expect(await follow()).toBe(false)
      allBuilt()
      return { axis: line(m.axis), pull: line(m.pull), volumes: volumes() }
    }
    // Where the part lies first, for what it comes to; then in another pose.
    const plain = await anew(await model())
    expect(deg(plain.axis.dir, [0, 0, 1])).toBeCloseTo(4, 0)
    expect(deg(plain.pull.dir, [0, 0, 1])).toBeCloseTo(3, 0)
    await open()
    const m = await model()
    const move = rigidOf((await ways[1][1]()).applied)
    await session.settled()
    const carried = await anew(m)
    for (const k of ['axis', 'pull'] as const) {
      expect(dot(turn(move, plain[k].dir), carried[k].dir), k).toBeCloseTo(1, 6)
      expect(deg(turn(move, plain[k].dir), carried[k].dir), k).toBeLessThan(0.01)
    }
    expect(off(put(move, plain.axis.center), carried.axis.center, carried.axis.dir)).toBeLessThan(0.01)
    volumes().forEach((v, i) => expect(v / plain.volumes[i], `body ${i}`).toBeCloseTo(1, 3))
  })

  it('a feature rolled back or suppressed meanwhile is on the line as it is now once it is back, and asks for no build before', async () => {
    const m = await model()
    const { features } = useReverse.getState()
    const [ring, bore, upper] = ['Ring', 'Bore', 'Upper'].map((name) => features.find((f) => f.name === name)!)
    // The whole ring, for its radius to be read off its volume.
    await run('reverse.feature.suppress', { features: [upper.id] })
    await session.settled()
    const first = volumes()
    /** How far the ring's radius is from the way its profile lies off the
     *  axis, mm: a ring of 100 mm², 35 mm out and 5 up along the axis
     *  the part was made with. */
    const offAxis = async (move: Rigid | null) => {
      const middle = move ? put(move, [35, 0, 5]) : ([35, 0, 5] as Vec3)
      const { bodies } = await run<{ bodies: { volume: number }[] }>('reverse.body.describe', { body: useReverse.getState().bodies[0].id, edges: false })
      return Math.abs(bodies[0].volume / (2 * Math.PI * 100) - off(middle, line(m.axis).center, line(m.axis).dir))
    }
    expect(await offAxis(null)).toBeLessThan(0.05)
    const profile = features.find((f) => f.name === 'Profile')!

    // Rolled back to the profile, the part carried, the surface fitted anew.
    await run('reverse.feature.rollback', { after: profile.id })
    await session.settled()
    const move = rigidOf((await ways[1][1]()).applied)
    await session.settled()
    await refit(m.cylinder, 'cylinder', 1)
    expect(deg(line(m.axis).dir, turn(move, [0, 0, 1]))).toBeCloseTo(4, 0)
    expect(await follow()).toBe(false)
    expect(useReverse.getState().bodies).toHaveLength(0)
    await run('reverse.feature.rollback', { to: null })
    await session.settled()
    allBuilt()
    expect(await follow()).toBe(false)
    // About the other post now, 25 mm off the profile's middle.
    expect(volumes()[0] / first[0]).toBeCloseTo(25.3 / 35, 1)

    // Suppressed, the surface put back where it was.
    await run('reverse.feature.suppress', { features: [ring.id, bore.id] })
    await session.settled()
    await refit(m.cylinder, 'cylinder', 0)
    await follow()
    expect(await follow()).toBe(false)
    await run('reverse.feature.suppress', { features: [ring.id, bore.id], on: false })
    await session.settled()
    allBuilt()
    expect(await follow()).toBe(false)
    expect(await offAxis(move)).toBeLessThan(0.05)
    volumes().forEach((v, i) => expect(v / first[i], `body ${i}`).toBeCloseTo(1, 3))
  })
})
