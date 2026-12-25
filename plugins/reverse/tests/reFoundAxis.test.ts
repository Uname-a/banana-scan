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
    expect(named({ id: 1, kind: 'sketch', plane: { kind: 'radial', axis: { kind: 'element', id: 4 }, angleDeg: 0 }, sketch: { entities: [{ id: 9, kind: 'line' }] } })).toEqual([4])
    expect(named({ id: 1, kind: 'cut', plane: { kind: 'plane', id: 3 } })).toEqual([3])
    expect(named({ id: 1, kind: 'trim', tools: [{ kind: 'element', id: 2 }, { kind: 'body', id: 5 }, { kind: 'element', id: 6 }] })).toEqual([2, 6])
    expect(named({ id: 1, kind: 'extract', element: 8 })).toEqual([8])
    expect(named({ id: 1, kind: 'mirror', plane: { kind: 'section', id: 3 } })).toEqual([])
    expect(named({ id: 2, kind: 'surface', region: new Uint32Array([1, 2]), fit: { kind: 'plane', center: [0, 0, 0] } })).toEqual([])
  })
})
