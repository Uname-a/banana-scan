// SPDX-License-Identifier: AGPL-3.0-only
// A fit says what there is to doubt in it, and two ways it ended wrong in
// silence: from picked points on a thin wall, where which way the scan is
// wound was read at the rough pose and came out turned over; and on a CAD
// file's few triangles, whose corners alone were fitted.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { alignFromPairs, alignLocal, autoAlign, type AlignResult, type PointPair } from '../src/core/deviation/align'
import { scanSampler, trianglesOn } from '../src/core/deviation/coarseScan'
import { fitDoubts } from '../src/core/deviation/fitDoubts'
import { rigidApply, rigidFromAxisAngle, rigidInvert, type Rigid } from '../src/core/deviation/rigid'
import { NominalSurface } from '../src/core/deviation/surface'
import { buildMeshGraph } from '../src/core/geometry/buildGraph'
import { english } from '../src/i18n'
import { useBeside } from '../src/state/besideStore'
import { useStore } from '../src/state/store'
import type { Vec3 } from '../src/core/types'
import { apart, bracketMesh, scanOf, TOP } from './besideKit'
import { run, soupOf, startHeadless, stlBytes, type Headless } from './commandKit'

const POSE = rigidFromAxisAngle([0.3, 0.5, 0.81], 0.7)
POSE.t.set([12, -7, 4])
const TRUTH = rigidInvert(POSE)
/** The bracket cut out of a sheet `thick` mm thick. */
const sheet = (thick: number) => {
  const m = bracketMesh()
  return { ...m, positions: m.positions.map((c, i) => (i % 3 === 2 ? (c * thick) / TOP : c)) }
}
const graphOf = (soup: Float32Array) => buildMeshGraph({ kind: 'soup', positions: soup })
const surfaceOf = (m: { positions: Float32Array; indices: Uint32Array }) => new NominalSurface(m.positions, m.indices)
const CORNERS: Vec3[] = [[0, 0, 0], [60, 0, 0], [0, 40, 0], [18, 14, 0]]
/** Pairs whose clicks on the reference lie `by` off. */
const pairs = (by: Vec3): PointPair[] => CORNERS.map((c) => {
  const p = new Float64Array(3)
  rigidApply(POSE, ...c, p)
  return { scan: [p[0], p[1], p[2]], nominal: [c[0] + by[0], c[1] + by[1], c[2] + by[2]] }
})
const doubts = (r: AlignResult) => fitDoubts(r).map((d) => english(d))

describe('picked points on a thin wall', () => {
  const part = sheet(1.5)
  const g = graphOf(scanOf(part, POSE, 0.01))
  for (const by of [[0, 0, 2], [0, 0, -2], [1, -1, 1.2]] as Vec3[]) {
    it(`end where the scan lies, the clicks ${by.join(', ')} mm off, wound either way`, () => {
      for (const normals of [g.normals, g.normals.map((n) => -n)]) {
        const r = alignFromPairs(surfaceOf(part), g.positions, normals, pairs(by))
        expect(apart(r.transform, TRUTH)).toBeLessThan(0.02)
        expect(r.matched / r.sampled).toBeGreaterThan(0.8)
        expect(doubts(r)).toEqual([])
      }
    })
  }
})

describe('the local fine fit', () => {
  it('takes a scan wound inside-out as the fit before it did', () => {
    const part = bracketMesh()
    const g = graphOf(scanOf(part, POSE, 0.01))
    const inside = g.normals.map((n) => -n)
    const from = alignFromPairs(surfaceOf(part), g.positions, inside, pairs([0.5, 0.5, 0.5]))
    const all = Uint32Array.from({ length: g.vertexCount }, (_, v) => v)
    const r = alignLocal(surfaceOf(part), g.positions, inside, all, from.transform, { maxDistance: 1 })
    expect(r.matched / r.sampled).toBeGreaterThan(0.8)
    expect(apart(r.transform, TRUTH)).toBeLessThan(0.02)
  })
})

describe('a mesh whose vertices do not tile it', () => {
  // The bracket's twelve corners, and a rod's end with three hundred.
  const rim = 300
  const part = bracketMesh()
  const soup = Array.from(soupOf(part))
  for (let i = 0; i < rim; i++) {
    const at = (k: number, z: number) => [9 + 5 * Math.cos((2 * Math.PI * k) / rim), 7 + 5 * Math.sin((2 * Math.PI * k) / rim), z]
    const [a, b, c, d] = [at(i, TOP), at(i + 1, TOP), at(i + 1, TOP + 9), at(i, TOP + 9)]
    soup.push(...a, ...b, ...c, ...a, ...c, ...d, ...d, ...c, 9, 7, TOP + 9)
  }
  const cad = graphOf(Float32Array.from(soup))
  const moved = graphOf((() => {
    const out = new Float32Array(cad.indices.length * 3)
    const p = new Float64Array(3)
    cad.indices.forEach((v, i) => { rigidApply(POSE, cad.positions[v * 3], cad.positions[v * 3 + 1], cad.positions[v * 3 + 2], p); out.set(p, i * 3) })
    return out
  })())

  it('is sampled over its triangles, by their area, facing as they do', () => {
    const s = scanSampler(cad)(4000)
    expect(s.count).toBe(4000)
    // On the foot, 1320 mm² of the 5000 or so: its vertices are 6 of 600.
    let foot = 0
    for (let i = 0; i < s.count; i++) if (Math.abs(s.xyz[i * 3 + 2]) < 1e-6) { foot++; expect(s.normals![i * 3 + 2]).toBeCloseTo(-1, 6) }
    const L = 60 * 14 + 18 * 26
    const round = 2 * Math.PI * 5 * 9
    expect(foot / 4000).toBeCloseTo(L / (2 * L + 200 * TOP + round + Math.PI * 25), 1.5)
    // The same again when asked again.
    expect(scanSampler(cad)(4000).xyz).toEqual(s.xyz)
  })

  it('and a scan as it came from the scanner at its vertices', () => {
    const g = graphOf(scanOf(part, POSE, 0.01))
    const s = scanSampler(g)(500)
    const at = new Set(Array.from({ length: g.vertexCount }, (_, v) => g.positions.slice(v * 3, v * 3 + 3).join()))
    for (let i = 0; i < s.count; i++) expect(at.has(Float32Array.from(s.xyz.slice(i * 3, i * 3 + 3)).join())).toBe(true)
  })

  it('is laid on its reference by itself, from points and by marked surface', () => {
    const onto = new NominalSurface(cad.positions, cad.indices)
    const auto = autoAlign(onto, moved.positions, moved.normals, { indices: moved.indices })
    const picked = alignFromPairs(onto, moved.positions, moved.normals, pairs([1, -1, 1]), { indices: moved.indices })
    const marked = Uint32Array.from({ length: moved.vertexCount }, (_, v) => v)
    const local = alignLocal(onto, moved.positions, moved.normals, marked, picked.transform, { maxDistance: 1, indices: moved.indices })
    for (const r of [auto, picked, local]) {
      expect(apart(r.transform, TRUTH)).toBeLessThan(0.002)
      expect(r.sampled).toBe(25_000)
      expect(doubts(r)).toEqual([])
    }
  })

  it('narrowed to marked vertices keeps the triangles that lie whole on them', () => {
    expect(Array.from(trianglesOn(Uint32Array.of(0, 1, 2, 2, 1, 3, 3, 4, 5), Uint32Array.of(3, 2, 1), 6))).toEqual([1, 2, 0])
  })
})

describe('what there is to doubt', () => {
  const part = bracketMesh()
  const onto = surfaceOf(part)
  const g = graphOf(scanOf(part, POSE, 0.01))
  const back = rigidInvert(POSE)
  const kept = (keep: (x: number, y: number, z: number, n: number) => boolean) => {
    const p = new Float64Array(3)
    const q = new Float64Array(3)
    const o = new Float64Array(3)
    rigidApply(back, 0, 0, 0, o)
    const ids: number[] = []
    for (let v = 0; v < g.vertexCount; v++) {
      rigidApply(back, g.positions[v * 3], g.positions[v * 3 + 1], g.positions[v * 3 + 2], p)
      rigidApply(back, g.normals[v * 3], g.normals[v * 3 + 1], g.normals[v * 3 + 2], q)
      if (keep(p[0], p[1], p[2], q[2] - o[2])) ids.push(v)
    }
    const pick = (a: Float32Array) => Float32Array.from(ids.flatMap((v) => [a[v * 3], a[v * 3 + 1], a[v * 3 + 2]]))
    return { positions: pick(g.positions), normals: pick(g.normals) }
  }

  it('is nothing in a whole scan, and its freedom to slide in one of a flat face', () => {
    expect(doubts(alignFromPairs(onto, g.positions, g.normals, pairs([0.5, 0.5, 0.5])))).toEqual([])
    const face = kept((x, y, z, n) => z > TOP - 0.2 && n > 0.99 && x > 1 && y > 1)
    const r = alignFromPairs(onto, face.positions, face.normals, pairs([0.5, 0.5, 0.5]))
    expect(r.underconstrained).toBe(true)
    expect(doubts(r)).toEqual([expect.stringMatching(/free to slide or turn/)])
  })

  it('is that most of the points lie off the reference', () => {
    // A table under the part, three times its points.
    const n = g.vertexCount
    const positions = new Float32Array(n * 12)
    const normals = new Float32Array(n * 12)
    positions.set(g.positions)
    normals.set(g.normals)
    const p = new Float64Array(3)
    const o = new Float64Array(3)
    rigidApply(POSE, 0, 0, 0, o)
    const side = Math.ceil(Math.sqrt(3 * n))
    for (let i = 0; i < 3 * n; i++) {
      rigidApply(POSE, -60 + (180 * (i % side)) / side, -70 + (180 * Math.floor(i / side)) / side, -8, p)
      positions.set(p, (n + i) * 3)
      rigidApply(POSE, 0, 0, 1, p)
      normals.set([p[0] - o[0], p[1] - o[1], p[2] - o[2]], (n + i) * 3)
    }
    const r = alignFromPairs(onto, positions, normals, pairs([0, 0, 0]))
    expect(r.little).toBe(true)
    expect(doubts(r).join()).toMatch(/Under half of the points fitted lie on the reference/)
  })

  it('is an RMS large for the size of the part, and none is said twice', () => {
    const fit = { source: 'auto', rms: 0.2 } as const
    expect(fitDoubts(fit)).toEqual([])
    expect(fitDoubts({ ...fit, far: true }).map((d) => english(d))).toEqual([expect.stringMatching(/still far from the reference/)])
    expect(fitDoubts({ ...fit, rms: 1.5 })).toHaveLength(1)
    expect(fitDoubts({ ...fit, rms: 1.5, ambiguous: true })).toHaveLength(1)
    expect(fitDoubts({ ...fit, source: 'built', rms: 0 })).toEqual([])
  })
})

describe('told to an agent and on the page', () => {
  let headless: Headless
  beforeAll(async () => { headless = await startHeadless() }, 60_000)
  afterAll(() => headless.stop())

  it('for the reference and for the one beside', async () => {
    // A piece of the bracket's top, away from its edges: it slides.
    const top: number[] = []
    const soup = scanOf(bracketMesh(), { r: Float64Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1), t: Float64Array.of(0, 0, 0) } as Rigid, 0.005)
    for (let t = 0; t < soup.length; t += 9) if ([0, 3, 6].every((k) => soup[t + k + 2] > TOP - 0.1 && soup[t + k] > 1 && soup[t + k] < 17 && soup[t + k + 1] > 1 && soup[t + k + 1] < 39)) top.push(...soup.slice(t, t + 9))
    await run('scan.open', { bytes: stlBytes(Float32Array.from(top)), name: 'top.stl', discard: true })
    const bytes = stlBytes(soupOf(bracketMesh()))
    await run('deviation.open_reference', { bytes, name: 'part.stl' })
    await run('deviation.open_reference', { bytes, name: 'part.stl', beside: true })
    await run('deviation.align', {})
    const state = await run<{ deviation: { align: { underconstrained?: boolean; doubts?: string[] } } }>('session.state')
    expect(state.deviation.align.underconstrained).toBe(true)
    expect(state.deviation.align.doubts!.join()).toMatch(/free to slide or turn/)
    await run('deviation.align', { onto: 'beside' })
    expect(useBeside.getState().beside!.fit!.underconstrained).toBe(true)
    expect(english(useStore.getState().statusText)).toMatch(/aligned onto part\.stl: .*free to slide or turn/)
    const after = await run<{ deviation: { beside: { fit: { doubts?: string[] } } } }>('session.state')
    expect(after.deviation.beside.fit.doubts!.join()).toMatch(/free to slide or turn/)
  }, 60_000)
})
