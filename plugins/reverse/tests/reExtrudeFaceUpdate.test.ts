// SPDX-License-Identifier: AGPL-3.0-only
// An extrude pulled from a body's face, changed through the commands: it
// has no sketch of its own (its sketchId is 0), and reverse.feature.update
// must not look for one — it made the change, then refused with "There is
// no feature 0." On a 40 mm box scanned in the in-process worker, the
// kernel in this thread.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { boxMesh } from '../../../tests/helpers'
import { refused, run, startHeadless, stlBytes, undoLabels, type Headless } from '../../../tests/commandKit'
import { createReverseSession, installReverseSession, type ReverseSession } from '../app/reSession'
import { ReClient } from '../core/reClient'
import { useReverse } from '../state/reStore'
import { localKernel } from './reLocal'
import plugin from '../plugin'
import { resetReverse } from './reReset'

vi.setConfig({ testTimeout: 180_000 })

interface Brief { result: { status: string; message?: string } | null }
interface Described { bodies: { volume: number; faceList: { index: number; kind: string; centroid?: number[] }[] }[] }

let headless: Headless
let session: ReverseSession
const stops: (() => void)[] = []

beforeAll(async () => {
  plugin.install?.()
  headless = await startHeadless()
  session = createReverseSession({ sceneRef: { current: null }, kernel: () => new ReClient(localKernel()) })
  stops.push(installReverseSession(session), session.watch())
  await run('scan.open', { bytes: stlBytes(boxMesh(40, 40)), name: 'box.stl', discard: true })
  resetReverse()
}, 120_000)
afterAll(() => {
  for (const stop of stops) stop()
  headless.stop()
})

const volume = async () => (await run<Described>('reverse.body.describe', { body: 'Block' })).bodies[0].volume

describe('an extrude pulled from a face, updated', () => {
  it('takes another length, name and region pick as any extrude does', async () => {
    const square = [[0, 0], [10, 0], [10, 10], [0, 10]]
    await run('reverse.feature.add', { feature: { kind: 'sketch', name: 'Square', plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { entities: square.map((a, i) => ({ id: i + 1, kind: 'line', a, b: square[(i + 1) % 4], fixed: true })) } } })
    await run('reverse.feature.add', { feature: { kind: 'extrude', name: 'Block', sketchId: 'Square', extent: { kind: 'distance', from: 0, to: 10 }, op: 'new' } })
    await run('reverse.feature.add', { feature: { kind: 'extrude', name: 'Pull', face: { body: 'Block', face: { near: { at: [5, 5, 10], radius: 1 } } }, extent: { kind: 'distance', from: 0, to: 2 }, op: 'join' } })
    expect(await volume()).toBeCloseTo(1200, 4)

    const longer = await run<Brief>('reverse.feature.update', { feature: 'Pull', set: { extent: { kind: 'distance', from: 0, to: 5 } } })
    expect(longer.result?.status, longer.result?.message).toBe('ok')
    expect(await volume()).toBeCloseTo(1500, 4)
    await run('reverse.feature.update', { feature: 'Pull', set: { name: 'Pulled on' } })
    expect(useReverse.getState().features.at(-1)!.name).toBe('Pulled on')

    // It has no regions: said, and nothing of the edit taken.
    const before = undoLabels().length
    const r = await refused('reverse.feature.update', { feature: 'Pulled on', set: { regions: 'largest', extent: { kind: 'distance', from: 0, to: 9 } } })
    expect(r.message).toMatch(/pulled from a body’s face, which has no regions/)
    expect(undoLabels().length).toBe(before)
    expect(await volume()).toBeCloseTo(1500, 4)

    // An extrude of a sketch still answers for its regions.
    const block = await run<Brief>('reverse.feature.update', { feature: 'Block', set: { regions: 'largest', extent: { kind: 'distance', from: 0, to: 9 } } })
    expect(block.result?.status, block.result?.message).toBe('ok')
    expect(await volume()).toBeCloseTo(1400, 4)
  })
})
