// SPDX-License-Identifier: AGPL-3.0-only
// Extend through the commands: two walls drawn short of each other carried
// on until they cross, split by one another and sewn to one sheet; its
// distance by an expression, edited and undone; an { open: true } pick run
// again when the sheet is drawn anew with another side; kept by a project;
// and refused, saying why, on a solid and past an edge with a face on both
// sides. On a 40 mm box scanned in the in-process worker, the kernel in
// this thread.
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

interface Brief { result: { status: string; message?: string; edges?: unknown[] } | null; picked?: { edges?: number[]; note?: string }[] }
interface Described { bodies: { name: string; surface?: boolean; area: number; faceList: { index: number; area: number }[]; edgeList: { index: number; length: number }[] }[] }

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

const add = async (feature: Record<string, unknown>): Promise<Brief> => {
  const r = await run<Brief>('reverse.feature.add', { feature })
  if (feature.kind !== 'sketch') expect(r.result?.status, r.result?.message).toBe('ok')
  return r
}
/** A wall drawn from a line on the XY plane, 10 mm tall. */
const wall = async (name: string, a: [number, number], b: [number, number]) => {
  await add({ kind: 'sketch', name: `${name} line`, plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { entities: [{ id: 1, kind: 'line', a, b, fixed: true }] } })
  await add({ kind: 'sheet', name, sketchId: `${name} line`, from: 0, to: 10 })
}
const areaOf = async (body: string) => (await run<Described>('reverse.body.describe', { body })).bodies[0].faceList.reduce((v, f) => v + f.area, 0)

describe('a sheet carried on through the commands', () => {
  it('makes walls short of each other cross, to be split by one another and sewn', async () => {
    await wall('Side', [0, 2], [0, 20])
    await wall('End', [2, 0], [20, 0])
    const side = await add({ kind: 'extend', name: 'Side on', body: 'Side', edges: [{ open: true, near: { at: [0, 2, 5], radius: 1 } }], distance: 5 })
    expect(side.result!.edges).toHaveLength(1)
    await add({ kind: 'extend', name: 'End on', body: 'End', edges: [{ open: true, near: { at: [2, 0, 5], radius: 1 } }], distance: 5, way: 'curved' })
    expect(await areaOf('Side')).toBeCloseTo(230, 6)
    await add({ kind: 'split', name: 'Side trimmed', body: 'Side', tools: ['End'], keep: 'largest' })
    await add({ kind: 'split', name: 'End trimmed', body: 'End', tools: ['Side'], keep: 'largest' })
    await add({ kind: 'boolean', name: 'Corner', op: 'join', body: 'Side', tool: 'End' })
    // 20 × 10 either side of the corner the two walls now meet in.
    expect(await areaOf('Side')).toBeCloseTo(400, 3)
    expect(useReverse.getState().bodies).toHaveLength(1)
  })

  it('takes its distance by an expression, is edited and undone, and is kept by a project', async () => {
    await wall('Side', [0, 0], [0, 20])
    await run('reverse.parameter.add', { name: 'past', expression: '3' })
    await add({ kind: 'extend', name: 'On', body: 'Side', edges: [{ open: true }], distance: 3, exprs: { distance: 'past' } })
    // 3 mm past all four edges, the corners filled.
    expect(await areaOf('Side')).toBeCloseTo(26 * 16, 6)
    await run('reverse.parameter.set', { name: 'past', expression: '1' })
    expect(await areaOf('Side')).toBeCloseTo(22 * 12, 6)
    await run('reverse.feature.update', { feature: 'On', set: { distance: 2, way: 'curved' } })
    expect(await areaOf('Side')).toBeCloseTo(24 * 14, 6)
    await run('history.undo', {})
    expect(await areaOf('Side')).toBeCloseTo(22 * 12, 6)
    const saved = JSON.parse(JSON.stringify(collectReversePart()))
    resetReverse()
    applyReversePart(saved)
    await run('reverse.build', {})
    expect(await areaOf('Side')).toBeCloseTo(22 * 12, 6)
    expect(useReverse.getState().features.find((f) => f.kind === 'extend')).toMatchObject({ way: 'straight', exprs: { distance: 'past' }, edgesWhere: [{ where: { open: true } }] })
  })

  it('runs an open pick again on a sheet drawn anew with another side', async () => {
    await wall('Side', [0, 0], [0, 20])
    await add({ kind: 'extend', body: 'Side', edges: [{ open: true }], distance: 1 })
    const line = useReverse.getState().features.find((f) => f.name === 'Side line')!
    await run('reverse.sketch.edit', { sketch: line.id, add: { entities: [{ id: 2, kind: 'line', a: [0, 20], b: [20, 20], fixed: true }] } })
    // Two walls now, 20 × 10 each, and 1 mm past the whole rim of the two.
    expect(await areaOf('Side')).toBeCloseTo(42 * 12, 1)
  })

  it('lists a sheet’s open edges when they are asked for', async () => {
    await wall('Side', [0, 2], [0, 20])
    const asked = (await run<Described & { bodies: { faceList: unknown[]; facesLeftOut?: string }[] }>('reverse.body.describe', { body: 'Side', edges: true, where: { open: true } })).bodies[0]
    expect(asked.edgeList).toHaveLength(4)
    expect(asked.faceList).toHaveLength(0)
    expect(asked.facesLeftOut).toMatch(/open picks edges/)
  })

  it('carries a round tube on by its open edges, its seam none of them', async () => {
    await add({ kind: 'sketch', name: 'Ring', plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { entities: [{ id: 1, kind: 'circle', c: [0, 0], r: 8, fixed: true }] } })
    await add({ kind: 'sheet', name: 'Tube', sketchId: 'Ring', from: 0, to: 10 })
    const seen = async (open: boolean) => (await run<Described>('reverse.body.describe', { body: 'Tube', edges: true, where: { open } })).bodies[0].edgeList.length
    expect(await seen(true)).toBe(2)
    expect(await seen(false)).toBe(1)
    const on = await add({ kind: 'extend', name: 'On', body: 'Tube', edges: [{ open: true }], distance: 3 })
    expect(on.result!.edges).toHaveLength(2)
    expect(await areaOf('Tube')).toBeCloseTo(2 * Math.PI * 8 * 16, 4)
  })

  it('gives a sheet’s triangles when surfaces are asked for', async () => {
    await wall('Side', [0, 2], [0, 20])
    expect((await refused('reverse.export.stl', { bodies: ['Side'] })).message).toMatch(/is a surface/)
    expect((await refused('reverse.export.stl', {})).message).toMatch(/no visible solid body/)
    const { triangles, file } = await run<{ triangles: number; file: { bytes: Uint8Array } }>('reverse.export.stl', { bodies: ['Side'], surfaces: true })
    expect(triangles).toBeGreaterThanOrEqual(2)
    expect(file.bytes.byteLength).toBe(84 + 50 * triangles)
    expect((await run<{ triangles: number }>('reverse.export.stl', { surfaces: true })).triangles).toBe(triangles)
  })

  it('knows a round sheet’s open edges cut, pierced and domed, and gives it with a solid beside it', async () => {
    const circle = (name: string, r: number, axis: string, at = 0) => add({ kind: 'sketch', name, plane: { kind: 'world', axis, offset: 0 }, sketch: { entities: [{ id: 1, kind: 'circle', c: [0, at], r, fixed: true }] } })
    const open = async (body: string, is = true) => (await run<Described>('reverse.body.describe', { body, edges: true, where: { open: is } })).bodies[0].edgeList.length
    await circle('Ring', 8, 'z')
    await add({ kind: 'sheet', name: 'Tube', sketchId: 'Ring', from: 0, to: 20 })
    // A round hole through one side of it, over the seam: its rim is two open
    // edges, and what is left of the seam none.
    await circle('Drill', 2, 'x', 10)
    await add({ kind: 'sheet', name: 'Punch', sketchId: 'Drill', from: 0, to: 20 })
    await add({ kind: 'split', name: 'Pierced', body: 'Tube', tools: ['Punch'], keep: 'largest' })
    const rims = (await run<Described>('reverse.body.describe', { body: 'Tube', edges: true, where: { open: true } })).bodies[0].edgeList.map((e) => e.length).sort((a, b) => a - b)
    expect(rims).toHaveLength(4)
    expect(rims[0] + rims[1]).toBeGreaterThan(4 * Math.PI)
    expect(rims[0] + rims[1]).toBeLessThan(4.1 * Math.PI)
    for (const rim of rims.slice(2)) expect(rim).toBeCloseTo(16 * Math.PI, 2)
    expect(await open('Tube', false)).toBe(2)
    // Cut along its length: the seam is no way in, and four sides are open.
    await add({ kind: 'sketch', name: 'Across', plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { entities: [{ id: 1, kind: 'line', a: [3, -20], b: [3, 20], fixed: true }] } })
    await add({ kind: 'sheet', name: 'Knife', sketchId: 'Across', from: -5, to: 25 })
    await add({ kind: 'split', name: 'Halved', body: 'Tube', tools: ['Knife'], keep: { at: [[-8, 0, 10]] } })
    expect(await open('Tube')).toBe(4)
    const area = await areaOf('Tube')
    const angle = 2 * Math.acos(3 / 8)
    expect(area).toBeCloseTo((2 * Math.PI - angle) * 8 * 20, 1)
    // Its triangles alone, and with a solid, as a mesh of either format; a
    // body out of view left out.
    await add({ kind: 'sketch', name: 'Plan', plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { shapes: [{ kind: 'rectangle', id: 1, center: [30, 0], size: [10, 10], fixed: true }] } })
    await add({ kind: 'extrude', name: 'Block', sketchId: 'Plan', regions: 'all', extent: { kind: 'distance', from: 0, to: 10 }, op: 'new' })
    type File = { triangles: number; file: { bytes: Uint8Array } }
    const meshed = (bytes: Uint8Array) => {
      const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      let sum = 0
      for (let t = 0; t < v.getUint32(80, true); t++) {
        const p = Array.from({ length: 9 }, (_, i) => v.getFloat32(84 + 50 * t + 12 + 4 * i, true))
        const [a, b] = [[0, 1, 2].map((k) => p[3 + k] - p[k]), [0, 1, 2].map((k) => p[6 + k] - p[k])]
        sum += Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]) / 2
      }
      return sum
    }
    const alone = await run<File>('reverse.export.stl', { bodies: ['Tube'], surfaces: true })
    expect(Math.abs(meshed(alone.file.bytes) / area - 1)).toBeLessThan(0.005)
    const solid = await run<File>('reverse.export.stl', {})
    expect(meshed(solid.file.bytes)).toBeCloseTo(600, 3)
    for (const body of ['Punch', 'Knife']) await run('reverse.body.set', { body, visible: false })
    const all = await run<File>('reverse.export.stl', { surfaces: true })
    expect(all.triangles).toBe(alone.triangles + solid.triangles)
    expect((await run<File>('reverse.export.stl', { surfaces: true, format: '3mf' })).triangles).toBe(all.triangles)
  })

  it('refuses a solid, an edge between two faces, and what is no edge of the sheet', async () => {
    await add({ kind: 'sketch', name: 'Plan', plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { shapes: [{ kind: 'rectangle', id: 1, center: [0, 0], size: [20, 20], fixed: true }] } })
    await add({ kind: 'extrude', name: 'Raw', sketchId: 'Plan', regions: 'all', extent: { kind: 'distance', from: 0, to: 10 }, op: 'new' })
    expect((await refused('reverse.feature.add', { feature: { kind: 'extend', body: 'Raw', edges: [0], distance: 1 } })).message).toMatch(/is a solid — extend carries a sheet/)
    await add({ kind: 'sketch', name: 'Angle', plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { entities: [{ id: 1, kind: 'line', a: [30, 0], b: [30, 10], fixed: true }, { id: 2, kind: 'line', a: [30, 10], b: [40, 10], fixed: true }] } })
    await add({ kind: 'sheet', name: 'Bent', sketchId: 'Angle', from: 0, to: 10 })
    expect((await refused('reverse.feature.add', { feature: { kind: 'extend', body: 'Bent', edges: [{ open: false }], distance: 1 } })).message).toMatch(/the edge picked has a face on both sides, and a sheet goes on only past an edge with one/)
    expect((await refused('reverse.feature.add', { feature: { kind: 'extend', body: 'Bent', edges: [{ open: true, minLength: 500 }], distance: 1 } })).code).toBe('not_found')
    expect((await refused('reverse.feature.add', { feature: { kind: 'extend', body: 'Bent', edges: [{ open: true }], distance: 0 } })).code).toBe('invalid_input')
  })
})
