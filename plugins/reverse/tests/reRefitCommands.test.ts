// SPDX-License-Identifier: AGPL-3.0-only
// Untrim and Refit body as features, through the commands: a holed face
// taken as its whole surface and still right after the block under it is
// made longer; an imported STEP's faces moved onto the scan, each told,
// after a change above it too, undone in one step and kept in a project.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { boxMesh } from '../../../tests/helpers'
import { refused, run, soupOf, startHeadless, stlBytes, type Headless } from '../../../tests/commandKit'
import type { Vec3 } from '../../../src/core/types'
import { applyReversePart, collectReversePart } from '../app/projectSection'
import { createReverseSession, installReverseSession, type ReverseSession } from '../app/reSession'
import { ReClient } from '../core/reClient'
import { ReKernel } from '../core/kernel'
import { useReverse } from '../state/reStore'
import plugin from '../plugin'
import { asMade, drawn, madeOf, meshOf, type PartSpec, type ScanOf } from './refitPart'
import { localKernel } from './reLocal'
import { resetReverse } from './reReset'

vi.setConfig({ testTimeout: 240_000 })

interface FaceSaid { face: string; at: Vec3; hold: string; moved: boolean; why?: string; shift: number; turnDeg: number; radius?: [number, number]; scannedPct: number; points: number; before?: { rms: number }; after?: { rms: number } }
interface Result {
  status: string
  message?: string
  warning?: string
  note?: string
  untrimmed?: { kind: string; area: number; from: number; holes: number; outer: string; by?: number }
  refit?: { faces: FaceSaid[]; relations: { kind: string; of: number[]; to?: number[]; kept: boolean; off: number }[] }
}

let headless: Headless
let session: ReverseSession
let kernel: ReKernel
const stops: (() => void)[] = []

beforeAll(async () => {
  plugin.install?.()
  headless = await startHeadless()
  session = createReverseSession({ sceneRef: { current: null }, kernel: () => new ReClient(localKernel()) })
  stops.push(installReverseSession(session), session.watch())
  kernel = await ReKernel.load()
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
const near = (at: Vec3, radius = 1) => [{ near: { at, radius } }]
const last = (): Result => {
  const s = useReverse.getState()
  return s.results[s.features.at(-1)!.id] as unknown as Result
}
const solid = () => useReverse.getState().bodies.find((b) => !b.surface)!
const size = () => solid().box!

describe('a face untrimmed', () => {
  /** 40 × 30 × 20, a hole of Ø6 through it. */
  const plate = async () => {
    await run('scan.open', { bytes: stlBytes(boxMesh(40, 40)), name: 'box.stl', discard: true })
    await add({ kind: 'sketch', name: 'Plan', plane: Z(0), sketch: { shapes: [{ kind: 'rectangle', id: 1, from: [-20, -15], to: [20, 15], fixed: true }, { kind: 'circle', id: 20, center: [8, 0], radius: 3 }] } })
    const regions = useReverse.getState().features.length
    expect(regions).toBe(1)
    await add({ kind: 'extrude', name: 'Plate', sketchId: 'Plan', regions: 'largest', extent: { kind: 'distance', from: 0, to: 20 }, op: 'new' })
  }
  const HOLE = Math.PI * 9
  const TOP = [{ box: { min: [-21, -16, 19.5], max: [21, 16, 60] } }]

  it('is the whole of its surface, or has its hole closed, beside the body, and follows the body', async () => {
    await plate()
    const whole = await add({ kind: 'untrim', name: 'Lid', body: 'Plate', faces: TOP, by: 5 })
    expect(whole.untrimmed).toMatchObject({ kind: 'plane', holes: 1, by: 5 })
    expect(whole.untrimmed!.area).toBeCloseTo(50 * 40, 6)
    expect(whole.untrimmed!.from).toBeCloseTo(1200 - HOLE, 6)
    expect(useReverse.getState().bodies.map((b) => [b.name, Boolean(b.surface)])).toEqual([['Solid 1', false], ['Shell 1', true]])
    expect(solid().volume).toBeCloseTo(20 * (1200 - HOLE), 6)

    const closed = await add({ kind: 'untrim', name: 'Closed', body: 'Plate', faces: TOP, edges: [{ kind: 'circle', box: { min: [4, -4, 19], max: [12, 4, 21] } }] })
    expect(closed.untrimmed).toMatchObject({ holes: 1, outer: 'kept' })
    expect(closed.untrimmed!.area).toBeCloseTo(1200, 6)

    // The body made longer above them: both are the longer face's.
    await run('reverse.feature.update', { feature: 'Plate', set: { extent: { kind: 'distance', from: 0, to: 26 } } })
    expect(last()).toMatchObject({ status: 'ok' })
    expect(last().untrimmed!.area).toBeCloseTo(1200, 6)
    expect(useReverse.getState().bodies.filter((b) => b.surface).every((b) => Math.abs(b.box!.min[2] - 26) < 1e-3)).toBe(true)

    // By its name it is the sheet, not the body beside it.
    expect((await run<{ bodies: { name: string }[] }>('reverse.body.describe', { body: 'Closed' })).bodies.map((b) => b.name)).toEqual(['Shell 2'])

    // How far it goes by a parameter.
    await run('reverse.parameter.add', { name: 'past', expression: '2' })
    await run('reverse.feature.update', { feature: 'Lid', set: { exprs: { by: 'past * 2' } } })
    const lid = useReverse.getState().features.find((f) => f.name === 'Lid')!
    expect(useReverse.getState().results[lid.id].untrimmed!.area).toBeCloseTo(48 * 38, 6)
  })

  it('takes one face, and says so', async () => {
    await plate()
    const both = [...TOP, ...near([0, 0, 0], 3)]
    expect((await refused('reverse.feature.add', { feature: { kind: 'untrim', body: 'Plate', faces: both } })).message).toMatch(/2 faces are picked, and an untrim takes one/)
  })
})

describe('a brought-in body refitted', () => {
  // Without the foot's round, which a roof turned from the boss makes a slow one.
  const spec = (s: PartSpec): PartSpec => ({ ...s, rounds: { upright: 4, foot: 0, rim: 1 } })
  const bring = async (how: ScanOf = {}) => {
    const real = madeOf(kernel, spec(asMade()))
    await run('scan.open', { bytes: stlBytes(soupOf(meshOf(kernel, real, how))), name: 'part.stl', discard: true })
    const volume = kernel.volume(real)
    await run('reverse.import.step', { bytes: new TextEncoder().encode(kernel.exportStep([madeOf(kernel, spec(drawn()))])), name: 'part.step' })
    return volume
  }
  const right = (r: Result) => r.refit!.faces.filter((f) => f.hold !== 'round').sort((a, b) => b.at[0] - a.at[0])[0]

  it('lies on the scan, each face told, after a change above it too, in one step', async () => {
    const real = await bring()
    const name = solid().name
    await add({ kind: 'moveFace', name: 'Pin longer', body: name, faces: near([62, 25, 28], 0.2), offset: 0.2 })
    const drawnMax = size().max[0]
    const undoBefore = useReverse.getState().features.length
    const r = await add({ kind: 'refitBody', name: 'As made', body: name })
    expect(r.warning).toBeUndefined()
    expect(r.note).toMatch(/^13 of 13 faces moved onto the scan, by 1\.\d+ mm and 1\.\d+° at most; 5 rounds put back; \d+ relations? kept, \d+ let go\.$/)
    expect(right(r)).toMatchObject({ moved: true, hold: 'tight' })
    expect(right(r).shift).toBeCloseTo(1, 1)
    expect(right(r).before!.rms).toBeCloseTo(1, 1)
    expect(right(r).after!.rms).toBeLessThan(0.025)
    expect(r.refit!.relations.some((x) => x.kept)).toBe(true)
    expect(r.refit!.relations.some((x) => !x.kept)).toBe(true)
    expect(Math.abs(solid().volume / real - 1)).toBeLessThan(1e-3)
    expect((await run<{ bodies: unknown[] }>('reverse.body.check')).bodies[0]).toMatchObject({ valid: true, closed: true })

    // One step back and one forward.
    await run('history.undo')
    expect(useReverse.getState().features).toHaveLength(undoBefore)
    await run('reverse.build')
    expect(size().max[0]).toBeCloseTo(drawnMax, 4)
    await run('history.redo')
    await run('reverse.build')
    expect(size().max[0]).toBeCloseTo(81, 1)

    // The pin's top lower above it: it is moved onto the scan from there.
    const top = () => last().refit!.faces.filter((f) => f.hold !== 'round' && f.at[0] > 50).sort((a, b) => b.at[2] - a.at[2])[0]
    expect(top().shift).toBeCloseTo(0.2, 1)
    await run('reverse.feature.update', { feature: 'Pin longer', set: { offset: -0.2 } })
    expect(last()).toMatchObject({ status: 'ok' })
    expect(top().shift).toBeCloseTo(0.6, 1)
    expect(Math.abs(solid().volume / real - 1)).toBeLessThan(1e-3)

    // Kept in a project as it was asked for.
    await run('reverse.feature.update', { feature: 'As made', set: { holds: [{ faces: near([81, 25, 10], 3), hold: 'loose' }], reach: 3, tolerance: 0.04 } })
    const kept = useReverse.getState().features.at(-1)!
    expect(kept).toMatchObject({ kind: 'refitBody', hold: 'tight', reach: 3, tolerance: 0.04, minCover: 25 })
    const saved = JSON.parse(JSON.stringify(collectReversePart()))
    resetReverse()
    applyReversePart(saved)
    expect(useReverse.getState().features.at(-1)).toEqual(kept)
  })

  it('names the faces that stayed and why, and those held where they are', async () => {
    // No scan of the left wall.
    await bring({ without: (at) => at[0] < 1 })
    const name = solid().name
    const r = await add({ kind: 'refitBody', name: 'As made', body: name, holds: [{ faces: near([40, 25, 0], 3), hold: 'left' }] })
    const left = r.refit!.faces.find((f) => f.hold === 'left')!
    expect(left).toMatchObject({ moved: false, shift: 0, turnDeg: 0 })
    const blind = r.refit!.faces.filter((f) => f.hold === 'tight' && !f.moved)
    expect(blind).toHaveLength(1)
    expect(blind[0].scannedPct).toBeLessThan(25)
    expect(r.warning).toContain('A face stays where it was: ')
    expect(r.warning).toContain(blind[0].face)
    expect(r.warning).not.toContain(left.face)
    expect(size().min[0]).toBeCloseTo(0, 2)
    expect(size().min[2]).toBeCloseTo(0, 2)
  })

  it('is refused without a scan, on a sheet, and where a face is held two ways', async () => {
    await bring({ edge: 3 })
    const name = solid().name
    const roof = near([25, 25, 32], 0.2)
    expect((await refused('reverse.feature.add', { feature: { kind: 'refitBody', body: name, holds: [{ faces: roof, hold: 'left' }, { faces: roof, hold: 'loose' }] } })).message).toMatch(/held one way/)
    await add({ kind: 'untrim', name: 'Crown plane', body: name, faces: roof })
    expect((await refused('reverse.feature.add', { feature: { kind: 'refitBody', body: 'Crown plane' } })).message).toMatch(/is a sheet/)
  })
})
