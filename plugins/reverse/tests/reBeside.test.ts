// SPDX-License-Identifier: AGPL-3.0-only
// A part modelled with a reference beside it (src/app/besideWorkspace): the
// scan fitted onto the reference takes the part along where asked, the
// part's own comparison reads the same numbers before and after, and the
// part is read against the reference — with undo taking each step back.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { apart, bracketMesh, historyMovesScan, scanOf } from '../../../tests/besideKit'
import { refused, run, soupOf, startHeadless, stlBytes, undoLabels, type Headless } from '../../../tests/commandKit'
import { identityRigid, rigidFromAxisAngle, type Rigid } from '../../../src/core/deviation/rigid'
import { runCommand } from '../../../src/commands/registry'
import { undo } from '../../../src/state/historyStore'
import { useBeside } from '../../../src/state/besideStore'
import { followAlignment } from '../app/alignFollow'
import { createReverseSession, installReverseSession, type ReverseSession } from '../app/reSession'
import { ReClient } from '../core/reClient'
import { useReverse } from '../state/reStore'
import { localKernel } from './reLocal'
import { resetReverse } from './reReset'
import plugin from '../plugin'

vi.setConfig({ testTimeout: 240_000 })

interface Moved { applied: { rotation: number[]; translation: number[] }; carried?: Record<string, number> }
interface Read { stats: { mean: number; min: number; max: number; std: number; measured: number }; areaMm2: number; withinTolerancePct: number }

let headless: Headless
let session: ReverseSession
const stops: (() => void)[] = []

beforeAll(async () => {
  plugin.install?.()
  headless = await startHeadless()
  session = createReverseSession({ sceneRef: { current: null }, kernel: () => new ReClient(localKernel()) })
  stops.push(installReverseSession(session), session.watch(), followAlignment(), historyMovesScan(headless.session))
}, 120_000)
afterAll(() => {
  for (const stop of stops.reverse()) stop()
  headless.stop()
})

/** Where the reference's own coordinates lie to the scan's. */
const AWAY: Rigid = { r: rigidFromAxisAngle([0.2, 0.3, 1], 0.4).r, t: Float64Array.from([31, -12, 8]) }
/** Without the facing limit: which way a vertex on a noisy edge faces turns
 *  on its last digit, and one read against another face moves the figures. */
const compare = () => run<Record<string, unknown> & { rms: number }>('reverse.body.compare', { facingDeg: null })
const features = () => JSON.parse(JSON.stringify(useReverse.getState().features))

describe('a part with a reference beside it', () => {
  it('is carried with the scan onto it, compared as before, and read against it', async () => {
    resetReverse()
    // The scan is the bracket where it was modelled; the file has it
    // elsewhere, a tenth taller.
    await run('scan.open', { bytes: stlBytes(scanOf(bracketMesh(), identityRigid())), name: 'scan.stl', discard: true })
    const outline = [[0, 0], [60, 0], [60, 14], [18, 14], [18, 40], [0, 40]]
    const lines = outline.map((a, i) => ({ id: i + 1, kind: 'line', a, b: outline[(i + 1) % outline.length], fixed: true }))
    const world = { kind: 'world', axis: 'z', offset: 0 }
    await run('reverse.feature.add', { feature: { kind: 'sketch', name: 'Plan', plane: world, sketch: { entities: lines } } })
    const { result } = await run<{ result: { status: string; message?: string } }>('reverse.feature.add', { feature: { kind: 'extrude', name: 'Bracket', sketchId: 'Plan', regions: 'all', extent: { kind: 'distance', from: 0, to: 12 }, op: 'new' } })
    expect(result.status, result.message).toBe('ok')

    const before = await compare()
    const told = features()
    const steps = undoLabels().length
    expect(before.rms).toBeLessThan(0.03)

    const file = scanOf(bracketMesh(0.1), AWAY, 0, 100)
    await run('deviation.open_reference', { bytes: stlBytes(file), name: 'as-built.stl', beside: true })
    expect(await compare()).toEqual(before)
    expect(undoLabels()).toHaveLength(steps + 1)

    const moved = await run<Moved>('deviation.align', { onto: 'beside', carry: true })
    expect(moved.carried).toMatchObject({ features: 2 })
    expect(undoLabels()).toHaveLength(steps + 2)
    const m: Rigid = { r: Float64Array.from(moved.applied.rotation), t: Float64Array.from(moved.applied.translation) }
    // The file is a tenth taller: the fit lies on one end of it, or between.
    expect(apart(m, AWAY)).toBeLessThan(0.11)
    const after = await compare()
    expect(Math.abs(after.rms - before.rms)).toBeLessThan(1e-5)

    // The part against the file: an end of it a tenth inside.
    const part = await run<Read>('deviation.measure', { against: 'beside', of: 'part' })
    expect(part.stats.max - part.stats.min).toBeCloseTo(0.1, 2)
    expect(part.areaMm2).toBeGreaterThan(3500)
    expect(part.withinTolerancePct).toBeGreaterThan(50)
    expect(useBeside.getState().painted).toBeNull()
    // Another part: the reading of the last one goes.
    await run('reverse.feature.update', { feature: 'Bracket', set: { extent: { kind: 'distance', from: 0, to: 12.1 } } })
    await run('reverse.build')
    expect((await run<{ deviation: { beside: { readings: object } } }>('session.state')).deviation.beside.readings).toEqual({})
    const taller = await run<Read>('deviation.measure', { against: 'beside', of: 'part' })
    // On the face the fit lies on or off the other: the tenth is made up, or
    // there are two of them.
    expect(Math.abs(taller.stats.max - taller.stats.min - 0.1)).toBeCloseTo(0.1, 2)
    await undo()

    await undo()
    expect(features()).toEqual(told)
    // The scan moved there and back, in single precision: the same to that.
    const back = await compare()
    for (const k of ['mean', 'rms', 'inside', 'outside', 'p50', 'p95']) expect(Math.abs((back[k] as number) - (before[k] as number)), k).toBeLessThan(1e-5)
    await undo()
    expect(useBeside.getState().beside).toBeNull()
    expect(undoLabels()).toHaveLength(steps)

    // A STEP file, the part's own, is as good a reference: where it was
    // modelled, so on the part exactly.
    const { file: step } = await run<{ file: { bytes: Uint8Array } }>('reverse.export.step')
    const { beside } = await run<{ beside: { step: object | null; triangles: number } }>('deviation.open_reference', { bytes: step.bytes, name: 'as-built.step', beside: true })
    expect(beside.step).not.toBeNull()
    const exact = await run<Read>('deviation.measure', { against: 'beside', of: 'part' })
    expect(Math.max(-exact.stats.min, exact.stats.max)).toBeLessThan(1e-4)
  })

  it('is read as it is now in a batch that builds at its end, and stays carried', async () => {
    resetReverse()
    await run('scan.open', { bytes: stlBytes(scanOf(bracketMesh(), identityRigid())), name: 'scan.stl', discard: true })
    const outline = [[0, 0], [60, 0], [60, 14], [18, 14], [18, 40], [0, 40]]
    const lines = outline.map((a, i) => ({ id: i + 1, kind: 'line', a, b: outline[(i + 1) % outline.length], fixed: true }))
    await run('reverse.feature.add', { feature: { kind: 'sketch', name: 'Plan', plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { entities: lines } } })
    await run('reverse.feature.add', { feature: { kind: 'extrude', name: 'Bracket', sketchId: 'Plan', regions: 'all', extent: { kind: 'distance', from: 0, to: 12 }, op: 'new' } })
    await run('deviation.open_reference', { bytes: stlBytes(soupOf(bracketMesh())), name: 'as-built.stl', beside: true })
    const deferred = (name: string, input: object) => runCommand(name, input, undefined, undefined, true)
    const measure = { against: 'beside', of: 'part' }
    await deferred('reverse.feature.update', { feature: 'Bracket', set: { extent: { kind: 'distance', from: 0, to: 12.5 } } })
    expect(((await deferred('deviation.measure', measure)) as Read).stats.max).toBeCloseTo(0.5, 2)
    await deferred('reverse.feature.update', { feature: 'Bracket', set: { extent: { kind: 'distance', from: 0, to: 12 } } })
    await deferred('align.frame', { origin: { point: [12, -7, 5] }, z: { direction: [0.3, -0.2, -1] }, x: { direction: [-0.5, 1, 0.1] }, carry: true })
    const moved = (await deferred('deviation.measure', measure)) as Read
    expect(Math.max(-moved.stats.min, moved.stats.max)).toBeLessThan(1e-3)
  })

  it('says so with nothing modelled', async () => {
    resetReverse()
    await run('deviation.open_reference', { bytes: stlBytes(soupOf(bracketMesh())), name: 'as-built.stl', beside: true })
    expect((await refused('deviation.measure', { against: 'beside', of: 'part' })).message).toMatch(/no part to measure/)
  })
})
