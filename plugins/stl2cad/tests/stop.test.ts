// SPDX-License-Identifier: AGPL-3.0-only
// The work stopped in the middle: the worker let go and said so, the faces as
// they were, and the next request with a worker that is handed them again.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SceneManager } from '../../../src/viewer/SceneManager'
import type { FoundFaces } from '../state/stlCadStore'

/** A worker that keeps what it is asked and answers only when told to. */
class Slow {
  static all: Slow[] = []
  asked: { type: string; requestId: number }[] = []
  ended = false
  onmessage: ((e: { data: unknown }) => void) | null = null
  constructor() {
    Slow.all.push(this)
  }
  postMessage(m: { type: string; requestId: number }) {
    this.asked.push(m)
  }
  terminate() {
    this.ended = true
  }
  answer(data: object) {
    this.onmessage!({ data: { requestId: this.asked[this.asked.length - 1].requestId, ...data } })
  }
}

const mesh = { positions: Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0), indices: Uint32Array.of(0, 1, 2) }
const scene = { scanMesh: () => mesh } as unknown as SceneManager
const found = { faceOf: Int32Array.of(0), faces: [], tolerance: 0.001, smoothDeg: 40, seconds: 0, edits: 0, of: mesh.indices } as FoundFaces

beforeEach(() => {
  Slow.all = []
  vi.stubGlobal('Worker', Slow)
  vi.resetModules()
})
afterEach(() => vi.unstubAllGlobals())

describe('a stop', () => {
  it('lets a build go, says so, and the next one has its faces handed over again', async () => {
    const { buildSolid, stopWork } = await import('../app/stlCadActions')
    const { useStlCad } = await import('../state/stlCadStore')
    expect(stopWork()).toBe(false)
    useStlCad.setState({ found })
    const first = buildSolid(scene)
    Slow.all[0].answer({ type: 'held' })
    await vi.waitFor(() => expect(Slow.all[0].asked.map((m) => m.type)).toEqual(['hold', 'build']))
    expect(stopWork()).toBe(true)
    expect(await first).toBeNull()
    expect(Slow.all[0].ended).toBe(true)
    expect(useStlCad.getState()).toMatchObject({ running: null, error: { key: 'stl2cad.stopped' }, found })

    const second = buildSolid(scene)
    expect(Slow.all).toHaveLength(2)
    expect(Slow.all[1].asked.map((m) => m.type)).toEqual(['hold'])
    Slow.all[1].answer({ type: 'held' })
    await vi.waitFor(() => expect(Slow.all[1].asked).toHaveLength(2))
    Slow.all[1].answer({ type: 'built', report: { ok: false }, step: null, mesh: null })
    expect(await second).toEqual({ ok: false })
    expect(useStlCad.getState().error).toBeNull()
  })
})
