// SPDX-License-Identifier: AGPL-3.0-only
// The pieces of a cut before one is kept, and pieces kept by points on them
// (core/splitPieces.ts), through the commands: a plate cut by two walls into
// three, a flat sheet cut by them too, each piece with the size worked out by
// hand; nothing left behind by a look; and a point on the cut itself refused.
// On a 40 mm box scanned in the in-process worker, the kernel in this thread.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { boxMesh } from '../../../tests/helpers'
import { refused, run, startHeadless, stlBytes, type Headless } from '../../../tests/commandKit'
import { useHistory } from '../../../src/state/historyStore'
import { createReverseSession, installReverseSession, type ReverseSession } from '../app/reSession'
import { applyReversePart, collectReversePart, validateReversePart } from '../app/projectSection'
import { ReClient } from '../core/reClient'
import { useReverse } from '../state/reStore'
import { localKernel } from './reLocal'
import plugin from '../plugin'
import { resetReverse } from './reReset'

vi.setConfig({ testTimeout: 180_000 })

type V = [number, number, number]
interface Piece { index: number; at: V; kept: boolean; volume?: number; area?: number; faces: number; box: { min: V; max: V }; openEdges: { length: number; line: V[] }[]; triangles: { count: number; positions: number[]; indices: number[] } }
interface Preview { preview: true; count: number; kept: number; pieces: Piece[]; refused?: string; status: string }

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

const add = async (feature: Record<string, unknown>) => {
  const r = await run<{ result: { status: string; message?: string; warning?: string } | null }>('reverse.feature.add', { feature })
  if (feature.kind !== 'sketch') expect(r.result?.status, r.result?.message).toBe('ok')
  return r
}
const look = (feature: Record<string, unknown>, preview: true | 'brief' = true) => run<Preview>('reverse.feature.add', { feature, preview })
const wall = async (name: string, x: number) => {
  await add({ kind: 'sketch', name: `${name} line`, plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { entities: [{ id: 1, kind: 'line', a: [x, -30], b: [x, 30], fixed: true }] } })
  await add({ kind: 'sheet', name, sketchId: `${name} line`, from: -5, to: 15 })
}
/** A plate 0 to 30 by −10 to 10 by 0 to 10, and walls across it at 10 and 25. */
const plate = async () => {
  await add({ kind: 'sketch', name: 'Plan', plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { shapes: [{ kind: 'rectangle', id: 1, from: [0, -10], to: [30, 10], fixed: true }] } })
  await add({ kind: 'extrude', name: 'Plate', sketchId: 'Plan', regions: 'all', extent: { kind: 'distance', from: 0, to: 10 }, op: 'new' })
  await wall('Near', 10)
  await wall('Far', 25)
}
const cut = { kind: 'split', name: 'Cut', body: 'Plate', tools: ['Near', 'Far'] }
const volumes = () => useReverse.getState().bodies.filter((b) => !b.surface).map((b) => b.volume)

describe('the pieces of a cut before one is kept', () => {
  it('answers each piece with its size, a point on it alone, and triangles round its volume', async () => {
    await plate()
    const before = { features: useReverse.getState().features, bodies: useReverse.getState().bodies, undo: useHistory.getState().past.length }
    const seen = await look({ ...cut, keep: 'largest' })
    expect(seen.count).toBe(3)
    expect(seen.pieces.map((p) => p.volume)).toEqual([3000, 2000, 1000])
    expect(seen.pieces.map((p) => [p.box.min[0], p.box.max[0]])).toEqual([[10, 25], [0, 10], [25, 30]])
    expect(seen.pieces.map((p) => p.kept)).toEqual([true, false, false])
    for (const p of seen.pieces) {
      // On its own face, clear of the walls it is cut at.
      expect(p.at[0]).toBeGreaterThan(p.box.min[0] - 1e-9)
      expect(p.at[0]).toBeLessThan(p.box.max[0] + 1e-9)
      expect(Math.min(Math.abs(p.at[0] - 10), Math.abs(p.at[0] - 25))).toBeGreaterThan(0.5)
      expect(p.openEdges).toEqual([])
      const { positions: q, indices: t } = p.triangles
      let volume = 0
      for (let i = 0; i < t.length; i += 3) {
        const [a, b, c] = [0, 1, 2].map((n) => q.slice(t[i + n] * 3, t[i + n] * 3 + 3))
        volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6
      }
      expect(volume).toBeCloseTo(p.volume!, 3)
      expect(p.triangles.count).toBe(t.length / 3)
    }
    // Nothing left behind: the list, the bodies, and the undo history.
    expect(useReverse.getState().features).toBe(before.features)
    expect(useReverse.getState().bodies).toBe(before.bodies)
    expect(useHistory.getState().past.length).toBe(before.undo)
    const brief = await look(cut, 'brief')
    expect(brief.pieces[0]).toMatchObject({ triangles: seen.pieces[0].triangles.count, openEdges: { count: 0 } })
  })

  it('keeps the pieces its points name, through an edit, a save and a change of the plate', async () => {
    await plate()
    const { pieces } = await look(cut)
    const end = pieces.find((p) => p.volume === 1000)!
    await add({ ...cut, keep: { at: [end.at] } })
    expect(volumes()).toEqual([expect.closeTo(1000, 6)])
    await run('reverse.feature.update', { feature: 'Cut', set: { keep: { at: [end.at, pieces.find((p) => p.volume === 2000)!.at] } } })
    expect(volumes().reduce((a, b) => a + b, 0)).toBeCloseTo(3000, 6)
    await run('history.undo', {})
    const saved = JSON.parse(JSON.stringify(collectReversePart()))
    validateReversePart(saved)
    expect(() => validateReversePart({ ...saved, features: saved.features.map((f: { kind: string }) => (f.kind === 'split' ? { ...f, keep: { at: [[1, 2]] } } : f)) })).toThrow(/split\.keep\.at/)
    resetReverse()
    applyReversePart(saved)
    await run('reverse.build', {})
    expect(volumes()).toEqual([expect.closeTo(1000, 6)])
    // The plate 2 mm lower: the point is off the piece, which it still names.
    const r = await run<{ result: { status: string; warning?: string } }>('reverse.feature.update', { feature: 'Plate', set: { extent: { kind: 'distance', from: 0, to: 4 } } })
    expect(r.result.status).toBe('ok')
    expect(volumes()).toEqual([expect.closeTo(400, 6)])
  })

  it('reads a sheet cut the same way: areas, and each piece with its rim', async () => {
    await plate()
    await add({ kind: 'sketch', name: 'Long line', plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { entities: [{ id: 1, kind: 'line', a: [0, 3], b: [30, 3], fixed: true }] } })
    await add({ kind: 'sheet', name: 'Long', sketchId: 'Long line', from: 0, to: 10 })
    const long = useReverse.getState().features.find((f) => f.name === 'Long')!
    const seen = await look({ ...cut, body: long.id, keep: 'smallest' })
    expect(seen.pieces.map((p) => p.area)).toEqual([150, 100, 50])
    expect(seen.pieces.map((p) => p.kept)).toEqual([false, false, true])
    for (const p of seen.pieces) {
      expect(p.volume).toBeUndefined()
      expect(p.openEdges).toHaveLength(4)
      expect(p.openEdges.reduce((n, e) => n + e.length, 0)).toBeCloseTo(2 * 10 + (2 * p.area!) / 10, 3)
    }
    await add({ ...cut, body: long.id, keep: { at: [seen.pieces[1].at] } })
    const area = (await run<{ bodies: { faceList: { area: number }[] }[] }>('reverse.body.describe', { body: long.id })).bodies[0].faceList.reduce((n, f) => n + f.area, 0)
    expect(area).toBeCloseTo(100, 6)
  })

  it('refuses a point on the cut, a cut that does not cut, and a look at any other kind', async () => {
    await plate()
    const r = await run<{ result: { status: string; message?: string } }>('reverse.feature.add', { feature: { ...cut, keep: { at: [[10, 0, 5]] } } })
    expect(r.result.status).toBe('failed')
    expect(r.result.message).toMatch(/lies as near one piece of the cut as another/)
    await run('history.undo', {})
    // Looked at, the pieces are answered with why none would be kept.
    const none = await look({ ...cut, keep: { at: [[10, 0, 5]] } })
    expect(none).toMatchObject({ count: 3, kept: 0 })
    expect(none.refused).toMatch(/lies as near one piece/)
    await wall('Clear', 60)
    expect((await refused('reverse.feature.add', { feature: { ...cut, tools: ['Clear'] }, preview: true })).message).toMatch(/does not cut the body into parts/)
    expect((await refused('reverse.feature.add', { feature: { kind: 'shell', body: 'Plate', faces: [0], thickness: 1 }, preview: true })).message).toMatch(/preview shows the pieces of a split/)
    expect((await refused('reverse.feature.add', { feature: { ...cut, keep: { at: [] } } })).code).toBe('invalid_input')
  })
})
