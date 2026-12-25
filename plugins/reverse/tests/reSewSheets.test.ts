// SPDX-License-Identifier: AGPL-3.0-only
// Sheets offset along their normal (core/kernelOffsetSheet.ts), and sewn
// within a tolerance and into a solid (Builder.sewSheets,
// core/kernelSew.ts), through the commands: a rectangular tube of walls and
// two lids, the top one a known gap off, its volume, its widest gap and its
// open edges worked out by hand; what does not meet refused with how far off
// it is; and a join asked for as before answered as before.
// On a 40 mm box scanned in the in-process worker, the kernel in this thread.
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

interface Sewn { joined: string[]; tolerance: number; widestGap: number; faces: number; solid: boolean; closed: boolean; openEdges: number; openLength: number; open?: { length: number; line: number[][] }[] }
interface Result { status: string; message?: string; warning?: string; sewn?: Sewn }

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
/** Walls round 20 by 10, 10 tall. */
const walls = async () => {
  await add({ kind: 'sketch', name: 'Plan', plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { shapes: [{ kind: 'rectangle', id: 1, from: [0, 0], to: [20, 10], fixed: true }] } })
  await add({ kind: 'sheet', name: 'Walls', sketchId: 'Plan', from: 0, to: 10 })
}
/** A flat lid over them at height z. */
const lid = async (name: string, z: number) => {
  await add({ kind: 'sketch', name: `${name} line`, plane: { kind: 'world', axis: 'x', offset: 0 }, sketch: { entities: [{ id: 1, kind: 'line', a: [0, z], b: [10, z], fixed: true }] } })
  await add({ kind: 'sheet', name, sketchId: `${name} line`, from: 0, to: 20 })
}
const bodies = () => useReverse.getState().bodies

describe('sheets sewn within a tolerance, and into a solid', () => {
  it('sews a lid 0.2 mm off, says so, and leaves the bottom open', async () => {
    await walls()
    await lid('Top', 10.2)
    const near = await tried({ kind: 'boolean', name: 'Sewn', op: 'join', body: 'Walls', tool: 'Top' })
    expect(near.status).toBe('failed')
    expect(near.message).toMatch(/sewn within 0\.05 mm they stay 2 sheets apart.*or give a wider tolerance.* 0\.20 mm off each other at the nearest/)
    await run('history.undo', {})
    const r = await add({ kind: 'boolean', name: 'Sewn', op: 'join', body: 'Walls', tool: 'Top', tolerance: 0.3 })
    expect(r.sewn).toMatchObject({ joined: ['Walls', 'Top'], tolerance: 0.3, faces: 5, solid: false, closed: false, openEdges: 4, openLength: 60 })
    expect(r.sewn!.widestGap).toBeCloseTo(0.2, 3)
    expect(r.sewn!.open).toHaveLength(4)
    expect(bodies()).toHaveLength(1)
    expect(bodies()[0].surface).toBe(true)
  })

  it('makes a solid where they close, of the volume they hold, which a later feature works on', async () => {
    await walls()
    await lid('Top', 10)
    await lid('Bottom', 0)
    const r = await add({ kind: 'boolean', name: 'Block', op: 'join', body: 'Walls', tool: ['Top', 'Bottom'], solid: true })
    expect(r.sewn).toMatchObject({ faces: 6, solid: true, closed: true, openEdges: 0, openLength: 0, widestGap: 0 })
    expect(r.sewn!.open).toBeUndefined()
    expect(r.warning).toBeUndefined()
    expect(bodies()).toHaveLength(1)
    expect(bodies()[0].surface ?? false).toBe(false)
    expect(bodies()[0].closed).toBe(true)
    expect(bodies()[0].volume).toBeCloseTo(2000, 6)
    const { check } = { check: await run<{ bodies: { valid: boolean; roundTrip: { ok: boolean } }[] }>('reverse.body.check', { body: bodies()[0].id, roundTrip: true }) }
    expect(JSON.stringify(check)).toMatch(/"valid":true/)
    await add({ kind: 'shell', body: bodies()[0].id, faces: [{ where: { near: { at: [10, 5, 10], radius: 0.1 } } }], thickness: 1 })
    expect(bodies()[0].volume).toBeCloseTo(2000 - 18 * 8 * 9, 3)
    // Kept by a project, and undone to three sheets.
    const saved = JSON.parse(JSON.stringify(collectReversePart()))
    await run('history.undo', {})
    await run('history.undo', {})
    expect(bodies().filter((b) => b.surface)).toHaveLength(3)
    resetReverse()
    applyReversePart(saved)
    await run('reverse.build', {})
    expect(bodies()[0].volume).toBeCloseTo(2000 - 18 * 8 * 9, 3)
  })

  it('closes a solid over a gap by the tolerance, its STEP reading back', async () => {
    await walls()
    await lid('Top', 10.08)
    await lid('Bottom', 0)
    const r = await add({ kind: 'boolean', name: 'Block', op: 'join', body: 'Walls', tool: ['Top', 'Bottom'], tolerance: 0.1, solid: true })
    expect(r.sewn).toMatchObject({ solid: true, closed: true })
    expect(r.sewn!.widestGap).toBeCloseTo(0.08, 3)
    expect(bodies()[0].volume).toBeGreaterThan(1995)
    expect(bodies()[0].volume).toBeLessThan(2020)
  })

  it('leaves a sheet, warned, where a side is missing, and takes solid off again', async () => {
    await walls()
    await lid('Top', 10)
    const r = await add({ kind: 'boolean', name: 'Open', op: 'join', body: 'Walls', tool: 'Top', solid: true })
    expect(r.sewn).toMatchObject({ solid: false, closed: false, openEdges: 4 })
    expect(r.warning).toMatch(/do not close, so this is a sheet, no solid: 4 open edges, 60\.00 mm in all/)
    const again = (await run<{ result: Result }>('reverse.feature.update', { feature: 'Open', set: { solid: null } })).result
    expect(again.warning).toBeUndefined()
    expect(again.sewn).toMatchObject({ tolerance: 0.001, widestGap: 0 })
  })

  it('refuses them for solids and for a cut', async () => {
    await walls()
    await add({ kind: 'extrude', name: 'Raw', sketchId: 'Plan', regions: 'all', extent: { kind: 'distance', from: 20, to: 30 }, op: 'new' })
    await add({ kind: 'extrude', name: 'Raw 2', sketchId: 'Plan', regions: 'all', extent: { kind: 'distance', from: 25, to: 35 }, op: 'new' })
    expect((await tried({ kind: 'boolean', op: 'join', body: 'Raw', tool: 'Raw 2', solid: true })).message).toMatch(/tolerance and solid are for sheets sewn together/)
    await run('history.undo', {})
    expect((await refused('reverse.feature.add', { feature: { kind: 'boolean', op: 'cut', body: 'Walls', tool: 'Raw', tolerance: 0.1 } })).message).toMatch(/op "join"/)
    expect((await refused('reverse.feature.add', { feature: { kind: 'boolean', op: 'join', body: 'Walls', tool: 'Raw', tolerance: 5 } })).code).toBe('invalid_input')
  })
})

describe('a sheet offset', () => {
  /** A half pipe of radius 10 about z, 20 long. */
  const pipe = async () => {
    await add({ kind: 'sketch', name: 'Arc', plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { entities: [{ id: 1, kind: 'arc', c: [0, 0], r: 10, start: 0, sweep: Math.PI, fixed: true }] } })
    await add({ kind: 'sheet', name: 'Pipe', sketchId: 'Arc', from: 0, to: 20 })
  }
  const area = async (body: string | number) => (await run<{ bodies: { faceList: { area: number }[] }[] }>('reverse.body.describe', { body })).bodies[0].faceList.reduce((n, f) => n + f.area, 0)
  /** The body an offset beside its sheet made. */
  const skin = () => bodies()[bodies().length - 1].id

  it('goes along its normal or against it, the first sheet kept beside it or replaced', async () => {
    await pipe()
    expect(await area('Pipe')).toBeCloseTo(Math.PI * 10 * 20, 0)
    const radii: number[] = []
    for (const distance of [2, -2]) {
      const r = await add({ kind: 'offsetBody', name: 'Skin', body: 'Pipe', distance, keep: true })
      expect(r.warning).toBeUndefined()
      expect(bodies()).toHaveLength(2)
      expect(bodies().every((b) => b.surface)).toBe(true)
      radii.push((await area(skin())) / (Math.PI * 20))
      await run('history.undo', {})
    }
    expect(radii.map((r) => Math.round(r * 1e3) / 1e3).sort((a, b) => a - b)).toEqual([8, 12])
    await add({ kind: 'offsetBody', name: 'Skin', body: 'Pipe', distance: 2, keep: false })
    expect(bodies()).toHaveLength(1)
    expect(bodies()[0].surface).toBe(true)
    expect((await area(bodies()[0].id)) / (Math.PI * 20)).toBeCloseTo(radii[0], 3)
  })

  it('takes a sheet of several faces with corners, both ways', async () => {
    await walls()
    // Round the outside the corners come out rounded: 60 mm of wall and a
    // circle's worth of round. Inside they meet: 60 less 8.
    const sizes: number[] = []
    for (const distance of [1, -1]) {
      await add({ kind: 'offsetBody', name: 'Skin', body: 'Walls', distance, keep: true })
      sizes.push((await area(skin())) / 10)
      await run('history.undo', {})
    }
    sizes.sort((a, b) => a - b)
    expect(sizes[0]).toBeCloseTo(52, 1)
    expect(sizes[1]).toBeGreaterThan(66)
    expect(sizes[1]).toBeLessThan(68.01)
  })

  it('refuses one that folds, with the most it takes', async () => {
    await pipe()
    const said: string[] = []
    for (const distance of [11, -11]) {
      const r = await tried({ kind: 'offsetBody', body: 'Pipe', distance, keep: true })
      if (r.status !== 'ok') said.push(r.message ?? '')
      await run('history.undo', {})
    }
    expect(said).toHaveLength(1)
    expect(said[0]).toMatch(/does not offset .* It offsets .* by up to (9\.\d+|10(\.0+)?) mm/)
  })
})
