// SPDX-License-Identifier: AGPL-3.0-only
// The Reverse session's own bookkeeping over a kernel that does no CAD:
// when the scan is handed over again, and what a build counts while it runs.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { scanSwapped } from '../../../src/app/scanEvents'
import { useStore } from '../../../src/state/store'
import { createReverseSession } from '../app/reSession'
import type { ReClient } from '../core/reClient'
import { useReverse } from '../state/reStore'

vi.mock('../core/wasmSupport', () => ({ kernelUnavailableReason: () => null }))

/** A kernel client that answers at once and counts the scans it is given. */
function fakeClient() {
  const client = {
    sent: 0,
    crashed: new Map(),
    onFailure: null,
    steps: { builds: 0 },
    init: async () => 'fake',
    setScan: async () => void client.sent++,
    dispose() {},
  }
  return client
}

const scene = { scanPositions: () => new Float32Array(9), scanIndices: () => new Uint32Array([0, 1, 2]) }

beforeEach(() => {
  useReverse.getState().reset()
  useReverse.getState().setKernel('loading')
  useStore.setState({ fileName: 'part.stl', triangleCount: 1, appliedAlignment: null })
})

describe('the scan handed to the kernel', () => {
  it('is handed over again once another version of it is swapped in, its name and count the same', async () => {
    const client = fakeClient()
    const session = createReverseSession({ sceneRef: { current: scene as never }, kernel: () => client as unknown as ReClient })
    await session.startKernel()
    expect(await session.syncScan()).toBe('sent')
    expect(await session.syncScan()).toBe('same')
    scanSwapped()
    expect(await session.syncScan()).toBe('sent')
    expect(client.sent).toBe(2)
  })
})

describe('a build that waits for the scan to be handed over', () => {
  const curve = { id: 1, kind: 'curve', name: 'Curve 1', visible: true, source: { by: 'points', points: [[0, 0, 0], [9, 0, 0]], on: 'scan' } }
  const file = { id: 2, kind: 'import', name: 'Import 1', file: { key: 'k1', name: 'a.step', size: 13 }, visible: true }
  /** A kernel that takes the scan when it is let, and answers as the real
   *  client does: only the build asked for last. */
  const waiting = async () => {
    const client = fakeClient()
    const takes: (() => void)[] = []
    const built: number[][] = []
    Object.assign(client, {
      setScan: () => new Promise<void>((r) => takes.push(r)),
      build: async (steps: { id: number }[]) => {
        const n = built.push(steps.map((s) => s.id))
        await new Promise((r) => setTimeout(r, 1))
        return n === built.length ? { results: steps.map((s) => ({ id: s.id, status: 'ok' })), bodies: [] } : null
      },
    })
    const session = createReverseSession({ sceneRef: { current: scene as never }, kernel: () => client as unknown as ReClient })
    await session.startKernel()
    const list = async (features: unknown[]) => {
      useReverse.setState((s) => ({ features: features as never, buildVersion: s.buildVersion + 1 }))
      await new Promise((r) => setTimeout(r, 0))
    }
    return { session, takes, built, list, unwatch: session.watch() }
  }

  it('is not sent after a newer one, which every wait then gets', async () => {
    const { session, takes, built, list, unwatch } = await waiting()
    try {
      await list([curve, file])
      const first = session.settled(1000)
      await vi.waitFor(() => expect(takes).toHaveLength(1))
      // The curve taken away while the scan is still going over.
      await list([file])
      await Promise.all([first, session.settled(1000)])
      expect(built).toEqual([[2]])
      expect(session.buildState()).toBe('built')
      takes[0]()
      await new Promise((r) => setTimeout(r, 20))
      expect(built).toEqual([[2]])
      expect(Object.keys(useReverse.getState().results)).toEqual(['2'])
      expect(session.buildState()).toBe('built')
    } finally {
      unwatch()
    }
  })

  it('goes once the scan is in when the newest has a curve: undone and done again, and the scan aligned meanwhile', async () => {
    const { session, takes, built, list, unwatch } = await waiting()
    try {
      await list([curve])
      await vi.waitFor(() => expect(takes).toHaveLength(1))
      await list([])
      await list([curve, file])
      const wait = session.settled(1000)
      await new Promise((r) => setTimeout(r, 20))
      // Not before the scan is there, or the curve would find none.
      expect(built).toEqual([])
      scanSwapped()
      await list([curve, file])
      await vi.waitFor(() => expect(takes).toHaveLength(2))
      takes[0]()
      await new Promise((r) => setTimeout(r, 20))
      expect(built).toEqual([])
      takes[1]()
      await wait
      expect(built).toEqual([[1, 2]])
      expect(Object.keys(useReverse.getState().results)).toEqual(['1', '2'])
      expect(session.buildState()).toBe('built')
    } finally {
      unwatch()
    }
  })
})

describe('the builds a session counts', () => {
  it('counts a build off once when writing its answer throws, so the next build still reads as building', async () => {
    const client = fakeClient()
    let builds = 0
    Object.assign(client, {
      // The first build answers; the second never does.
      build: () => (++builds === 1 ? Promise.resolve({ results: [], bodies: [] }) : new Promise(() => {})),
    })
    const session = createReverseSession({ sceneRef: { current: null }, kernel: () => client as unknown as ReClient })
    await session.startKernel()
    const finishBuild = useReverse.getState().finishBuild
    useReverse.setState({
      finishBuild: () => {
        throw new Error('the store refused the answer')
      },
    })
    const stop = session.watch()
    try {
      const feature = { id: 1, kind: 'import', name: 'Import 1', file: { key: 'k1', name: 'a.step', size: 13 }, visible: true }
      useReverse.setState((s) => ({ features: [feature as never], buildVersion: s.buildVersion + 1 }))
      await vi.waitFor(() => expect(builds).toBe(1))
      await new Promise((r) => setTimeout(r, 0))
      useReverse.setState({ finishBuild })
      useReverse.setState((s) => ({ buildVersion: s.buildVersion + 1 }))
      await vi.waitFor(() => expect(builds).toBe(2))
      expect(session.buildState()).toBe('building')
    } finally {
      stop()
      useReverse.setState({ finishBuild })
    }
  })
})
