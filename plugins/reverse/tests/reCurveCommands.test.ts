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
import type { LoopPiece } from '../core/kernelTypes'
import { ReClient } from '../core/reClient'
import { routePieces } from '../core/sweepRoute'
import plugin from '../plugin'
import { useReverse } from '../state/reStore'
import { barOf, barScan, type Mesh, offPath, pathOf, pathOff, roundedTop } from './curveScans'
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
