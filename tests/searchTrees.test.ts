// SPDX-License-Identifier: AGPL-3.0-only
// The scan's one search tree, for the wall thickness and the deviation both:
// whichever asks first, each reads what it read off a tree of its own, bit for
// bit, and the second one waits for no tree.
import { createHash } from 'node:crypto'
import type { MeshBVH } from 'three-mesh-bvh'
import { afterEach, expect, it, vi } from 'vitest'
import { SearchTrees } from '../src/core/deviation/searchTrees'
import { emptyHit, NominalSurface } from '../src/core/deviation/surface'
import { mulberry32 } from '../src/core/fit/ransac'
import { buildMeshGraph } from '../src/core/geometry/buildGraph'
import { buildSolidIndex, computeThickness, type ThicknessOptions } from '../src/core/thickness/thickness'
import type { MeshGraph } from '../src/core/types'
import type { WorkerRequest, WorkerResponse } from '../src/core/workerProtocol'
import { stlBytes } from './commandKit'
import { boxMesh, gaussian, icosphere } from './helpers'

/** A scanned block, noisy, and a ball: a tree of many ties and one of few. */
const blockSoup = boxMesh(20, 24, 0.03)
const block = () => buildMeshGraph({ kind: 'soup', positions: blockSoup.slice() })
const ballOf = () => {
  const { positions, indices } = icosphere(4, 8, 0.02)
  const soup = new Float32Array(indices.length * 3)
  indices.forEach((v, i) => soup.set(positions.subarray(3 * v, 3 * v + 3), 3 * i))
  return buildMeshGraph({ kind: 'soup', positions: soup })
}

const options = (g: MeshGraph, more: Partial<ThicknessOptions> = {}): ThicknessOptions => ({
  method: 'ray', coneRays: 6, coneAngle: Math.PI / 6, maxNormalDeviation: Math.PI / 3, maxThickness: g.bboxDiag, epsilon: g.bboxDiag * 1e-5, ...more,
})
/** The bits themselves, as one word: NaN is NaN, and 0 is not −0. */
const bits = (f: ArrayBufferView) => createHash('sha256').update(new Uint8Array(f.buffer, f.byteOffset, f.byteLength)).digest('hex')
const walls = (tree: MeshBVH, g: MeshGraph) =>
  [options(g), options(g, { coneRays: 0 }), options(g, { method: 'sphere' })].map((o) => bits(computeThickness(tree, g.positions, g.normals, o)))

/** What the deviation reads at points in and round the part, signs, normals
 *  and faces with it. */
function readings(s: NominalSurface, g: MeshGraph) {
  const rand = mulberry32(11), out: number[] = [], hit = emptyHit()
  for (let i = 0; i < 4000; i++) {
    const v = 3 * Math.floor(rand() * (g.positions.length / 3))
    // Every other one on the vertex itself, where the faces round it all tie.
    const off = i % 2 ? 0 : 1.5
    s.closest(...([0, 1, 2].map((k) => g.positions[v + k] + off * gaussian(rand)) as [number, number, number]), hit)
    out.push(hit.distance, hit.signed, hit.px, hit.py, hit.pz, hit.nx, hit.ny, hit.nz, hit.faceIndex)
  }
  return bits(new Float64Array(out))
}

for (const [name, make] of [['a scanned block', block], ['a ball', ballOf]] as const) {
  it(`reads ${name} off the shared tree as off trees of its own, whichever comes first`, () => {
    // Each on its own, as it was: the thickness on the scan's index buffer, the deviation on a copy.
    const a = make(), own = walls(buildSolidIndex(a.positions, a.indices), a)
    const b = make(), ownSurface = new NominalSurface(b.positions, b.indices), nearest = readings(ownSurface, b)
    // And the deviation after a thickness, the buffer by then in the first tree's order.
    const after = readings(new NominalSurface(a.positions, a.indices), a)
    expect(after).toEqual(nearest)

    const first = make(), one = new SearchTrees()
    const surface = one.surface(first)
    expect(one.solid(first)).toBe(surface.tree)
    expect(readings(surface, first)).toEqual(nearest)
    expect(walls(one.solid(first), first)).toEqual(own)
    // The scan's own buffer is left in its order.
    expect(bits(first.indices)).toBe(bits(make().indices))

    const second = make(), two = new SearchTrees()
    const tree = two.solid(second)
    expect(walls(tree, second)).toEqual(own)
    const late = two.surface(second)
    expect(late.tree).toBe(tree)
    expect(bits(late.index)).toBe(bits(ownSurface.index))
    expect(readings(late, second)).toEqual(nearest)
    // The rays did not disturb it, nor the closest points the rays.
    expect(walls(two.solid(second), second)).toEqual(own)
  })
}

it('builds a tree once, says so once, and builds again when the vertices have moved', () => {
  const g = block(), trees = new SearchTrees()
  let built = 0
  const surface = trees.surface(g, () => built++)
  trees.solid(g, () => built++)
  expect(trees.surface(g, () => built++)).toBe(surface)
  expect(built).toBe(1)
  trees.solid(block(), () => built++)
  expect(built).toBe(2)
  trees.clear()
  expect(trees.solid(g, () => built++)).not.toBe(surface.tree)
  expect(built).toBe(3)
})

// ---- through the worker ------------------------------------------------------

afterEach(() => vi.unstubAllGlobals())

const turn = { r: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] }

it('measures the thickness after a deviation on the reference without a tree of its own', async () => {
  const buffer = () => {
    const bytes = stlBytes(blockSoup)
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  }
  /** A worker of its own, asked these in turn; its answers and what it said. */
  const session = async (requests: WorkerRequest[]) => {
    const replies: WorkerResponse[] = []
    const scope: { onmessage: ((e: { data: WorkerRequest }) => void) | null; postMessage: (m: WorkerResponse) => void } = { onmessage: null, postMessage: (m) => replies.push(m) }
    vi.stubGlobal('self', scope)
    vi.resetModules()
    await import('../src/core/meshWorker')
    const answer = (id: number) => replies.find((m) => 'requestId' in m && m.requestId === id && m.type !== 'progress' && m.type !== 'align-progress')
    for (const r of requests) {
      scope.onmessage!({ data: r })
      const id = (r as { requestId: number }).requestId
      for (let i = 0; i < 1000 && !answer(id); i++) await new Promise((done) => setTimeout(done, 10))
    }
    return { answer, said: JSON.stringify(replies.filter((m) => m.type === 'progress')) }
  }
  const load = (): WorkerRequest => ({ type: 'load', requestId: 1, name: 'scan.stl', buffer: buffer(), crease: { mode: 'off', angleDeg: 30 } })
  const nominal = (): WorkerRequest => ({ type: 'load-nominal', requestId: 2, name: 'ref.stl', buffer: buffer() })
  const deviation: WorkerRequest = { type: 'deviate-reference', requestId: 3, transform: turn as never, facingDeg: null, spacing: 1 }
  const thickness: WorkerRequest = { type: 'thickness', requestId: 4, method: 'ray', coneRays: 6, coneAngleDeg: 30, normalDeviationDeg: 60, maxThickness: 40 }

  const alone = await session([load(), thickness])
  const after = await session([load(), nominal(), deviation, thickness])
  const before = await session([load(), nominal(), thickness, deviation])
  const wall = (s: typeof alone) => {
    const m = s.answer(4)
    if (m?.type !== 'thickness-ok') throw new Error(`no thickness: ${JSON.stringify(m)}`)
    expect(m.values.some((x) => x > 0)).toBe(true)
    return bits(m.values)
  }
  expect(wall(after)).toEqual(wall(alone))
  expect(wall(before)).toEqual(wall(alone))
  expect(alone.said).toContain('worker.thickness.indexing')
  expect(after.said).not.toContain('worker.thickness.indexing')
  expect(after.said).toContain('worker.reference.preparing')
  // All of the answer but how long it took.
  const strip = (m: WorkerResponse | undefined) => {
    expect(m?.type).not.toBe('error')
    return Object.entries(m as object).map(([k, v]) => [k, ArrayBuffer.isView(v) ? bits(v) : JSON.stringify(v, (key, x) => (key === 'seconds' ? undefined : x))])
  }
  expect(strip(before.answer(3))).toEqual(strip(after.answer(3)))
}, 60_000)
