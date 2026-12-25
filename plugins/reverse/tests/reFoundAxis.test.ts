// SPDX-License-Identifier: AGPL-3.0-only
// Features standing on a line read off the scan: a ring turned about the axis
// a cylinder's surface is turned about, built again about the new axis once
// that surface is fitted anew — and which elements a feature is known to
// stand on at all. The kernel runs in this thread, as in reCommands.test.ts.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
// The plugin first: the command modules load in its order.
import plugin from '../plugin'
import { useStore } from '../../../src/state/store'
import type { LineFit, Vec3 } from '../../../src/core/types'
import { addScaled, dot, len, sub } from '../../../src/core/vec'
import { run, startHeadless, stlBytes, type Headless } from '../../../tests/commandKit'
import { sheets, soup, turnedSheet } from '../../../tests/regionKit'
import { createReverseSession, installReverseSession, type ReverseSession } from '../app/reSession'
import { elementsNamed } from '../core/elementRefs'
import type { Feature } from '../core/features'
import { ReClient } from '../core/reClient'
import { useReverse } from '../state/reStore'
import { localKernel } from './reLocal'
import { resetReverse } from './reReset'

vi.setConfig({ testTimeout: 180_000 })

let headless: Headless
let session: ReverseSession
const stops: (() => void)[] = []

beforeAll(async () => {
  plugin.install?.()
  headless = await startHeadless()
  session = createReverseSession({ sceneRef: { current: null }, kernel: () => new ReClient(localKernel()) })
  stops.push(installReverseSession(session), session.watch())
  resetReverse()
}, 120_000)
afterAll(() => {
  for (const stop of stops) stop()
  headless.stop()
})

const post = turnedSheet((t) => [20, 30 * t], 120)
const far = (s: number, t: number): Vec3 => {
  const [x, y, z] = post(s, t)
  return [x + 60, y, z]
}

describe('a feature on a line read off the scan', () => {
  it('is built again when the surface under the line is fitted anew', async () => {
    const part = sheets([{ at: post, across: 60, along: 45 }, { at: far, across: 60, along: 45 }], 0.05, 5)
    await run('scan.open', { bytes: stlBytes(soup(part)), name: 'posts.stl', discard: true })
    const under = async (min: Vec3, max: Vec3) => (await run<{ vertices: number[] }>('scan.query', { box: { min, max }, limit: 20_000 })).vertices
    const [near, away] = [await under([-30, -30, -5], [25, 30, 35]), await under([40, -30, -5], [90, 30, 35])]
    const { element: cylinder } = await run<{ element: { id: number } }>('element.fit_marked', { kind: 'cylinder', vertices: near })
    const { element: axis } = await run<{ element: { id: number; name: string } }>('element.construct', { kind: 'line', method: 'line-turned-axis', refs: [cylinder.id] })

    await run('reverse.feature.add', {
      feature: {
        // On the ZX plane, u along Z and v along X: 10 × 20 mm, 100 mm out.
        kind: 'sketch',
        name: 'Ring',
        plane: { kind: 'world', axis: 'y' },
        sketch: {
          entities: [
            { id: 1, kind: 'line', a: [0, 100], b: [0, 110] },
            { id: 2, kind: 'line', a: [0, 110], b: [20, 110] },
            { id: 3, kind: 'line', a: [20, 110], b: [20, 100] },
            { id: 4, kind: 'line', a: [20, 100], b: [0, 100] },
          ],
          constraints: [],
        },
      },
    })
    const revolve = await run<{ result: { status: string; message?: string } }>('reverse.feature.add', { feature: { kind: 'revolve', sketchId: 'Ring', axis: { kind: 'element', id: axis.id }, op: 'new' } })
    expect(revolve.result).toMatchObject({ status: 'ok' })
    /** How far the ring's radius is from the sketch's distance to the line,
     *  mm: by its volume, which is the area of the sketch (200 mm²) times the
     *  way the sketch's middle goes round (Pappus). */
    const offLine = async () => {
      const { bodies } = await run<{ bodies: { volume: number }[] }>('reverse.body.describe', { body: useReverse.getState().bodies[0].id, edges: false })
      const { center, dir } = line()
      const w = sub([105, 0, 10], center)
      return Math.abs(bodies[0].volume / (2 * Math.PI * 200) - len(addScaled(w, dir, -dot(w, dir))))
    }
    const line = () => useStore.getState().elements.find((e) => e.id === axis.id)!.fit as LineFit
    expect(Math.hypot(line().center[0], line().center[1])).toBeLessThan(0.02)
    expect(await offLine()).toBeLessThan(0.01)
    expect(session.measuredChanged()).toBe(false)

    // The cylinder opened, laid on the other post, saved — as in its box.
    useStore.getState().editElement(cylinder.id)
    await headless.session.measure.runDraftPaintFit('cylinder', Uint32Array.from(away))
    headless.session.measure.confirmDraft()
    for (let i = 0; i < 600 && line().center[0] < 59; i++) await new Promise((r) => setTimeout(r, 10))
    expect(Math.hypot(line().center[0] - 60, line().center[1])).toBeLessThan(0.02)
    expect(await offLine()).toBeGreaterThan(59)

    // What the workspace does as the elements change (useReverseWorkspace).
    expect(session.measuredChanged()).toBe(true)
    useReverse.setState((s) => ({ buildVersion: s.buildVersion + 1 }))
    await session.settled()
    expect(await offLine()).toBeLessThan(0.01)
    expect(session.measuredChanged()).toBe(false)
  })

  it('knows every element a feature stands on, however deep, and none it does not', () => {
    const named = (f: object) => elementsNamed(f as unknown as Feature)
    expect(named({ id: 1, kind: 'revolve', axis: { kind: 'element', id: 7 } })).toEqual([7])
    expect(named({ id: 1, kind: 'cut', plane: { kind: 'radial', axis: { kind: 'element', id: 4 }, angleDeg: 0 } })).toEqual([4])
    // A sketch keeps the plane it was drawn on.
    expect(named({ id: 1, kind: 'sketch', plane: { kind: 'plane', id: 4 }, sketch: { entities: [{ id: 9, kind: 'line' }] } })).toEqual([])
    expect(named({ id: 1, kind: 'cut', plane: { kind: 'plane', id: 3 } })).toEqual([3])
    expect(named({ id: 1, kind: 'trim', tools: [{ kind: 'element', id: 2 }, { kind: 'body', id: 5 }, { kind: 'element', id: 6 }] })).toEqual([2, 6])
    expect(named({ id: 1, kind: 'extract', element: 8 })).toEqual([8])
    expect(named({ id: 1, kind: 'mirror', plane: { kind: 'section', id: 3 } })).toEqual([])
    expect(named({ id: 2, kind: 'surface', region: new Uint32Array([1, 2]), fit: { kind: 'plane', center: [0, 0, 0] } })).toEqual([])
  })
})

describe('the part built again as what it stands on is measured anew', () => {
  /** A plane element typed in, which an edit in its box moves. */
  const planeAt = async (name: string, z: number) =>
    (await run<{ element: { id: number } }>('element.construct', { kind: 'plane', method: 'plane-coords', params: [0, 0, 1, 0, 0, z], name })).element.id
  const moveTo = (id: number, z: number) => {
    useStore.getState().editElement(id)
    useStore.getState().setDraftParam(5, z)
    expect(headless.session.measure.confirmDraft()).toBe(id)
  }
  const square = (w: number, at: [number, number] = [0, 0]) => ({
    entities: [[0, 0, w, 0], [w, 0, w, w], [w, w, 0, w], [0, w, 0, 0]].map(([a, b, c, d], i) => ({ id: i + 1, kind: 'line', a: [at[0] + a, at[1] + b], b: [at[0] + c, at[1] + d] })),
    constraints: [],
  })
  const built = () => useReverse.getState().bodies.map((b) => +b.volume.toFixed(3))
  /** What the workspace does as the elements change, once. */
  const follow = async () => {
    const before = useReverse.getState().buildVersion
    if (session.measuredChanged()) useReverse.setState((s) => ({ buildVersion: s.buildVersion + 1 }))
    await session.settled()
    return useReverse.getState().buildVersion - before
  }

  it('once for one change, in good time on a part of thirty features, and as it was where nothing it stands on moved', async () => {
    resetReverse()
    await run('scan.open', { bytes: stlBytes(soup(sheets([{ at: post, across: 40, along: 30 }], 0.05, 5))), name: 'post.stl', discard: true })
    const [top, idle] = [await planeAt('Top', 8), await planeAt('Idle', 40)]
    const floor = { kind: 'world', axis: 'z', offset: 0 }
    await run('reverse.feature.add', { feature: { kind: 'sketch', name: 'Base', plane: floor, sketch: square(60) } })
    await run('reverse.feature.add', { feature: { kind: 'extrude', sketchId: 'Base', extent: { kind: 'distance', from: 0, to: 5 }, op: 'new' } })
    for (let i = 0; i < 13; i++) {
      await run('reverse.feature.add', { feature: { kind: 'sketch', name: `S${i}`, plane: floor, sketch: square(2, [4 + (i % 7) * 7, 5 + Math.floor(i / 7) * 20]) } })
      await run('reverse.feature.add', { feature: { kind: 'extrude', sketchId: `S${i}`, extent: { kind: 'distance', from: 0, to: 9 }, op: 'join' } })
    }
    // On a sketch of the plane that moves, which stays where it was drawn.
    await run('reverse.feature.add', { feature: { kind: 'sketch', name: 'On top', plane: { kind: 'plane', id: top }, sketch: square(3) } })
    await run('reverse.feature.add', { feature: { kind: 'cutPlane', body: useReverse.getState().bodies[0].id, plane: { kind: 'plane', id: top }, keep: -1 } })
    await session.settled()
    expect(useReverse.getState().features).toHaveLength(30)
    // The plate, and thirteen pegs of 2 × 2 cut off at the plane.
    const at = (z: number) => [60 * 60 * 5 + 13 * 4 * (z - 5)]
    expect(built()).toEqual(at(8))
    expect(session.measuredChanged()).toBe(false)

    // An element nothing stands on, a name, and one saved as it is.
    moveTo(idle, 41)
    useStore.getState().toggleElementVisible(top)
    moveTo(top, 8)
    expect(await follow()).toBe(0)

    const t0 = performance.now()
    moveTo(top, 6.5)
    expect(await follow()).toBe(1)
    const ms = performance.now() - t0
    expect(ms).toBeLessThan(30_000)
    expect(built()).toEqual(at(6.5))
    expect(await follow()).toBe(0)

    // Rolled back past, and suppressed: neither asks again and again, and
    // each is at the plane as it is now once it is back.
    const cut = useReverse.getState().features.at(-1)!
    await run('reverse.feature.rollback', { after: useReverse.getState().features.at(-2)!.id })
    await session.settled()
    moveTo(top, 7)
    expect(await follow()).toBe(0)
    expect(built()).toEqual(at(9))
    await run('reverse.feature.rollback', { to: null })
    await session.settled()
    expect(built()).toEqual(at(7))
    expect(await follow()).toBe(0)
    await run('reverse.feature.suppress', { features: [cut.id] })
    await session.settled()
    moveTo(top, 7.5)
    expect(await follow()).toBeLessThanOrEqual(1)
    expect(await follow()).toBe(0)
    await run('reverse.feature.suppress', { features: [cut.id], on: false })
    await session.settled()
    expect(built()).toEqual(at(7.5))
    // The element gone: said by the feature, asked once.
    await run('element.remove', { element: top })
    expect(await follow()).toBe(1)
    expect(await follow()).toBe(0)
    expect(useReverse.getState().results[cut.id].status).toBe('failed')
  })

  it('says of a feature that it stands on a guess, through what stands on it too, and no longer once it does not', async () => {
    resetReverse()
    // A tenth of a turn alone: the axis is a guess.
    await run('scan.open', { bytes: stlBytes(soup(sheets([{ at: turnedSheet((t) => [20, 30 * t], 30), across: 24, along: 60 }], 0.05, 1))), name: 'sliver.stl', discard: true })
    const all = Array.from({ length: useStore.getState().vertexCount }, (_, i) => i)
    const { element: axis } = await run<{ element: { id: number; source: { found: { guess: boolean } } } }>('element.construct', { kind: 'line', method: 'line-turned-axis', vertices: all, name: 'Found axis' })
    expect(axis.source.found.guess).toBe(true)
    const { element: at } = await run<{ element: { id: number } }>('element.construct', { kind: 'point', method: 'point-coords', params: [1, 0, 0] })
    const { element: beside } = await run<{ element: { id: number } }>('element.construct', { kind: 'line', method: 'line-parallel-point', refs: [axis.id, at.id] })
    await run('reverse.feature.add', { feature: { kind: 'sketch', name: 'Ring', plane: { kind: 'world', axis: 'y' }, sketch: square(10, [0, 50]) } })
    for (const id of [axis.id, beside.id]) {
      const made = await run<{ feature: { id: number }; result: { status: string } }>('reverse.feature.add', { feature: { kind: 'revolve', sketchId: 'Ring', axis: { kind: 'element', id }, op: 'new' } })
      expect(made.result).toMatchObject({ status: 'ok' })
      expect(useReverse.getState().results[made.feature.id].warning).toMatch(/^It stands on Found axis, .*a guess/)
    }
    const plain = await run<{ feature: { id: number } }>('reverse.feature.add', { feature: { kind: 'extrude', sketchId: 'Ring', extent: { kind: 'distance', from: 0, to: 5 }, op: 'new' } })
    expect(useReverse.getState().results[plain.feature.id].warning).toBeUndefined()
  })

  it('a surface held to an element, by name or as it was found, stands on it', () => {
    const surface = (constrain?: object) => ({ id: 2, kind: 'surface', region: new Uint32Array([1, 2]), fit: {}, ...(constrain ? { constrain } : {}) }) as unknown as Feature
    expect(elementsNamed(surface({ mode: 'force', relation: 'parallel', ref: 'element:7' }))).toEqual([7])
    expect(elementsNamed(surface(), [{ ref: 'datum:XY' }, { ref: 'element:12' }])).toEqual([12])
    expect(elementsNamed(surface({ mode: 'force', relation: 'parallel', ref: 'datum:XY' }))).toEqual([])
  })
})
