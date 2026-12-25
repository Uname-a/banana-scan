// SPDX-License-Identifier: AGPL-3.0-only
// reverse.network.auto as an agent calls it: a can with a domed top laid
// out by itself into a closed network of six patches in one undo step, its
// layout, deviation and continuity in the answer and the network read back
// as any other; its input within what an agent's client lists; and an open
// sheet refused, nothing changed. In the in-process worker, the kernel in
// this thread, the viewport's scan stood in for by the mesh drawn on.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { listCommands } from '../../../src/commands/registry'
import { SCHEMA_BUDGET, schemaWeight } from '../../../src/commands/schema'
import type { Vec3 } from '../../../src/core/types'
import type { SceneManager } from '../../../src/viewer/SceneManager'
import { refused, run, soupOf, startHeadless, stlBytes, undoLabels, type Headless } from '../../../tests/commandKit'
import { createReverseSession, installReverseSession, type ReverseSession } from '../app/reSession'
import { ReClient } from '../core/reClient'
import plugin from '../plugin'
import { useReverse } from '../state/reStore'
import { gridScan, roundedBoxScan } from './networkMeshes'
import { localKernel } from './reLocal'
import { loop, scanOf } from './regionScans'
import { resetReverse } from './reReset'

vi.setConfig({ testTimeout: 300_000 })

const NOISE = 0.01
const can = roundedBoxScan(15, 15, 20, 15, 3, 50, NOISE)
const sheet = gridScan(60, 40, (u, v): Vec3 => [60 * u, 40 * v, 2 * Math.sin(3 * u) * Math.cos(2 * v)], { noise: NOISE })

let shown: { positions: Float32Array; indices: Uint32Array } = can
const scene = { scanPositions: () => shown.positions, scanIndices: () => Uint32Array.from(shown.indices) } as unknown as SceneManager

let headless: Headless
let session: ReverseSession
const stops: (() => void)[] = []

async function open(mesh: { positions: Float32Array; indices: Uint32Array }, name: string) {
  shown = mesh
  await run('scan.open', { bytes: stlBytes(soupOf(mesh)), name, discard: true })
}

beforeAll(async () => {
  plugin.install?.()
  headless = await startHeadless()
  session = createReverseSession({ sceneRef: { current: scene }, kernel: () => new ReClient(localKernel()) })
  stops.push(installReverseSession(session), session.watch())
}, 120_000)
afterAll(() => {
  for (const stop of stops) stop()
  headless.stop()
})
beforeEach(resetReverse)

interface Auto {
  result?: { status: string; message?: string }
  closed?: boolean
  line: string
  patches?: { patch: number; rms: number; max: number }[]
  layout: { creases: number; cuts: number; cells: number; patches: number; regions: { kind: string; action: string; cuts?: number }[]; left?: unknown[] }
  deviation: { rms: number; worstRms: number; worstMax: number; worstPatch: number }
  continuity: { held: string; tangent: number; creases: number; curvature: { g2: number; of: number; worstJump: number; worstShare: number; note: string }; boundaries: { curve: number; angle: number; jump?: number; share?: number; g2?: boolean }[]; corners?: number }
  bodies?: { changed?: { id: number; closed?: boolean; surface?: boolean; faces: number }[]; added?: { closed?: boolean; faces: number }[] }
}

interface Even {
  result?: { status: string; message?: string }
  closed: boolean
  valid: boolean
  layout: { even: string; instead?: string; patchesAsked?: number; handles: number; patches: number }
  follows: { within: { mm: number; pct: number }[] }
  folded: { patches: number; pct: number; worst?: unknown[]; sides: number; elsewhere: { angle: number; scan: number; at: number[] } }
  continuity: { tangent: number }
  warnings?: string[]
}

describe('reverse.network.auto', () => {
  it('lists its input within what an agent’s client takes', () => {
    const c = listCommands().find((x) => x.name === 'reverse.network.auto')!
    expect(c).toBeTruthy()
    const w = schemaWeight(c.input)
    expect(w.bytes).toBeLessThanOrEqual(SCHEMA_BUDGET.bytes)
    expect(w.depth).toBeLessThanOrEqual(SCHEMA_BUDGET.depth)
  })

  it('lays a can out by itself into a closed network of six patches, in one undo step', async () => {
    await open(can, 'can.stl')
    const made = await run<Auto>('reverse.network.auto', { name: 'Can skin' })
    expect(made.result?.status, made.result?.message).toBe('ok')
    expect(made.closed).toBe(true)
    expect(made.layout).toMatchObject({ creases: 8, cuts: 4, cells: 6, patches: 6 })
    expect(made.layout.regions.map((r) => `${r.kind} ${r.action}`).sort()).toEqual(['disk cell', 'disk cell', 'ring cut'])
    expect(made.layout.left).toBeUndefined()
    // The deviation, per patch and in short.
    expect(made.patches?.length).toBe(6)
    for (const p of made.patches!) {
      expect(p.rms).toBeLessThan(2.5 * NOISE)
      expect(p.max).toBeLessThan(0.1)
    }
    expect(made.deviation.worstMax).toBe(Math.max(...made.patches!.map((p) => p.max)))
    expect(made.deviation.rms).toBeLessThan(2 * NOISE)
    // Tangent across the cuts, the rims folded; the curvature's step read
    // across each of the four cuts — G1 asked for, and on a cylinder's
    // sides it is all but continuous anyway.
    expect(made.continuity.held).toBe('g1')
    expect(made.continuity.tangent).toBeLessThan(0.01)
    expect(made.continuity.creases).toBe(8)
    expect(made.continuity.boundaries.length).toBe(4)
    expect(made.continuity.curvature.of).toBe(4)
    for (const b of made.continuity.boundaries) expect(b.jump).toBeLessThan(0.01)
    expect(made.line).toMatch(/closed — a solid/)
    expect(undoLabels().at(-1)).toBe('Agent: lay out patch network “Can skin”')

    // Read back as any network.
    const read = await run<{ status: string; closed: boolean; counts: { patches: number; refused: number } }>('reverse.network.read', { feature: 'Can skin', detail: 'brief' })
    expect(read.status).toBe('ok')
    expect(read.closed).toBe(true)
    expect(read.counts).toMatchObject({ patches: 6, refused: 0 })
  })

  it('holds its limit over the layout too: refused before the build, nothing changed', async () => {
    await open(can, 'can.stl')
    const before = undoLabels().length
    const r = await refused('reverse.network.auto', { name: 'Too slow', limit: 0.01 })
    expect(r.code).toBe('timeout')
    expect(r.message).toMatch(/^The network was still being laid out after 0\.01 s and the layout was stopped/)
    expect(r.message).toMatch(/nothing was changed/)
    expect(useReverse.getState().features).toEqual([])
    expect(undoLabels().length).toBe(before)
    // Time enough: laid out and built, as with no limit.
    const made = await run<Auto>('reverse.network.auto', { limit: 100 })
    expect(made.closed).toBe(true)
    expect(made.layout).toMatchObject({ creases: 8, cells: 6 })
  })

  it('lays an even net over a whole scan: organic, and where the creases would leave a region out', async () => {
    const ring = await scanOf(loop, 0.45, NOISE)
    await open(ring, 'ring.stl')
    const steps = undoLabels().length
    const made = await run<Even>('reverse.network.auto', { mode: 'organic', patches: 80, name: 'Ring' })
    expect(made.result?.status, made.result?.message).toBe('ok')
    expect(made).toMatchObject({ closed: true, valid: true, layout: { even: 'organic', patchesAsked: 80, handles: 1 } })
    expect(made.layout.patches).toBeGreaterThan(50)
    expect(made.follows.within.find((w) => w.mm === 0.1)!.pct).toBeGreaterThan(99)
    expect(made.warnings).toBeUndefined()
    // No patch lies folded over, and the worst angle is where it is said.
    expect(made.folded).toMatchObject({ patches: 0, pct: 0, sides: 0 })
    expect(made.folded.worst).toBeUndefined()
    expect(made.folded.elsewhere.angle).toBe(made.continuity.tangent)
    expect(made.folded.elsewhere.at).toHaveLength(3)
    expect(undoLabels().length).toBe(steps + 1)
    const f = useReverse.getState().features[0]
    expect(f.kind === 'network' && f.region?.laid).toEqual({ even: 'organic', patches: 80 })
    // Laid out by itself: no curve of it to edit; its creases are none.
    expect((await refused('reverse.network.edit', { feature: 'Ring', remove: { curves: [1] } })).message).toMatch(/reverse\.network\.auto/)
    expect((await refused('reverse.network.auto', { mode: 'organic', creases: true })).message).toMatch(/mechanical/)

    // The same scan by its creases, of which it has none.
    resetReverse()
    await open(ring, 'ring.stl')
    const instead = await run<Even>('reverse.network.auto', { patches: 80 })
    expect(instead).toMatchObject({ closed: true, layout: { even: 'mechanical', instead: 'a count of patches was asked' } })
  })

  it('lays an even net that does not sew closed out again in another count', async () => {
    const ring = await scanOf(loop, 0.45, NOISE)
    await open(ring, 'ring.stl')
    const steps = undoLabels().length
    const look = session.checkBody
    let looks = 0
    const spied = vi.spyOn(session, 'checkBody').mockImplementation(async (...a) => {
      const c = await look(...a)
      return c && looks++ === 0 ? { ...c, closed: false } : c
    })
    try {
      const made = await run<Even & { layout: { again?: string } }>('reverse.network.auto', { mode: 'organic', patches: 60 })
      expect(looks).toBe(2)
      expect(made).toMatchObject({ closed: true, valid: true, layout: { patchesAsked: 60 } })
      expect(made.layout.again).toMatch(/the net of \d+ patches did not sew closed/)
      expect(made.layout.patches).toBeGreaterThan(Number(/\d+/.exec(made.layout.again!)![0]))
    } finally {
      spied.mockRestore()
    }
    // One net and one step, however often it was laid out.
    expect(useReverse.getState().features).toHaveLength(1)
    expect(undoLabels().length).toBe(steps + 1)
  })

  it('gives the build what the layout leaves of the limit, and no more', async () => {
    await open(can, 'can.stl')
    const settled = session.settled
    const given: number[] = []
    // The layout done in no time: the build has the whole half second.
    const clock = vi.spyOn(performance, 'now').mockReturnValue(performance.now())
    const wait = vi.spyOn(session, 'settled').mockImplementation((ms, budget) => {
      if (budget) {
        given.push(budget.ms)
        clock.mockRestore()
      }
      return settled(ms, budget)
    })
    try {
      await run('reverse.network.auto', { limit: 0.5 }).catch(() => {})
    } finally {
      clock.mockRestore()
      wait.mockRestore()
    }
    expect(given.length).toBeGreaterThan(0)
    for (const ms of given) expect(ms).toBeCloseTo(500, 6)
  })

  it('refuses an open sheet, saying why, and changes nothing', async () => {
    await open(sheet, 'sheet.stl')
    const before = undoLabels().length
    const r = await refused('reverse.network.auto', {})
    expect(r.message).toMatch(/No region of the scan came out a cell/)
    expect(r.message).toMatch(/rim/)
    expect(undoLabels().length).toBe(before)
  })
})
