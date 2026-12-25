// SPDX-License-Identifier: AGPL-3.0-only
// Whether a network's body is the whole part, and never read as it where it
// is not: a thin pin and a blind hole kept by an even layout that tries them
// again finer; a body without them told, in the command's answer, the
// feature's row and the box's line, by both the scan's distance from the
// body and the body's from the scan; a scan of half a ball closed with a
// flat floor, said to be made up; the limits by the part's size. And a net
// that stands never lost for one tried in its place: put back where the
// other fails, an even net made where the creases' layout is out of time.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Vec3 } from '../../../src/core/types'
import { ScanPaths } from '../../../src/core/geometry/scanPath'
import type { SceneManager } from '../../../src/viewer/SceneManager'
import { refused, run, soupOf, startHeadless, stlBytes, undoLabels, type Headless } from '../../../tests/commandKit'
import { createReverseSession, installReverseSession, type ReverseSession } from '../app/reSession'
import { bodyCheck, bodyWords, isWholePart, offLimit } from '../core/bodyCheck'
import { type EvenPiece, evenPiece } from '../core/evenPiece'
import type { NetworkReport } from '../core/networkBody'
import { ReClient } from '../core/reClient'
import { TimeUp } from '../core/timeLimit'
import plugin from '../plugin'
import { emptyNetworkDraft, removeReportedPatch } from '../state/reNetworkDraft'
import { useReverse } from '../state/reStore'
import { besidesCheck } from '../ui/featureFields'
import { networkStatus, networkWarnings } from '../ui/NetworkEditor'
import { gridScan, roundedBoxScan } from './networkMeshes'
import { loop, scanOf, type Scan, type Sdf } from './regionScans'
import { localKernel } from './reLocal'
import { resetReverse } from './reReset'

vi.setConfig({ testTimeout: 300_000 })

const creases = vi.hoisted(() => ({ outOfTime: false, given: [] as number[] }))
vi.mock('../core/networkAuto', async (original) => {
  const real = await original<typeof import('../core/networkAuto')>()
  return { ...real, autoLayout: (...a: Parameters<typeof real.autoLayout>) => {
    if (creases.outOfTime) throw new TimeUp(1000)
    return real.autoLayout(...a)
  } }
})

const NOISE = 0.01
const box = (a: number, b: number, c: number, z = 0): Sdf => ([x, y, w]) => {
  const q = [Math.abs(x) - a, Math.abs(y) - b, Math.abs(w - z) - c]
  return Math.min(Math.max(...q), 0) + Math.hypot(...q.map((v) => Math.max(v, 0)))
}
const pinAt = (r: number, x: number, y: number, z0: number, z1: number): Sdf => ([a, b, c]) => Math.max(Math.hypot(a - x, b - y) - r, z0 - c, c - z1)
const PIN = 0.5
const plate = box(10, 10, 2, -4)
/** A plate with a pin of 1 mm standing 8 mm out of it, and a block with a
 *  hole of 1 mm drilled 9 mm into it. */
const pinned: Sdf = (p) => Math.min(plate(p), pinAt(PIN, 0, 0, -4, 6)(p))
const drilled: Sdf = (p) => Math.max(box(10, 10, 6)(p), -pinAt(PIN, 2, 1, -3, 12)(p))
const scanned = (sdf: Sdf) => scanOf(sdf, 0.3, NOISE, [-11, -11, -7], [11, 11, 7])

const pieceOf = (m: Scan) => evenPiece(new ScanPaths(m.positions, m.indices), { even: 'mechanical' }) as EvenPiece
const NO_NET = { grids: [], side: 9, meets: [], sides: [] }

let shown: { positions: Float32Array; indices: Uint32Array }
const scene = { scanPositions: () => shown.positions, scanIndices: () => Uint32Array.from(shown.indices) } as unknown as SceneManager
let headless: Headless
let session: ReverseSession
const stops: (() => void)[] = []
async function open(m: Scan) {
  shown = { positions: Float32Array.from(m.positions), indices: Uint32Array.from(m.indices) }
  await run('scan.open', { bytes: stlBytes(soupOf(shown)), name: 'part.stl', discard: true })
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
beforeEach(() => {
  resetReverse()
  creases.outOfTime = false
})

interface Auto {
  result: { status: string; warning?: string }
  closed: boolean
  complete?: boolean
  line: string
  layout: { even?: string; instead?: string; kept?: string; patches: number; filledPct?: number }
  follows: { max: number; limit: number; missed: { places: number; pct: number; worst?: { at: Vec3; off: number }[] }; bodyToScan: { max: number } }
  warnings?: string[]
}

describe('a body beside its scan', () => {
  it('has a thin pin and a blind hole: what the layout dropped is laid out again finer', async () => {
    for (const [sdf, asked] of [[pinned, {}], [drilled, { patches: 60 }]] as const) {
      resetReverse()
      await open(await scanned(sdf))
      const made = await run<Auto>('reverse.network.auto', asked)
      expect(made).toMatchObject({ closed: true, complete: true, layout: { even: 'mechanical' }, follows: { missed: { places: 0 } } })
      expect(made.follows.max).toBeLessThanOrEqual(made.follows.limit)
      expect(made.line).toMatch(/closed — a solid/)
    }
  })

  it('is never the whole part without its pin: said with the place, both ways, in the line too', async () => {
    const m = await scanned(pinned)
    const p = pieceOf(m)
    const c = bodyCheck(p.mesh, m, await scanned(plate), NO_NET)
    expect(isWholePart(c)).toBe(false)
    expect(c.max).toBeCloseTo(8, 0)
    // Under the pin the scan has no plate, half a millimetre round.
    expect(c.back.max).toBeLessThan(PIN + 0.1)
    expect(c.missed).toMatchObject({ places: 1, worst: [{ at: [expect.closeTo(0, -0.5), expect.closeTo(0, -0.5), expect.closeTo(6, 0)] }] })
    const words = bodyWords(c, 60)
    expect(words[0]).toMatch(/^This is not the whole part: .*1 place, .* the furthest [\d.]+ mm, near \(/)
    const report = { patches: [], cells: [], unfilled: [], curves: [], corners: [], closed: true, worstAngle: 0, worstGap: 0, check: c } as unknown as NetworkReport
    const full = { ...report, patches: [{}] } as unknown as NetworkReport
    expect(networkStatus(full, { curves: [] } as never)).toMatch(/closed, but not the part as scanned$/)
    expect(networkWarnings(full, 'in')[0]).toMatch(/0\.3\d* in/)
    // Said once in the box, with what else the build says left.
    expect(besidesCheck({ network: full }, undefined)).toBe('')
    expect(besidesCheck({ network: full }, ['Not sewn.', ...bodyWords(c, 1), 'A step.'].join(' '))).toBe('Not sewn. A step.')
    // The other way: a body with a pin the scan has not.
    const plain = await scanned(plate)
    const more = bodyCheck(pieceOf(plain).mesh, plain, m, NO_NET)
    expect(more.max).toBeLessThan(PIN + 0.1)
    expect(more.back.max).toBeCloseTo(8, 0)
    expect(isWholePart(more)).toBe(false)
    expect(bodyWords(more, 60).join(' ')).toMatch(/stands up to (8|7\.9\d*|8\.0\d*) mm off the scan, near/)
  })

  it('is told by its size: a tenth of a millimetre is much of 2 mm and little of 2 m', () => {
    const of = (size: number, edge: number) => offLimit({ min: [0, 0, 0], max: [size, size, size], edge })
    expect(of(2, 0.01)).toBeCloseTo(0.0173, 3)
    expect(of(20, 0.2)).toBeCloseTo(0.2, 6)
    expect(of(100, 0.3)).toBe(0.5)
    expect(of(2000, 4)).toBe(4)
  })

  it('says a scan seen from above only is closed over, made up', async () => {
    const ball = await scanOf(([x, y, z]) => Math.hypot(x, y, z) - 10, 0.5, NOISE, [-11, -11, -11], [11, 11, 11])
    const top: number[] = []
    for (let i = 0; i < ball.indices.length; i += 3) if ([0, 1, 2].every((k) => ball.positions[ball.indices[i + k] * 3 + 2] > 0)) top.push(...ball.indices.subarray(i, i + 3))
    await open({ positions: ball.positions, indices: Uint32Array.from(top) })
    const made = await run<Auto>('reverse.network.auto', { patches: 40, name: 'Half' })
    expect(made).toMatchObject({ closed: true, complete: false, layout: { filledPct: expect.closeTo(33, -1) } })
    expect(made.warnings!.join(' ')).toMatch(/3\d(\.\d)? % of the body closes over what the scan does not show, flat: made up/)
    expect(made.line).toMatch(/closed, but not the part as scanned/)
    // The feature's row and box say it, and a later reading.
    expect(made.result.warning).toMatch(/made up/)
    const read = await run<Auto>('reverse.network.read', { feature: 'Half', detail: 'brief' })
    expect(read).toMatchObject({ closed: true, complete: false, warnings: made.warnings })
  })
})

describe('a network that stands', () => {
  it('is put back where the net tried in its place fails', async () => {
    await open(await scanOf(loop, 0.45, NOISE))
    const steps = undoLabels().length
    const look = session.checkBody
    const settled = session.settled
    let looks = 0
    const failed = new Set<number>()
    const checked = vi.spyOn(session, 'checkBody').mockImplementation(async (...a) => {
      const c = await look(...a)
      looks++
      return c && { ...c, closed: false }
    })
    const waited = vi.spyOn(session, 'settled').mockImplementation(async (...a) => {
      await settled(...a)
      const f = useReverse.getState().features[0]
      if (looks > 0 && f?.kind === 'network' && f.region?.laid && 'even' in f.region.laid && f.region.laid.patches !== undefined && !failed.has(f.region.laid.patches)) {
        failed.add(f.region.laid.patches)
        useReverse.getState().setSuppressed([f.id], true)
        throw new Error('stopped')
      }
    })
    try {
      const made = await run<Auto>('reverse.network.auto', { mode: 'organic' })
      expect(failed.size).toBe(2)
      expect(made.result.status).toBe('ok')
      expect(made).toMatchObject({ closed: false, complete: false })
      expect(made.warnings![0]).toMatch(/did not sew the body closed/)
    } finally {
      checked.mockRestore()
      waited.mockRestore()
    }
    const { features } = useReverse.getState()
    expect(features).toHaveLength(1)
    expect(features[0]).toMatchObject({ region: { laid: { even: 'organic' } } })
    expect(features[0].suppressed).toBeFalsy()
    expect(undoLabels().length).toBe(steps + 1)
  })

  it('is an even one where the layout by the creases is out of its time', async () => {
    const can = roundedBoxScan(15, 15, 20, 15, 3, 50, NOISE)
    await open(can)
    creases.outOfTime = true
    const made = await run<Auto>('reverse.network.auto', { limit: 200 })
    expect(made).toMatchObject({ closed: true, complete: true, layout: { even: 'mechanical', instead: 'by the creases it was still being laid out after 100 s' } })
    // With none allowed in its place, refused as before.
    resetReverse()
    await open(can)
    expect((await refused('reverse.network.auto', { limit: 200, fallback: false })).code).toBe('timeout')
  })

  it('is refused a count of patches where no even net is made', async () => {
    const sheet = gridScan(60, 40, (u, v): Vec3 => [60 * u, 40 * v, 2 * Math.sin(3 * u) * Math.cos(2 * v)], { noise: NOISE })
    await open(sheet)
    for (const no of [{ fallback: false }, { creases: false }, {}]) expect((await refused('reverse.network.auto', { patches: 60, ...no })).message).toMatch(/patches is a count for an even net/)
    expect(useReverse.getState().features).toEqual([])
  })

  it('keeps every patch of a net laid out by itself: none goes alone', () => {
    const d = { ...emptyNetworkDraft(), region: { seed: [0, 0, 0] as Vec3, planes: [], sink: 0, laid: { even: 'organic' as const } } }
    const report = { patches: [{ sides: [[1]] }, { sides: [[1]] }], cells: [{ patches: [0, 1] }] } as unknown as NetworkReport
    expect(removeReportedPatch(d, report, 0)).toBe(d)
  })
})
