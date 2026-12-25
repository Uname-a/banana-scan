// SPDX-License-Identifier: AGPL-3.0-only
// Openings of a sheet filled with no scan under them (core/kernelFill.ts),
// through the commands: a tube's two ends, flat, making it the solid it
// bounds; a window in a half pipe filled tangent, against the round the wall
// had there; edges that close no ring refused; and kept by a project.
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

interface Result { status: string; message?: string; warning?: string; sewn?: { solid: boolean; closed: boolean; openEdges: number }; filled?: { patches: number; gap: number; offTangentDeg?: number } }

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
const bodies = () => useReverse.getState().bodies
const area = async (body: string | number) => (await run<{ bodies: { faceList: { area: number }[] }[] }>('reverse.body.describe', { body })).bodies[0].faceList.reduce((n, f) => n + f.area, 0)

const tube = async () => {
  await add({ kind: 'sketch', name: 'Plan', plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { shapes: [{ kind: 'rectangle', id: 1, from: [0, 0], to: [20, 10], fixed: true }] } })
  await add({ kind: 'sheet', name: 'Walls', sketchId: 'Plan', from: 0, to: 10 })
}
/** A half pipe of radius 10 about z, 20 long, with a window cut in its middle. */
const pipe = async () => {
  await add({ kind: 'sketch', name: 'Arc', plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { entities: [{ id: 1, kind: 'arc', c: [0, 0], r: 10, start: 0, sweep: Math.PI, fixed: true }] } })
  await add({ kind: 'sheet', name: 'Pipe', sketchId: 'Arc', from: 0, to: 20 })
  await add({ kind: 'sketch', name: 'Window', plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { shapes: [{ kind: 'rectangle', id: 1, from: [-4, 5], to: [4, 15], fixed: true }] } })
  await add({ kind: 'extrude', name: 'Cutter', sketchId: 'Window', regions: 'all', extent: { kind: 'distance', from: 7, to: 13 }, op: 'new' })
  await add({ kind: 'boolean', name: 'Holed', op: 'cut', body: 'Pipe', tool: 'Cutter' })
}
const round = { open: true, box: { min: [-5, 5, 6], max: [5, 15, 14] } }

describe('openings of a sheet filled', () => {
  it('closes a tube at both ends into the solid it bounds, kept by a project', async () => {
    await tube()
    const one = await add({ kind: 'fill', name: 'Lid', body: 'Walls', edges: [{ open: true, near: { at: [10, 5, 10], radius: 11 } }] })
    expect(one.filled).toEqual({ patches: 1, gap: 0 })
    expect(one.sewn).toMatchObject({ solid: false, closed: false, openEdges: 4 })
    expect(bodies()[0].surface).toBe(true)
    await run('history.undo', {})
    const both = await add({ kind: 'fill', name: 'Lids', body: 'Walls', edges: [{ open: true }] })
    expect(both.filled).toEqual({ patches: 2, gap: 0 })
    expect(both.sewn).toMatchObject({ solid: true, closed: true, openEdges: 0 })
    expect(both.warning).toBeUndefined()
    expect(bodies()).toHaveLength(1)
    expect(bodies()[0]).toMatchObject({ closed: true, faces: 6 })
    expect(bodies()[0].volume).toBeCloseTo(2000, 6)
    // The query is kept, and the project opens the same.
    expect(useReverse.getState().features.find((f) => f.kind === 'fill')).toMatchObject({ hold: 'contact', edgesWhere: [{ where: { open: true } }] })
    const saved = JSON.parse(JSON.stringify(collectReversePart()))
    resetReverse()
    applyReversePart(saved)
    await run('reverse.build', {})
    expect(bodies()[0].volume).toBeCloseTo(2000, 6)
  })

  it('fills a window in a round wall tangent to it, near the round that was there', async () => {
    await pipe()
    const whole = Math.PI * 10 * 20
    const holed = await area('Holed')
    expect(holed).toBeLessThan(whole - 45)
    const r = await add({ kind: 'fill', body: 'Holed', edges: [round], hold: 'tangent' })
    expect(r.filled!.patches).toBe(1)
    expect(r.filled!.gap).toBeLessThan(0.01)
    expect(r.filled!.offTangentDeg).toBeLessThan(1)
    expect(r.sewn!.solid).toBe(false)
    expect(Math.abs((await area('Holed')) - whole)).toBeLessThan(0.3)
    // Every point of it, against the cylinder's radius.
    const p = session.meshes.get(bodies()[0].id)!.positions
    let worst = 0
    for (let i = 0; i < p.length; i += 3) worst = Math.max(worst, Math.abs(Math.hypot(p[i], p[i + 1]) - 10))
    expect(worst).toBeLessThan(0.05)
    // In contact with the two straight sides and tangent along the arcs.
    await run('history.undo', {})
    const mixed = await add({ kind: 'fill', body: 'Holed', edges: [round], hold: 'tangent', except: [{ open: true, kind: 'line', box: round.box }] })
    expect(mixed.filled!.patches).toBe(1)
    expect(useReverse.getState().features.at(-1)).toMatchObject({ kind: 'fill', hold: 'tangent', except: [{ kind: 'line' }, { kind: 'line' }] })
    const contact = (await run<{ result: Result }>('reverse.feature.update', { feature: useReverse.getState().features.at(-1)!.id, set: { hold: 'contact', except: null } })).result
    expect(contact.status, contact.message).toBe('ok')
    expect(contact.filled!.offTangentDeg).toBeUndefined()
  })

  it('closes a tube tangent to its upright walls with a dome, and says where none can be', async () => {
    const shape = async (name: string, sketch: Record<string, unknown>) => {
      await add({ kind: 'sketch', name, plane: { kind: 'world', axis: 'z', offset: 0 }, sketch })
      await add({ kind: 'sheet', name: `${name} walls`, sketchId: name, from: 0, to: 10 })
      return `${name} walls`
    }
    const top = [{ open: true, box: { min: [-40, -40, 9], max: [40, 40, 11] } }]
    // A half ball on a round tube: it leaves the walls where they stand.
    const tubed = await shape('Ring', { shapes: [{ kind: 'circle', id: 1, center: [0, 0], radius: 10 }] })
    const wall = await area(tubed)
    const ball = await add({ kind: 'fill', body: tubed, edges: top, hold: 'tangent' })
    expect(ball.filled!.patches).toBe(1)
    expect(ball.filled!.offTangentDeg).toBeLessThan(0.01)
    expect(ball.warning).toBeUndefined()
    expect((await area(tubed)) - wall).toBeCloseTo(2 * Math.PI * 100, 3)
    // A slot's opening: a dome too, a little off tangent, and told.
    const s = { kind: 'line', fixed: true }
    const slot = await shape('Slot', { entities: [{ ...s, id: 1, a: [20, -5], b: [30, -5] }, { id: 2, kind: 'arc', c: [30, 0], r: 5, start: -Math.PI / 2, sweep: Math.PI, fixed: true }, { ...s, id: 3, a: [30, 5], b: [20, 5] }, { id: 4, kind: 'arc', c: [20, 0], r: 5, start: Math.PI / 2, sweep: Math.PI, fixed: true }] })
    const dome = await add({ kind: 'fill', body: slot, edges: top, hold: 'tangent' })
    expect(dome.filled!.gap).toBeLessThan(0.01)
    expect(dome.filled!.offTangentDeg).toBeLessThan(2)
    expect(dome.warning).toMatch(/leaves them up to 1\.\d° off tangent/)
    expect(Math.max(...Array.from(session.meshes.get(bodies().at(-1)!.id)!.positions).filter((_, i) => i % 3 === 2))).toBeGreaterThan(14)
    // At a corner two walls ask for two planes at once.
    await run('history.undo', {})
    await tube()
    const corners = await tried({ kind: 'fill', body: 'Walls', edges: top, hold: 'tangent' })
    expect(corners.status).toBe('failed')
    expect(corners.message).toMatch(/hold one of them in contact|Hold it in contact/)
  })

  it('refuses edges that close no ring, a solid, an inner edge, and an exception not picked', async () => {
    await tube()
    const open = await tried({ kind: 'fill', body: 'Walls', edges: [{ open: true, near: { at: [10, 0, 10], radius: 1 } }] })
    expect(open.status).toBe('failed')
    expect(open.message).toMatch(/close no ring: nothing picked goes on from \((0|20), 0, 10\)/)
    await run('history.undo', {})
    expect((await refused('reverse.feature.add', { feature: { kind: 'fill', body: 'Walls', edges: [{ open: false }] } })).message).toMatch(/have a face on both sides already/)
    expect((await refused('reverse.feature.add', { feature: { kind: 'fill', body: 'Walls', edges: [{ open: true, near: { at: [10, 5, 10], radius: 11 } }], except: [{ open: true, near: { at: [10, 0, 0], radius: 1 } }] } })).message).toMatch(/not among edges/)
    await add({ kind: 'extrude', name: 'Raw', sketchId: 'Plan', regions: 'all', extent: { kind: 'distance', from: 20, to: 30 }, op: 'new' })
    expect((await refused('reverse.feature.add', { feature: { kind: 'fill', body: 'Raw', edges: [0] } })).message).toMatch(/is a solid, with no opening/)
  })
})
