// SPDX-License-Identifier: AGPL-3.0-only
// Surface bodies in the STEP file (reverse.export.step with sheets: true):
// each written as an open shell under its name and in its colour, beside the
// solids, held against the bodies on the way, and read in again by the
// workspace's own import with the areas it was made to.
import { writeFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { refused, run, startHeadless, type Headless } from '../../../tests/commandKit'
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

const add = async (feature: Record<string, unknown>) => {
  const r = (await run<A>('reverse.feature.add', { feature })).result as A
  if (feature.kind !== 'sketch') expect(r.status, r.message).toBe('ok')
}
const circle = (name: string, r: number, axis: string, at = 0) =>
  add({ kind: 'sketch', name, plane: { kind: 'world', axis, offset: 0 }, sketch: { entities: [{ id: 1, kind: 'circle', c: [0, at], r, fixed: true }] } })
const areas = async () =>
  Object.fromEntries((await run<A>('reverse.body.describe', {})).bodies.map((b: A) => [b.name, b.faceList.reduce((n: number, f: A) => n + f.area, 0)])) as Record<string, number>

describe('surface bodies in a STEP file', () => {
  it('are written when asked for, under their names and colours, and read in again', async () => {
    // A tube Ø16 × 20 pierced on one side over its seam, a bent wall 20 + 10
    // by 10, and a block beside them.
    await circle('Ring', 8, 'z')
    await add({ kind: 'sheet', name: 'Tube', sketchId: 'Ring', from: 0, to: 20 })
    await circle('Drill', 2, 'x', 10)
    await add({ kind: 'sheet', name: 'Punch', sketchId: 'Drill', from: 0, to: 20 })
    await add({ kind: 'split', name: 'Pierced', body: 'Tube', tools: ['Punch'], keep: 'largest' })
    await run('reverse.body.set', { body: 'Shell 1', name: 'Tube' })
    await run('reverse.body.set', { body: 'Punch', visible: false })
    await add({ kind: 'sketch', name: 'Angle', plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { entities: [{ id: 1, kind: 'line', a: [30, 0], b: [30, 20], fixed: true }, { id: 2, kind: 'line', a: [30, 20], b: [40, 20], fixed: true }] } })
    await add({ kind: 'sheet', name: 'Bent', sketchId: 'Angle', from: 0, to: 10 })
    await run('reverse.body.set', { body: 'Bent', name: 'Bent wall', color: '#ff8000' })
    const only = await refused('reverse.export.step', { bodies: ['Bent wall'] })
    expect(only.message).toMatch(/Bent wall is a surface body.*sheets: true writes it too/)
    await add({ kind: 'sketch', name: 'Plan', plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { shapes: [{ kind: 'rectangle', id: 1, center: [60, 0], size: [10, 10], fixed: true }] } })
    await add({ kind: 'extrude', name: 'Block', sketchId: 'Plan', regions: 'all', extent: { kind: 'distance', from: 0, to: 10 }, op: 'new' })
    await run('reverse.body.set', { body: 'Solid 1', name: 'Block' })
    const text = (r: A) => new TextDecoder().decode(r.file.bytes)

    // Not asked for, they stay out as before, and are named.
    const solids = await run<A>('reverse.export.step', {})
    expect(solids.bodies.map((b: A) => b.name)).toEqual(['Block'])
    expect(solids.left.map((b: A) => b.name)).toEqual(['Tube', 'Bent wall'])
    expect(solids.status).toMatch(/^1 body as STEP solids.*Left out, surface bodies: Tube, Bent wall — sheets: true writes them too\./)
    expect(text(solids)).not.toMatch(/SHELL_BASED_SURFACE_MODEL/)

    const all = await run<A>('reverse.export.step', { sheets: true, verify: true })
    expect(all.bodies).toMatchObject([{ name: 'Tube', surface: true }, { name: 'Bent wall', surface: true }, { name: 'Block' }])
    expect(all.left).toBeUndefined()
    expect(all.status).toMatch(/^3 bodies as STEP solids and surfaces.*it holds/)
    expect(all.verify, JSON.stringify(all.verify)).toMatchObject({ ok: true, problems: [], parts: 3 })
    expect(all.verify.bodies.map((b: A) => [b.name, b.sheet ?? false, b.faces[1], b.freeEdgeCount])).toEqual([['Tube', true, 1, 0], ['Bent wall', true, 2, 0], ['Block', false, 6, 0]])
    for (const b of all.verify.bodies) expect(b.gap.max).toBeLessThan(1e-6)
    const file = text(all)
    expect(file.match(/SHELL_BASED_SURFACE_MODEL\(/g)).toHaveLength(2)
    expect(file.match(/MANIFOLD_SOLID_BREP\(/g)).toHaveLength(1)
    expect(file).toMatch(/PRODUCT\('Bent wall'/)
    // Orange, in the linear light STEP's reader and writer hold colours in.
    expect(file).toMatch(/COLOUR_RGB\('',1\.?,/)
    if (process.env.RE_STEP_OUT) writeFileSync(process.env.RE_STEP_OUT, file)

    const before = await areas()
    expect(before['Bent wall']).toBeCloseTo(300, 6)
    resetReverse()
    await run('reverse.import.step', { bytes: all.file.bytes, name: 'sheets.step' })
    const after = await areas()
    for (const name of ['Tube', 'Bent wall', 'Block']) expect(after[name], name).toBeCloseTo(before[name], 5)
    const checked = (await run<A>('reverse.body.check', {})).bodies
    expect(checked.filter((b: A) => b.closed)).toHaveLength(1)

    // One read in, alone.
    const again = await run<A>('reverse.export.step', { bodies: ['Bent wall'], sheets: true, verify: true })
    expect(again.verify.ok).toBe(true)
    expect(again.status).toMatch(/^1 body as STEP surfaces/)
  })
})
