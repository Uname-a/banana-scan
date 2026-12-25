// SPDX-License-Identifier: AGPL-3.0-only
// A shell with walls of their own (core/kernelShellWalls.ts), through the
// commands: a thicker floor and side, a thinner floor, a boss of its own
// round a bore, each by the volume it has to leave; a wall by a parameter,
// undone; a project's round trip and STEP; and the faces named where two
// walls have no edge to meet at.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { refused, run, startHeadless, type Headless } from '../../../tests/commandKit'
import { applyReversePart, collectReversePart, validateReversePart } from '../app/projectSection'
import { createReverseSession, installReverseSession, type ReverseSession } from '../app/reSession'
import { ReClient } from '../core/reClient'
import plugin from '../plugin'
import { localKernel } from './reLocal'
import { resetReverse } from './reReset'

vi.setConfig({ testTimeout: 120_000 })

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

const tried = async (feature: Record<string, unknown>) => (await run<A>('reverse.feature.add', { feature })).result as A
const add = async (feature: Record<string, unknown>) => {
  const r = await tried(feature)
  if (feature.kind !== 'sketch') expect(r.status, r.message).toBe('ok')
  return r
}
const volume = async () => {
  const c = await run<A>('reverse.body.check')
  for (const b of c.bodies) expect(b, JSON.stringify(b)).toMatchObject({ closed: true })
  return c.bodies.reduce((n: number, b: A) => n + b.volume, 0) as number
}
const at = (x: number, y: number, z: number) => ({ near: { at: [x, y, z], radius: 0.5 } })
const [TOP, FLOOR, SIDE] = [at(30, 20, 30), at(30, 20, 0), at(60, 20, 15)]

/** A 60 × 40 × 30 block, bored down its middle or not. */
async function block(bore = 0) {
  await add({ kind: 'sketch', name: 'Base', plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { shapes: [{ kind: 'rectangle', from: [0, 0], to: [60, 40] }], entities: bore > 0 ? [{ id: 1, kind: 'circle', c: [30, 20], r: bore }] : [] } })
  await add({ kind: 'extrude', name: 'Block', sketchId: 'Base', extent: { kind: 'distance', from: 0, to: 30 }, op: 'new', regions: 'largest' })
}

describe('a shell with several walls', () => {
  it('leaves each its own, by a parameter, undone, saved and written to STEP', async () => {
    await block()
    await run('reverse.parameter.add', { name: 'base', expression: '5' })
    await add({ kind: 'shell', name: 'Hollow', body: 'Block', faces: [TOP], thickness: 2, walls: [{ faces: [FLOOR], thickness: 5 }, { faces: [SIDE], thickness: 4 }], exprs: { 'walls.0.thickness': 'base' } })
    expect(await volume()).toBeCloseTo(72000 - 54 * 36 * 25, 4)
    await run('reverse.parameter.set', { parameter: 'base', expression: '6' })
    expect(await volume()).toBeCloseTo(72000 - 54 * 36 * 24, 4)
    await run('history.undo')
    expect(await volume()).toBeCloseTo(72000 - 54 * 36 * 25, 4)
    expect((await run<A>('reverse.export.step', { verify: true })).verify).toMatchObject({ ok: true })
    const part = JSON.parse(JSON.stringify(collectReversePart()!))
    resetReverse()
    validateReversePart(part)
    applyReversePart(part)
    await run('reverse.build')
    expect(await volume()).toBeCloseTo(72000 - 54 * 36 * 25, 4)
    // Thinner than the rest, and back to one wall.
    await run('reverse.feature.update', { feature: 'Hollow', set: { walls: [{ faces: [FLOOR], thickness: 1 }] } })
    expect(await volume()).toBeCloseTo(72000 - 56 * 36 * 29, 4)
    await run('reverse.feature.update', { feature: 'Hollow', set: { walls: [] } })
    expect(await volume()).toBeCloseTo(72000 - 56 * 36 * 28, 4)
  })

  it('keeps a parameter with the wall it is of when the list is given anew', async () => {
    await block()
    await run('reverse.parameter.add', { name: 'base', expression: '5' })
    const floor = { faces: [FLOOR], thickness: 5 }
    const side = { faces: [SIDE], thickness: 4 }
    await add({ kind: 'shell', name: 'Hollow', body: 'Block', faces: [TOP], thickness: 2, walls: [floor, side], exprs: { 'walls.0.thickness': 'base' } })
    const set = async (walls: unknown[], base: string) => {
      await run('reverse.feature.update', { feature: 'Hollow', set: { walls } })
      await run('reverse.parameter.set', { parameter: 'base', expression: base })
      return volume()
    }
    // The floor second now: 7 by the parameter, the side 4 as given.
    expect(await set([side, floor], '7')).toBeCloseTo(72000 - 54 * 36 * 23, 4)
    // The side alone: the parameter was the floor's, and goes with it.
    expect(await set([side], '9')).toBeCloseTo(72000 - 54 * 36 * 28, 4)
  })

  it('gives a bore the wall round it, and a closed body its own', async () => {
    await block(5)
    await add({ kind: 'shell', name: 'Hollow', body: 'Block', faces: [TOP], thickness: 2, walls: [{ faces: [{ kind: 'cylinder' }], thickness: 3 }] })
    expect(await volume()).toBeCloseTo((2400 - 25 * Math.PI) * 30 - (56 * 36 - 64 * Math.PI) * 28, 3)
  })

  it('names the faces where two walls have no edge to meet at', async () => {
    await block()
    await add({ kind: 'fillet', name: 'Round', body: 'Block', edges: [{ near: { at: [60, 0, 15], radius: 1 } }], radius: 6 })
    const r = await tried({ kind: 'shell', name: 'Hollow', body: 'Block', faces: [TOP], thickness: 2, walls: [{ faces: [{ near: { at: [60, 23, 15], radius: 1 } }], thickness: 4 }] })
    expect(r.status).toBe('failed')
    expect(r.message).toMatch(/^The wall of 4\.00 mm under .* does not meet the 2\.00 mm beside it: .*(R|Ø|cylinder).* run on smoothly from there, .* Give those faces the same wall — or shell first and round after\.$/)
    // With all that runs on smoothly, it does.
    const twice = await refused('reverse.feature.add', { feature: { kind: 'shell', body: 'Block', faces: [TOP], thickness: 2, walls: [{ faces: [TOP], thickness: 4 }] } })
    expect(twice.message).toMatch(/a face is picked twice/)
  })
})
