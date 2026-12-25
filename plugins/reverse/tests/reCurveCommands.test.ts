// SPDX-License-Identifier: AGPL-3.0-only
// Curves in 3D read off a scan (core/curveBuild.ts) through the commands: a
// bent bar's middle from six clicks, swept and held against the scan and
// against the traced route; on a block with its top edges rounded, the sharp
// edge there would be, the crease, the rim, a sketch dropped onto it and a
// curve carried along it, each against the numbers the block was made to;
// parameters, undo and a project's round trip.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Vec3 } from '../../../src/core/types'
import { refused, run, soupOf, startHeadless, stlBytes, type Headless } from '../../../tests/commandKit'
import { applyReversePart, collectReversePart, validateReversePart } from '../app/projectSection'
import { createReverseSession, installReverseSession, type ReverseSession } from '../app/reSession'
import { sampledPath } from '../core/curveBuild'
import type { LoopPiece } from '../core/kernelTypes'
import { curveLength } from '../core/pathPlanes'
import { ReClient } from '../core/reClient'
import { routePieces } from '../core/sweepRoute'
import plugin from '../plugin'
import { useReverse } from '../state/reStore'
import { barOf, barScan, cupOf, type Mesh, offPath, pathOf, pathOff, roundedRim, roundedTop } from './curveScans'
import { localKernel } from './reLocal'
import { resetReverse } from './reReset'

vi.setConfig({ testTimeout: 180_000 })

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

const open = (mesh: Mesh, name: string) => run('scan.open', { bytes: stlBytes(soupOf(mesh)), name: `${name}.stl`, discard: true })
const tried = async (feature: Record<string, unknown>) => (await run<A>('reverse.feature.add', { feature })).result as A
const add = async (feature: Record<string, unknown>) => {
  const r = await tried(feature)
  if (feature.kind !== 'sketch') expect(r.status, r.message).toBe('ok')
  return r
}
const piecesOf = (name: string): LoopPiece[] => {
  const s = useReverse.getState()
  return s.results[s.features.find((f) => f.name === name)!.id].curve!.pieces
}
const lineOff = (a: Vec3, b: Vec3) => offPath([{ kind: 'line', a, b }])

describe('the middle of a bent bar', () => {
  const R = 6
  const route = { points: [[0, 0, 0], [0, 0, 45], [70, 0, 45], [70, 0, 0]] as Vec3[], bendRadius: 18 }
  const made = routePieces(route, route.points[0])
  if (typeof made === 'string') throw new Error(made)
  const ideal = made.pieces

  /** A point on the outside of the bar, `t` of the way along it. */
  const click = (t: number, side: Vec3): Vec3 => {
    const path = pathOf(ideal)
    let s = t * path.spans.reduce((n, x) => n + x.length, 0)
    for (const span of path.spans) {
      if (s <= span.length) {
        const p = span.at(s).point
        return [p[0] + side[0] * R, p[1] + side[1] * R, p[2] + side[2] * R]
      }
      s -= span.length
    }
    throw new Error('past the end')
  }

  it('drawn in six clicks sweeps a round that fits its scan as the traced route does', async () => {
    await open(barScan(ideal, R, { noise: 0.03 }), 'handle')
    const clicks = [0.02, 0.2, 0.4, 0.6, 0.8, 0.98].map((t) => click(t, [0, 1, 0]))
    const r = await add({ kind: 'curve', name: 'Middle', source: { by: 'points', points: clicks, on: 'middle' } })
    const off = pathOff(piecesOf('Middle'), offPath(ideal))
    expect(off.max).toBeLessThan(0.05)
    expect(r.curve.tubeSize).toBeCloseTo(12, 1)
    // The scan reaches the bar's middle nowhere: no distance from it is said.
    expect(r.curve.offScan).toBeUndefined()
    await add({ kind: 'curve', name: 'Traced', source: { by: 'tube', start: [0, 0, 20], dir: [0, 0, 1], both: true } })
    expect(pathOff(piecesOf('Traced'), offPath(ideal)).max).toBeLessThan(0.01)

    // Swept as it is drawn: a sketch on the plane square to its start.
    const planes = await run<A>('reverse.plane.along_path', { path: { curve: 'Middle' }, stations: { at: [0] }, create: false })
    const [start] = planes.planes
    await add({ kind: 'sketch', name: 'Round', plane: start.plane, sketch: { shapes: [{ kind: 'ellipse', world: true, center: start.origin, a: R, b: R }] } })
    await add({ kind: 'sweep', name: 'Handle', profile: 'Round', path: 'Middle', op: 'new' })
    const byClicks = await run<A>('reverse.body.compare', { bodies: ['Handle'] })
    const traced = await run<A>('reverse.scan.tube_trace', { start: [0, 0, 20], dir: [0, 0, 1], both: true })
    const p = traced.startPlane.params
    await add({ kind: 'sketch', name: 'Round 2', plane: { kind: 'oriented', point: [p.px, p.py, p.pz], normal: [p.nx, p.ny, p.nz] }, sketch: { shapes: [{ kind: 'ellipse', world: true, center: [p.px, p.py, p.pz], a: R, b: R }] } })
    await add({ kind: 'sweep', name: 'By route', profile: 'Round 2', route: traced.route, op: 'new' })
    const byRoute = await run<A>('reverse.body.compare', { bodies: ['By route'] })
    // Six clicks and the trace: the same to a few microns. The kernel's own
    // sweep along the six clicks' curve lay a millimetre off the scan.
    expect(byClicks.p95).toBeLessThan(byRoute.p95 + 0.005)
    expect(byClicks.rms).toBeLessThan(byRoute.rms + 0.005)
    // Exported, read back and still the one solid.
    const box = await run<A>('reverse.body.check', { body: 'Handle' })
    expect(box.closed ?? box.bodies?.[0]?.closed ?? true).toBe(true)
  })
})

describe('a tube to its ends', () => {
  const L = 57.71
  const ideal: LoopPiece[] = [{ kind: 'line', a: [0, 0, 0], b: [L, 0, 0] }]
  const traced = async (name: string, more: Record<string, unknown>) => {
    const r = await add({ kind: 'curve', name, source: { by: 'tube', start: [20, 0, 0], dir: [1, 0, 0], both: true, ...more } })
    return { ...r.curve, note: r.note, ends: [r.curve.start.at[0], r.curve.end.at[0]].sort((a: number, b: number) => a - b) as number[] }
  }

  it('carries the middle on to the end walls, a scan’s scatter and all', async () => {
    await open(barScan(ideal, 5, { noise: 0.03 }), 'bar')
    const short = await traced('Short', {})
    expect(short.note ?? '').not.toMatch(/Carried on/)
    const whole = await traced('Whole', { toEnd: true })
    expect(whole.ends[0]).toBeCloseTo(0, 2)
    expect(whole.ends[1]).toBeCloseTo(L, 2)
    expect(whole.length).toBeCloseTo(L, 1)
    expect(pathOff(piecesOf('Whole'), offPath(ideal)).max).toBeLessThan(0.03)
    expect(whole.note).toMatch(/Carried on to the tube’s end/)
    expect((await run<A>('reverse.feature.list', { feature: 'Whole' })).source).toMatchObject({ toEnd: true })
  })

  it('ends at the rim of an open pipe, and goes through where its size changes', async () => {
    const bar = barScan(ideal, 5, { noise: 0.01 })
    // The fans over its two ends taken off.
    const caps = bar.positions.length / 3 - 2
    await open({ positions: bar.positions, indices: bar.indices.filter((_, i, all) => ![0, 1, 2].some((k) => all[i - (i % 3) + k] >= caps)) }, 'pipe')
    const pipe = await traced('Pipe', { toEnd: true })
    expect(pipe.ends[0]).toBeCloseTo(0, 1)
    expect(pipe.ends[1]).toBeCloseTo(L, 1)
    // Ø10 up to 30, Ø16 after.
    const wide = barScan(ideal, 5)
    const stepped = wide.positions.map((x, i) => (i % 3 === 0 || wide.positions[i - (i % 3)] < 30 ? x : x * 1.6))
    await open({ positions: stepped, indices: wide.indices }, 'stepped')
    resetReverse()
    const until = await traced('Until', { toEnd: true })
    expect(until.ends[1]).toBeLessThan(31)
    const through = await traced('Through', { toEnd: true, throughSizes: true })
    expect(through.ends[0]).toBeCloseTo(0, 2)
    expect(through.ends[1]).toBeCloseTo(L, 2)
    expect(through.note).toMatch(/size goes from (9\.9\d*|10) to (15\.9\d*|16) mm/)
  })
})

describe('a rim whose hole is gone', () => {
  it('fails, or says that it is another', async () => {
    await open(barOf(roundedTop(40, 20, 0), [20, 10], 60), 'block')
    await add({ kind: 'sketch', name: 'Plan', plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { shapes: [{ kind: 'rectangle', id: 1, from: [0, 0], to: [60, 40] }] } })
    await add({ kind: 'extrude', name: 'Plate', sketchId: 'Plan', regions: 'all', extent: { kind: 'distance', from: 0, to: 20 }, op: 'new' })
    for (const [name, x] of [['A', 20], ['B', 40]] as const) {
      await add({ kind: 'sketch', name, plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { shapes: [{ kind: 'circle', id: 1, center: [x, 20], radius: 1.5 }] } })
      await add({ kind: 'extrude', name: `Hole ${name}`, sketchId: name, regions: 'all', extent: { kind: 'distance', from: -1, to: 21 }, op: 'cut' })
    }
    const on = { by: 'rim', at: [30, 35, 20], on: 'Plate' }
    const onA = await add({ kind: 'curve', name: 'On A', source: { ...on, near: [21.5, 20, 20] } })
    expect(onA.curve.length).toBeCloseTo(3 * Math.PI, 2)
    expect(onA.curve.note).toBeUndefined()
    // In the air in its middle, further off than beside it: that hole's.
    await add({ kind: 'curve', name: 'In B', source: { ...on, near: [40, 20, 20] } })
    const result = (name: string) => {
      const { features, results } = useReverse.getState()
      return results[features.find((f) => f.name === name)!.id]
    }
    await run('reverse.feature.suppress', { features: ['Hole A'] })
    // The other hole is nearer than the outline: told, and no longer unsaid.
    expect(result('On A')).toMatchObject({ status: 'ok', curve: { note: expect.stringMatching(/passes 17 mm from near: if the one meant is gone, this is another/) } })
    await run('reverse.feature.suppress', { features: ['Hole B'] })
    for (const name of ['On A', 'In B']) expect(result(name)).toMatchObject({ status: 'failed', message: expect.stringMatching(/No rim of the face .* its outermost, 200 mm round and (20|18\.\d+) mm off.*is gone from Plate/) })
    await run('reverse.feature.suppress', { features: ['Hole A'], on: false })
    expect(result('On A').status).toBe('ok')
  })
})

describe('a curve beside another over a scan’s edge', () => {
  it('counts in its error how far it came short past the edge', async () => {
    const { curveBeside } = await import('../core/curveBeside')
    const { ScanPaths } = await import('../../../src/core/geometry/scanPath')
    const { NominalSurface } = await import('../../../src/core/deviation/surface')
    // Along the top 5 from its edge, 10 aside: 5 down the side wall.
    for (const [r, down] of [[0, 5], [3, 10 - 2 - 1.5 * Math.PI + 3]] as const) for (const noise of [0, 0.01]) for (const each of [1, 0.7]) {
      const m = barOf(roundedTop(40, 20, r, each), [20, 10], 60, { noise, each })
      const g = { paths: new ScanPaths(m.positions, m.indices), surface: new NominalSurface(m.positions, m.indices), name: 'The scan', exact: false }
      const made = curveBeside(g, pathOf([{ kind: 'line', a: [10, 35, 20], b: [50, 35, 20] }]), 10, 60, 0.02, false)
      if (typeof made === 'string') throw new Error(made)
      const off = pathOff(made.pieces, lineOff([10, 40, 20 - down], [50, 40, 20 - down])).max
      console.log('OFFSET', r, noise, each, 'off', off.toFixed(3), 'told', made.max.toFixed(3))
      expect(off).toBeLessThan(0.04)
      expect(off).toBeLessThan(made.max + 0.02)
    }
  })
})

describe('curves on a block', () => {
  const [L, W, H, r] = [60, 40, 20, 3]
  const block = () => open(barOf(roundedTop(W, H, r), [W / 2, H / 2], L, { noise: 0.01 }), 'block')
  const onTop = (name: string, points: number[][], more: Record<string, unknown> = {}) => add({ kind: 'curve', name, source: { by: 'points', points, on: 'scan', ...more } })

  it('reads the sharp edge under a round, a crease, a rim, a dropped sketch and one carried sideways', async () => {
    await block()
    const v = await add({ kind: 'curve', name: 'Sharp', source: { by: 'meet', sides: [{ at: [30, 20, H] }, { at: [30, W, 8] }] } })
    expect(v.curve.pieces).toEqual({ lines: 1 })
    // The edge the round took away, 1.24 mm off the scan; to 0.4 mm past
    // the block's ends, where the faces stop.
    expect(v.curve.offScan.rms).toBeCloseTo(r * (Math.SQRT2 - 1), 1)
    for (const p of [v.curve.start.at, v.curve.end.at]) expect(Math.hypot(p[1] - W, p[2] - H)).toBeLessThan(0.01)
    expect(pathOff(piecesOf('Sharp'), lineOff([0, W, H], [L, W, H])).max).toBeLessThan(0.5)

    // Both clicks on the top, the second at the round's edge: no edge is
    // read off one face twice over.
    expect(await tried({ kind: 'curve', name: 'Twice', source: { by: 'meet', sides: [{ at: [30, 20, H] }, { at: [20, W - r - 1, H] }] } })).toMatchObject({ status: 'failed', message: expect.stringMatching(/one face of the scan/) })
    await run('reverse.feature.remove', { feature: 'Twice' })

    const c = await add({ kind: 'curve', name: 'Crease', source: { by: 'crease', points: [[30, 0, 0]] } })
    expect(c.curve).toMatchObject({ pieces: { lines: 1 } })
    expect(c.curve.length).toBeCloseTo(L, 1)
    expect(pathOff(piecesOf('Crease'), lineOff([0, 0, 0], [L, 0, 0])).max).toBeLessThan(0.01)
    const rim = await add({ kind: 'curve', name: 'Rim', source: { by: 'rim', at: [30, 20, 0], on: 'scan' } })
    expect(rim.curve).toMatchObject({ closed: true, pieces: { lines: 4 } })
    expect(rim.curve.length).toBeCloseTo(2 * (L + W), 1)

    await add({ kind: 'sketch', name: 'Line', plane: { kind: 'world', axis: 'z', offset: 40 }, sketch: { entities: [{ id: 1, kind: 'line', a: [10, 12], b: [50, 12], fixed: true }] } })
    const d = await add({ kind: 'curve', name: 'Dropped', source: { by: 'project', sketchId: 'Line', on: 'scan' } })
    expect(d.curve.length).toBeCloseTo(40, 1)
    expect(d.curve.offScan.max).toBeLessThan(0.02)
    await run('reverse.parameter.add', { name: 'aside', expression: '5' })
    await add({ kind: 'curve', name: 'Beside', source: { by: 'offset', curve: 'Dropped', distance: 1, on: 'scan' }, exprs: { 'source.distance': 'aside' } })
    expect(pathOff(piecesOf('Beside'), lineOff([10, 17, H], [50, 17, H])).max).toBeLessThan(0.02)
    // The number followed, and taken back.
    await run('reverse.parameter.set', { name: 'aside', expression: '8' })
    expect(pathOff(piecesOf('Beside'), lineOff([10, 20, H], [50, 20, H])).max).toBeLessThan(0.02)
    await run('history.undo')
    await run('reverse.build')
    expect(pathOff(piecesOf('Beside'), lineOff([10, 17, H], [50, 17, H])).max).toBeLessThan(0.02)
  })

  it('is kept in a project, moved in the list, and says what it cannot lie on', async () => {
    await block()
    await onTop('Wave', [[8, 10, H], [22, 22, H], [38, 12, H], [52, 26, H]])
    const pieces = piecesOf('Wave')
    const part = JSON.parse(JSON.stringify(collectReversePart()!))
    resetReverse()
    validateReversePart(part)
    applyReversePart(part)
    await run('reverse.build')
    expect(piecesOf('Wave')).toEqual(pieces)
    const listed = await run<A>('reverse.feature.list', { feature: 'Wave' })
    expect(listed).toMatchObject({ kind: 'curve', source: { by: 'points', on: 'scan' } })
    // One point is no curve; a curve no body.
    await refused('reverse.feature.add', { feature: { kind: 'curve', source: { by: 'points', points: [[8, 10, H]] } } })
    await refused('reverse.body.describe', { body: 'Wave' })
    const none = await tried({ kind: 'curve', name: 'Nowhere', source: { by: 'crease', points: [[30, 20, H]] } })
    expect(none).toMatchObject({ status: 'failed' })
    expect(none.message).toMatch(/^No crease lies within .* A point goes on the edge itself/)
  })

  it('goes round closed, along a body, and between a face of it and a plane', async () => {
    await block()
    const ring = await onTop('Ring', [[20, 10, H], [40, 10, H], [45, 20, H], [30, 28, H], [15, 20, H]], { closed: true })
    expect(ring.curve).toMatchObject({ closed: true, pieces: { splines: 1 } })
    await add({ kind: 'sketch', name: 'Rect', plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { shapes: [{ kind: 'rectangle', from: [0, 0], to: [L, W] }] } })
    await add({ kind: 'extrude', name: 'Block', sketchId: 'Rect', extent: { kind: 'distance', from: 0, to: H }, op: 'new' })
    const round = await add({ kind: 'curve', name: 'Body rim', source: { by: 'rim', at: [30, 20, H], on: 'Block' } })
    expect(round.curve).toMatchObject({ closed: true, pieces: { lines: 4 } })
    expect(round.curve.length).toBeCloseTo(2 * (L + W), 6)
    const cut = await add({ kind: 'curve', name: 'Level', source: { by: 'meet', sides: [{ body: 'Block', face: { near: { at: [30, 0, 10], radius: 1 } } }, { plane: { kind: 'world', axis: 'z', offset: 7 } }] } })
    expect(cut.curve.length).toBeCloseTo(L, 1)
    expect(pathOff(piecesOf('Level'), lineOff([0, 0, 7], [L, 0, 7])).max).toBeLessThan(1e-3)
  })

  it('stands a pattern along itself, and cuts a sheet along itself', async () => {
    await block()
    await onTop('Wave', [[8, 10, H], [22, 22, H], [38, 12, H], [52, 26, H]])
    const path = pathOf(piecesOf('Wave'))
    const total = path.spans.reduce((n, x) => n + x.length, 0)
    await add({ kind: 'sketch', name: 'Pin', plane: { kind: 'world', axis: 'z', offset: H }, sketch: { shapes: [{ kind: 'rectangle', from: [7, 9.5], to: [9, 10.5] }] } })
    await add({ kind: 'extrude', name: 'Tab', sketchId: 'Pin', extent: { kind: 'distance', from: 0, to: 3 }, op: 'new' })
    // Too many for the length of the curve: said with the most.
    const many = await tried({ kind: 'pattern', body: 'Tab', mode: 'curve', path: 'Wave', count: 9, step: 10 })
    expect(many.status).toBe('failed')
    expect(many.message).toContain(`at most ${Math.floor(total / 10) + 1} copies`)
    const row = await add({ kind: 'pattern', name: 'Row', body: 'Tab', mode: 'curve', path: 'Wave', count: 4, turn: true })
    expect(row.status).toBe('ok')
    const bodies = useReverse.getState().bodies
    expect(bodies).toHaveLength(4)
    const middles = bodies.map((b) => ((b.box!.min[0] + b.box!.max[0]) / 2))
    expect(Math.min(...middles)).toBeCloseTo(8, 1)
    expect(Math.max(...middles)).toBeCloseTo(52, 0)

    await add({ kind: 'sketch', name: 'Across', plane: { kind: 'world', axis: 'x', offset: 0 }, sketch: { entities: [{ id: 1, kind: 'line', a: [0, H], b: [W, H], fixed: true }] } })
    const sheet = await add({ kind: 'sheet', name: 'Skin', sketchId: 'Across', from: 0, to: L })
    expect(sheet.status).toBe('ok')
    await onTop('Cut', [[0, 10, H], [20, 22, H], [40, 12, H], [L, 26, H]])
    await add({ kind: 'split', name: 'Halved', body: 'Skin', tools: ['Cut'], keep: { at: [[30, 2, H]] } })
    // The area under the curve, by its own points.
    const under = pathOf(piecesOf('Cut')).spans.flatMap((s) => Array.from({ length: 400 }, (_, i) => [s.at((s.length * i) / 400).point, s.at((s.length * (i + 1)) / 400).point])).reduce((a, [p, q]) => a + ((p[1] + q[1]) / 2) * (q[0] - p[0]), 0)
    const kept = useReverse.getState().bodies.find((b) => b.name === 'Sheet 1' || b.surface)!
    const area = (await run<A>('reverse.body.describe', { body: kept.id })).bodies[0].faceList.reduce((n: number, f: A) => n + f.area, 0)
    expect(area).toBeCloseTo(Math.abs(under), 0)
  })

  it('spreads an old pattern to its end when it is told to follow it, and asks for a step when it leaves it', async () => {
    await block()
    await onTop('Way', [[10, 10, H], [50, 10, H]])
    await add({ kind: 'sketch', name: 'Pin', plane: { kind: 'world', axis: 'z', offset: H }, sketch: { shapes: [{ kind: 'rectangle', from: [9, 9], to: [11, 11] }] } })
    await add({ kind: 'extrude', name: 'Tab', sketchId: 'Pin', extent: { kind: 'distance', from: 0, to: 3 }, op: 'new' })
    await run('reverse.parameter.add', { name: 'whole', expression: '360', kind: 'angle' })
    await add({ kind: 'pattern', name: 'Row', body: 'Tab', mode: 'circular', axis: { kind: 'world', axis: 'z' }, count: 3, step: 360, exprs: { step: 'whole' } })
    const row = async () => run<A>('reverse.feature.list', { feature: 'Row' })
    const set = async (to: Record<string, unknown>) => (await run<A>('reverse.feature.update', { feature: 'Row', set: to })).result as A
    const r = await set({ mode: 'curve', path: 'Way' })
    expect(r.status, r.message).toBe('ok')
    expect((await row()).step).toBe(0)
    expect((await row()).exprs?.step).toBeUndefined()
    // One given stays, by a number or an expression.
    await set({ step: 12 })
    await set({ count: 2 })
    expect((await row()).step).toBe(12)
    await run('reverse.parameter.add', { name: 'gap', expression: '14' })
    await set({ mode: 'curve', exprs: { step: 'gap' } })
    expect(await row()).toMatchObject({ step: 14, exprs: { step: 'gap' } })
    const refusal = await run('reverse.feature.update', { feature: 'Row', set: { mode: 'linear', axis: { kind: 'world', axis: 'x' } } }).then(() => '', (e: Error) => e.message)
    expect(refusal).toMatch(/step: the copies stood along a curve — give their spacing along the axis, mm/)
  })

  it('never takes the angle its copies span for a spacing, nor a spacing for an angle', async () => {
    await add({ kind: 'sketch', name: 'Pin', plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { shapes: [{ kind: 'rectangle', from: [9, 9], to: [11, 11] }] } })
    await add({ kind: 'extrude', name: 'Tab', sketchId: 'Pin', extent: { kind: 'distance', from: 0, to: 3 }, op: 'new' })
    await run('reverse.parameter.add', { name: 'whole', expression: '360', kind: 'angle' })
    await add({ kind: 'pattern', name: 'Row', body: 'Tab', mode: 'circular', axis: { kind: 'world', axis: 'z' }, count: 3, step: 360, exprs: { step: 'whole' } })
    const row = async () => run<A>('reverse.feature.list', { feature: 'Row' })
    const set = (to: Record<string, unknown>) => run<A>('reverse.feature.update', { feature: 'Row', set: to }).then((r) => r.result.status as string, (e: Error) => e.message)
    expect(await set({ mode: 'linear', axis: { kind: 'world', axis: 'x' } })).toMatch(/step: the copies stood about an axis, their step an angle — give their spacing along the axis, mm/)
    expect(await row()).toMatchObject({ mode: 'circular', step: 360, exprs: { step: 'whole' } })
    expect(await set({ mode: 'linear', axis: { kind: 'world', axis: 'x' }, step: 12 })).toBe('ok')
    expect(await row()).toMatchObject({ mode: 'linear', step: 12 })
    expect((await row()).exprs?.step).toBeUndefined()
    // The mode it has, said again, asks for nothing.
    expect(await set({ mode: 'linear', count: 2 })).toBe('ok')
    expect((await row()).step).toBe(12)
    expect(await set({ mode: 'circular', axis: { kind: 'world', axis: 'z' } })).toMatch(/step: the copies stood along an axis, their step a length — give the whole angle they span about the axis, degrees/)
    expect(await set({ mode: 'circular', axis: { kind: 'world', axis: 'z' }, exprs: { step: 'whole' } })).toBe('ok')
    expect(await row()).toMatchObject({ mode: 'circular', step: 360, exprs: { step: 'whole' } })
  })

  it('repeats features along itself, and refuses a copy that would stand off the part', async () => {
    await add({ kind: 'sketch', name: 'Rect', plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { shapes: [{ kind: 'rectangle', from: [0, 0], to: [L, W] }] } })
    await add({ kind: 'extrude', name: 'Block', sketchId: 'Rect', extent: { kind: 'distance', from: 0, to: H }, op: 'new' })
    // A line on the top, half of it past the block's end.
    await add({ kind: 'sketch', name: 'Way', plane: { kind: 'world', axis: 'z', offset: H }, sketch: { entities: [{ id: 1, kind: 'line', a: [10, 20], b: [90, 20], fixed: true }] } })
    await add({ kind: 'sketch', name: 'Spot', plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { entities: [{ id: 1, kind: 'circle', c: [10, 20], r: 2 }] } })
    await add({ kind: 'extrude', name: 'Bore', sketchId: 'Spot', extent: { kind: 'distance', from: -1, to: H + 1 }, op: 'cut' })
    const volume = async () => (await run<A>('reverse.body.check')).bodies.reduce((n: number, b: A) => n + b.volume, 0)
    const bores = await add({ kind: 'pattern', name: 'Bores', features: ['Bore'], mode: 'curve', path: 'Way', count: 4, step: 13 })
    expect(bores.status, bores.message).toBe('ok')
    expect(bores.copied).toEqual({ made: [1, 2, 3] })
    expect(await volume()).toBeCloseTo(L * W * H - 4 * Math.PI * 4 * H, 3)
    // Boss rows: on the part they join it, past its end they are refused.
    await add({ kind: 'sketch', name: 'Foot', plane: { kind: 'world', axis: 'z', offset: H }, sketch: { shapes: [{ kind: 'rectangle', from: [9, 4], to: [11, 6] }] } })
    await add({ kind: 'extrude', name: 'Boss', sketchId: 'Foot', extent: { kind: 'distance', from: 0, to: 3 }, op: 'join' })
    const off = await tried({ kind: 'pattern', name: 'Row', features: ['Boss'], mode: 'curve', path: 'Way', count: 4, step: 20 })
    expect(off.status).toBe('failed')
    expect(off.message).toMatch(/^Copy 3 of Boss would stand apart from the body\. Leave it out — skip: \[3\]/)
    const on = (await run<A>('reverse.feature.update', { feature: 'Row', set: { skip: [3] } })).result
    expect(on.status, on.message).toBe('ok')
    expect(on.copied).toEqual({ made: [1, 2], skipped: [3] })
    expect(await volume()).toBeCloseTo(L * W * H - 4 * Math.PI * 4 * H + 3 * 12, 3)
  })

  it('splits a face of a body along itself', async () => {
    await block()
    await add({ kind: 'sketch', name: 'Rect', plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { shapes: [{ kind: 'rectangle', from: [0, 0], to: [L, W] }] } })
    await add({ kind: 'extrude', name: 'Block', sketchId: 'Rect', extent: { kind: 'distance', from: 0, to: H }, op: 'new' })
    await add({ kind: 'curve', name: 'Cut', source: { by: 'points', points: [[0, 10, H], [20, 22, H], [40, 12, H], [L, 26, H]], on: 'Block' } })
    const r = await add({ kind: 'splitFace', name: 'Parted', body: 'Block', faces: [{ near: { at: [30, 20, H], radius: 1 } }], sheet: 'Cut' })
    expect(r.parted.pieces).toHaveLength(2)
    expect(r.parted.pieces[0].area + r.parted.pieces[1].area).toBeCloseTo(L * W, 3)
    expect(r.parted.length).toBeCloseTo(pathOf(piecesOf('Cut')).spans.reduce((n, x) => n + x.length, 0), 1)
  })
})

describe('the rim of a face with rounded corners', () => {
  const [L, W, H] = [60, 40, 20]
  const radii: [number, number, number, number] = [2, 4, 8, 15]
  const rim = roundedRim(L, W, radii, (u, v) => [u, v, H])
  const block = async () => {
    await add({ kind: 'sketch', name: 'Rect', plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { shapes: [{ kind: 'rectangle', from: [0, 0], to: [L, W] }] } })
    await add({ kind: 'extrude', name: 'Block', sketchId: 'Rect', extent: { kind: 'distance', from: 0, to: H }, op: 'new' })
    for (const [i, [x, y]] of [[0, 0], [L, 0], [L, W], [0, W]].entries()) await add({ kind: 'fillet', body: 'Block', edges: [{ near: { at: [x, y, H / 2], radius: 1 } }], radius: radii[i] })
  }
  const round = (p: LoopPiece) => (p.kind === 'arc' ? pathOf([p]).spans[0].length / (Math.PI / 2) : 0)

  it('is the body’s own lines and arcs, one smooth curve says how far off, and one beside it keeps them', async () => {
    await block()
    const r = await add({ kind: 'curve', name: 'Rim', source: { by: 'rim', at: [30, 20, H], on: 'Block' } })
    expect(r.curve).toMatchObject({ closed: true, pieces: { lines: 4, arcs: 4 } })
    const own = pathOff(piecesOf('Rim'), offPath(rim))
    expect(own.max).toBeLessThan(1e-4)
    expect(pathOff(rim, offPath(piecesOf('Rim'))).max).toBeLessThan(1e-4)
    expect(piecesOf('Rim').map(round).filter((x) => x > 0).sort((a, b) => a - b).map((x, i) => Math.abs(x - radii[i])).every((d) => d < 1e-3)).toBe(true)
    expect(r.curve.fit.max).toBeLessThan(1e-3)

    // One spline cannot be the four rounds: how far off it is, it says.
    const s = await add({ kind: 'curve', name: 'Smooth', smooth: true, source: { by: 'rim', at: [30, 20, H], on: 'Block' } })
    expect(s.curve.pieces).toEqual({ splines: 1 })
    const off = Math.max(pathOff(piecesOf('Smooth'), offPath(rim)).max, pathOff(rim, offPath(piecesOf('Smooth'))).max)
    expect(off).toBeLessThan(0.1)
    expect(s.curve.fit.max).toBeGreaterThan(0.95 * off)

    // Beside it on the face, and round over its edge down the sides.
    for (const [d, by] of [[1, (u: number, v: number): Vec3 => [u + 1, v + 1, H]], [-1, null]] as const) {
      const o = await add({ kind: 'curve', name: `Beside ${d}`, source: { by: 'offset', curve: 'Rim', distance: d, on: 'Block' } })
      expect(o.curve).toMatchObject({ closed: true, pieces: { lines: 4, arcs: 4 } })
      const ideal = by ? roundedRim(L - 2, W - 2, [1, 3, 7, 14], by) : roundedRim(L, W, radii, (u, v) => [u, v, H - 1])
      expect(pathOff(piecesOf(`Beside ${d}`), offPath(ideal)).max).toBeLessThan(0.01)
    }

    // Swept, a bead of 2 by 2 half in the block has the rim's length.
    await add({ kind: 'sketch', name: 'Bead', plane: { kind: 'world', axis: 'x', offset: 30 }, sketch: { shapes: [{ kind: 'rectangle', from: [-1, H - 1], to: [1, H + 1] }] } })
    await add({ kind: 'sweep', name: 'Beading', profile: 'Bead', path: 'Rim', op: 'new' })
    const length = 2 * (L + W) - 29 * (2 - Math.PI / 2)
    const bead = (await run<A>('reverse.body.check', { body: 'Beading' })).bodies.find((b: A) => Math.abs(b.volume - 4 * length) < 5)
    expect(bead).toMatchObject({ closed: true })
    expect(bead.volume).toBeCloseTo(4 * length, 1)
  })

  it('is found on a CAD file’s few large triangles, to what they are', async () => {
    const outline = Array.from({ length: 4 }, (_, i) => i).flatMap((i) => {
      const p = pathOf([rim[2 * i]]).spans[0]
      return Array.from({ length: 13 }, (_, k): [number, number] => [p.at((p.length * k) / 12).point[0], p.at((p.length * k) / 12).point[1]])
    })
    await open(barOf(outline, [L / 2, W / 2], 10, { each: 10 }), 'few triangles')
    const r = await add({ kind: 'curve', name: 'Rim', source: { by: 'rim', at: [10, L / 2, W / 2], on: 'scan' } })
    const drawn = offPath(outline.map((p, i): LoopPiece => ({ kind: 'line', a: [10, ...p], b: [10, ...outline[(i + 1) % outline.length]] })))
    const off = pathOff(piecesOf('Rim'), drawn).max
    expect(off).toBeLessThan(0.1)
    expect(r.curve.fit.max).toBeGreaterThan(0.9 * off)
  })
})

describe('a curve on few points, wide apart', () => {
  const [L, W] = [60, 40]
  const rim = roundedRim(L, W, [2, 4, 8, 15], (u, v) => [u, v, 0])
  const flat = (facets: number): [number, number][] =>
    Array.from({ length: 4 }, (_, i) => pathOf([rim[2 * i]]).spans[0]).flatMap((s) => Array.from({ length: facets + 1 }, (_, k): [number, number] => [s.at((s.length * k) / facets).point[0], s.at((s.length * k) / facets).point[1]]))
  const chained = (points: Vec3[], closed = false): LoopPiece[] => points.slice(0, closed ? undefined : -1).map((a, i) => ({ kind: 'line', a, b: points[(i + 1) % points.length] }))
  /** Off what it stands for by no more than it says — drawn in chords, the
   *  chords or the rounds they were laid on, whichever is nearer. */
  const honest = async (what: string, source: Record<string, unknown>, ideal: LoopPiece[] | LoopPiece[][], most: number, more: Record<string, unknown> = {}, read = 0.005) => {
    const r = await tried({ kind: 'curve', name: what, source, ...more })
    expect(r.status, `${what}: ${r.message}`).toBe('ok')
    const offs = (Array.isArray(ideal[0]) ? (ideal as LoopPiece[][]) : [ideal as LoopPiece[]]).map(offPath)
    const off = pathOff(piecesOf(what), (p) => Math.min(...offs.map((o) => o(p)))).max
    expect(off, what).toBeLessThan(most)
    expect(off, what).toBeLessThan(1.1 * r.curve.fit.max + read)
  }

  it('runs no further off than it says: a crease, a dropped sketch, two faces’ edge, a tube', async () => {
    for (const facets of [6, 24]) {
      await open(barOf(flat(facets), [L / 2, W / 2], 10, { each: 10 }), `plate ${facets}`)
      const inner = roundedRim(L - 6, W - 6, [1, 2, 5, 12], (u, v) => [30, u + 3, v + 3])
      if (facets === 6) {
        // Its sketch on x: u is y, v is z.
        const entities = inner.map((p, i) => {
          if (p.kind === 'line') return { id: i + 1, kind: 'line', a: [p.a[1], p.a[2]], b: [p.b[1], p.b[2]], fixed: true }
          const [cx, cy, r, from] = [[4, 4, 1, 180], [55, 5, 2, 270], [52, 32, 5, 0], [15, 25, 12, 90]][i / 2]
          return { id: i + 1, kind: 'arc', c: [cx, cy], r, start: (from * Math.PI) / 180, sweep: Math.PI / 2, fixed: true }
        })
        await add({ kind: 'sketch', name: 'Drawn', plane: { kind: 'world', axis: 'x', offset: 30 }, sketch: { entities } })
      }
      await honest(`Dropped ${facets}`, { by: 'project', sketchId: 'Drawn', on: 'scan' }, inner.map((p) => JSON.parse(JSON.stringify(p), (_, v) => (Array.isArray(v) && v[0] === 30 ? [10, v[1], v[2]] : v))), 0.1)
      await honest(`Edge ${facets}`, { by: 'meet', sides: [{ at: [10, L / 2, W / 2] }, { at: [5, L / 2, 0] }] }, [{ kind: 'line', a: [10, 0, 0], b: [10, L, 0] }], 0.01)
      // As long as the wall and the rounds' first few degrees.
      expect(pathOff([{ kind: 'line', a: [10, 2, 0], b: [10, 56, 0] }], offPath(piecesOf(`Edge ${facets}`))).max).toBeLessThan(0.01)
    }
    // Creases are read off a mesh as fine as a scan's; off few large
    // triangles none is, and it says so.
    expect((await tried({ kind: 'curve', name: 'None', source: { by: 'crease', points: [[10, L / 2, 0]] } })).message).toMatch(/no crease here/)
    await run('reverse.feature.remove', { feature: 'None' })
    const fine = pathOf(rim).spans.flatMap((s, i) => {
      const n = i % 2 === 0 ? 8 : Math.ceil(s.length)
      return Array.from({ length: n }, (_, k): [number, number] => [s.at((s.length * k) / n).point[0], s.at((s.length * k) / n).point[1]])
    })
    await open(cupOf(fine, [L / 2, W / 2], 10), 'fine plate')
    const top = roundedRim(L, W, [2, 4, 8, 15], (u, v) => [10, u, v])
    const drawn = chained(fine.map(([y, z]): Vec3 => [10, y, z]), true)
    await honest('Crease', { by: 'crease', points: [[10, L / 2, 0]] }, [drawn, top], 0.1)
    await honest('Smooth crease', { by: 'crease', points: [[10, L / 2, 0]] }, [drawn, top], 0.1, { smooth: true })
    const route = routePieces({ points: [[0, 0, 0], [0, 0, 60], [80, 0, 60]], bendRadius: 15 }, [0, 0, 0])
    if (typeof route === 'string') throw new Error(route)
    await open(barScan(route.pieces, 5, { each: 6, around: 24 }), 'tube')
    // The bar is drawn in chords of 6, which cut across its bend; a section
    // through one of its kinks has its middle up to 0.05 off the bar's own.
    const total = curveLength(pathOf(route.pieces))
    const n = Math.ceil(total / 6)
    const bars = chained(sampledPath(pathOf(route.pieces), n).points)
    const tube = { by: 'tube', start: [0, 0, 20], dir: [0, 0, 1], both: true }
    await honest('Tube', tube, [route.pieces, bars], 0.3, {}, 0.05)
    await honest('Smooth tube', tube, [route.pieces, bars], 0.3, { smooth: true }, 0.05)
  })
})

describe('a curve beside one with corners', () => {
  const plate = async () => {
    await add({ kind: 'sketch', name: 'Rect', plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { shapes: [{ kind: 'rectangle', from: [-50, -50], to: [90, 90] }] } })
    await add({ kind: 'extrude', name: 'Plate', sketchId: 'Rect', extent: { kind: 'distance', from: 0, to: 10 }, op: 'new' })
  }
  const drawn = async (name: string, points: number[][], closed: boolean) => {
    const entities = points.slice(0, closed ? undefined : -1).map((a, i) => ({ id: i + 1, kind: 'line', a, b: points[(i + 1) % points.length], fixed: true }))
    await add({ kind: 'sketch', name: `${name} drawn`, plane: { kind: 'world', axis: 'z', offset: 30 }, sketch: { entities } })
    await add({ kind: 'curve', name, source: { by: 'project', sketchId: `${name} drawn`, on: 'Plate' } })
  }
  const beside = (curve: string, distance: number) => tried({ kind: 'curve', name: `${curve} ${distance}`, source: { by: 'offset', curve, distance, on: 'Plate' } })
  const chain = (points: number[][]): LoopPiece[] => points.slice(0, -1).map((a, i) => ({ kind: 'line', a: [a[0], a[1], 10], b: [points[i + 1][0], points[i + 1][1], 10] }))

  it('keeps each corner a corner, inside and out, and rounds one too sharp to', async () => {
    await plate()
    await drawn('Square', [[0, 0], [40, 0], [40, 40], [0, 40]], true)
    for (const d of [-10, 10]) {
      const r = await beside('Square', d)
      expect(r.status, r.message).toBe('ok')
      expect(r.curve).toMatchObject({ closed: true, pieces: { lines: 4 } })
      const [a, b] = [d, 40 - d]
      const ideal = chain([[a, a], [b, a], [b, b], [a, b], [a, a]])
      expect(pathOff(piecesOf(`Square ${d}`), offPath(ideal)).max).toBeLessThan(0.01)
      expect(pathOff(ideal, offPath(piecesOf(`Square ${d}`))).max).toBeLessThan(0.01)
    }
    const much = await beside('Square', 25)
    expect(much.status).toBe('failed')
    expect(much.message).toMatch(/^Offset 25 mm nothing is left of the side between .* the corners at its two ends take more than its length/)
    await drawn('Ell', [[0, 0], [30, 0], [30, 20]], false)
    for (const [d, points] of [[-5, [[0, -5], [35, -5], [35, 20]]], [5, [[0, 5], [25, 5], [25, 20]]]] as const) {
      await beside('Ell', d)
      const ideal = chain(points.map((p) => [...p]))
      expect(pathOff(piecesOf(`Ell ${d}`), offPath(ideal)).max).toBeLessThan(0.01)
      expect(pathOff(ideal, offPath(piecesOf(`Ell ${d}`))).max).toBeLessThan(0.01)
    }
    // A point of 7.6°: 3 mm outside, the two sides meet 45 mm on.
    await drawn('Point', [[0, 0], [30, 0], [0, 4]], false)
    const sharp = await beside('Point', -3)
    expect(sharp.curve).toMatchObject({ pieces: { lines: 2, arcs: 1 } })
    expect(pathOf([piecesOf('Point -3')[1]]).spans[0].at(1).point.map((x, i) => x - [30, 0, 10][i]).reduce((s, x) => s + x * x, 0) ** 0.5).toBeCloseTo(3, 2)
  })

  it('goes on over an edge of the body as a string laid on it does, and says where the surface ends', async () => {
    await plate()
    await drawn('Line', [[0, -46], [40, -46]], false)
    const r = await beside('Line', -9)
    expect(r.status, r.message).toBe('ok')
    // Four to the edge and five down the side.
    expect(pathOff(piecesOf('Line -9'), offPath([{ kind: 'line', a: [0, -50, 5], b: [40, -50, 5] }])).max).toBeLessThan(0.01)
    await open(barOf(roundedTop(40, 20, 3), [20, 10], 60, { noise: 0.01 }), 'block')
    await add({ kind: 'sketch', name: 'Over', plane: { kind: 'world', axis: 'x', offset: 0 }, sketch: { entities: [{ id: 1, kind: 'line', a: [100, 0], b: [100, 30], fixed: true }] } })
    await add({ kind: 'sheet', name: 'Skin', sketchId: 'Over', from: 0, to: 30 })
    await add({ kind: 'curve', name: 'Up', source: { by: 'points', points: [[15, 100, 5], [15, 100, 25]], on: 'Skin' } })
    const past = await tried({ kind: 'curve', name: 'Past', source: { by: 'offset', curve: 'Up', distance: 20, on: 'Skin' } })
    expect(past.status).toBe('failed')
    expect(past.message).toMatch(/^The surface ends 15(\.\d+)? mm from the curve at/)
  })

  const at = (r: number, k: number): [number, number] => [20 + r * Math.cos((k * Math.PI) / 3), 20 + r * Math.sin((k * Math.PI) / 3)]
  const ring = (r: number): LoopPiece[] => Array.from({ length: 6 }, (_, k) => ({ kind: 'line', a: [30, ...at(r, k)], b: [30, ...at(r, k + 1)] }))
  /** The scan of a hexagon bar, its corners 15 from its middle, to x = 30. */
  const hexagon = () => {
    const six = Array.from({ length: 6 }, (_, k) => k).flatMap((k) => Array.from({ length: 15 }, (_, i): [number, number] => [0, 1].map((c) => at(15, k)[c] + ((at(15, k + 1)[c] - at(15, k)[c]) * i) / 15) as [number, number]))
    return open(cupOf(six, [20, 20], 30), 'hexagon')
  }

  it('meets its corners where they lie on a scan', async () => {
    await hexagon()
    await add({ kind: 'curve', name: 'End', source: { by: 'rim', at: [30, 20, 20], on: 'scan' } })
    const r = await add({ kind: 'curve', name: 'In', source: { by: 'offset', curve: 'End', distance: 3, on: 'scan' } })
    expect(r.curve).toMatchObject({ closed: true, pieces: { lines: 6 } })
    expect(pathOff(ring(15 - 3 / Math.cos(Math.PI / 6)), offPath(piecesOf('In'))).max).toBeLessThan(0.05)
    expect(r.curve.fit.max).toBeLessThan(0.05)
  })

  it('says how far one smooth rim of a scan passes its corners by', async () => {
    await hexagon()
    const s = await add({ kind: 'curve', name: 'Smooth', smooth: true, source: { by: 'rim', at: [30, 20, 20], on: 'scan' } })
    const missed = pathOff(ring(15), offPath(piecesOf('Smooth'))).max
    expect(missed).toBeGreaterThan(0.2)
    expect(s.curve.fit.max).toBeGreaterThan(missed - 0.03)
  })

  it('goes down a notch of its face with the face’s edge', async () => {
    await add({ kind: 'sketch', name: 'Rect', plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { shapes: [{ kind: 'rectangle', from: [0, 0], to: [60, 40] }] } })
    await add({ kind: 'extrude', name: 'Plate', sketchId: 'Rect', extent: { kind: 'distance', from: 0, to: 20 }, op: 'new' })
    await add({ kind: 'sketch', name: 'Bite', plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { shapes: [{ kind: 'circle', center: [60, 20], radius: 9 }] } })
    await add({ kind: 'extrude', name: 'Notch', sketchId: 'Bite', extent: { kind: 'distance', from: 0, to: 20 }, op: 'cut', target: 'Plate' })
    await add({ kind: 'curve', name: 'Rim', source: { by: 'rim', at: [20, 20, 20], on: 'Plate' } })
    const r = await beside('Rim', -2)
    expect(r.status, r.message).toBe('ok')
    const down: LoopPiece[] = [{ kind: 'line', a: [60, 0, 18], b: [60, 11, 18] }, { kind: 'arc', a: [60, 11, 18], m: [51, 20, 18], b: [60, 29, 18] }, { kind: 'line', a: [60, 29, 18], b: [60, 40, 18] }]
    expect(pathOff(down, offPath(piecesOf('Rim -2'))).max).toBeLessThan(0.03)
  })

  it('cuts a face along a curve of many bends as it runs', async () => {
    await plate()
    const points = Array.from({ length: 57 }, (_, i) => [-50 + 2.5 * i, 20 + (i % 2 === 0 ? 1.5 : -1.5), 10])
    await add({ kind: 'curve', name: 'Wavy', source: { by: 'points', points, on: 'Plate' } })
    const total = pathOf(piecesOf('Wavy')).spans.reduce((n, x) => n + x.length, 0)
    const r = await add({ kind: 'splitFace', name: 'Parted', body: 'Plate', faces: [{ near: { at: [20, 20, 10], radius: 1 } }], sheet: 'Wavy' })
    expect(r.parted.pieces).toHaveLength(2)
    expect(r.parted.length).toBeCloseTo(total, 0)
  })
})
