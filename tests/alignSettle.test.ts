// SPDX-License-Identifier: AGPL-3.0-only
// A noisy scan aligned to its reference lies where the passes settled. The
// fit answered the best scored of its passes: the score charges for every
// sample that faces the wrong way, and on a noisy scan the few on its edges
// that do or do not decided it, so that an early pass, a hundredth of a
// millimetre and more off, could come out best. And it ran every pass it was
// allowed, the part trembling with the pairs of its edges.
import { describe, expect, it } from 'vitest'
import { alignFromPairs, alignLocal, autoAlign, type AlignResult } from '../src/core/deviation/align'
import { rigidApply, rigidCompose, rigidFromAxisAngle, rigidFromTwist, rigidInvert, type Rigid } from '../src/core/deviation/rigid'
import { subdivideForMap } from '../src/core/deviation/onReference'
import { NominalSurface } from '../src/core/deviation/surface'
import { mulberry32 } from '../src/core/fit/ransac'
import { buildMeshGraph } from '../src/core/geometry/buildGraph'
import type { Vec3 } from '../src/core/types'
import { apart, bracketMesh } from './besideKit'
import { gaussian } from './helpers'
import { soupOf } from './commandKit'

const NOISE = 0.02
const CAD = bracketMesh()
const reference = new NominalSurface(CAD.positions, CAD.indices)
const cut = subdivideForMap(CAD.positions, CAD.indices, null, 0.8)
const fine = buildMeshGraph({ kind: 'soup', positions: soupOf({ positions: cut.positions, indices: cut.indices }) })

interface Made { positions: Float32Array; normals: Float32Array; truth: Rigid; clean: Uint32Array }

/** The bracket scanned: every point NOISE off each way, laid anywhere; as
 *  far as `seen` says of each point, and with `lump` a tenth of it stood
 *  up to a millimetre proud. */
function scan(seed: number, seen: (x: number, y: number, z: number) => boolean = () => true, lump = false): Made {
  const rand = mulberry32(seed)
  const pose = rigidFromAxisAngle([gaussian(rand), gaussian(rand), gaussian(rand)], (rand() - 0.5) * 2 * Math.PI)
  for (let k = 0; k < 3; k++) pose.t[k] = (rand() - 0.5) * 40
  const at = fine.positions
  const centre = Math.floor(rand() * fine.vertexCount) * 3
  const moved = new Float32Array(at.length)
  const proud = new Uint8Array(fine.vertexCount)
  const p = new Float64Array(3)
  for (let v = 0; v < at.length; v += 3) {
    const far = Math.hypot(at[v] - at[centre], at[v + 1] - at[centre + 1], at[v + 2] - at[centre + 2])
    const up = lump && far < 9 ? 1 - far / 9 : 0
    if (up > 0) proud[v / 3] = 1
    const c = [0, 1, 2].map((k) => at[v + k] + fine.normals[v + k] * up + NOISE * gaussian(rand))
    rigidApply(pose, c[0], c[1], c[2], p)
    moved.set(p, v)
  }
  const kept: number[] = []
  const ix = fine.indices
  for (let t = 0; t < ix.length; t += 3) {
    if ([0, 1, 2].every((k) => seen(at[ix[t + k] * 3], at[ix[t + k] * 3 + 1], at[ix[t + k] * 3 + 2]))) kept.push(ix[t], ix[t + 1], ix[t + 2])
  }
  const g = buildMeshGraph({ kind: 'soup', positions: soupOf({ positions: moved, indices: Uint32Array.from(kept) }) })
  // Which of the welded points are the part: those no nearer to the lump.
  const clean: number[] = []
  const back = rigidInvert(pose)
  for (let v = 0; v < g.vertexCount; v++) {
    rigidApply(back, g.positions[v * 3], g.positions[v * 3 + 1], g.positions[v * 3 + 2], p)
    if (!lump || Math.hypot(p[0] - at[centre], p[1] - at[centre + 1], p[2] - at[centre + 2]) > 10.5) clean.push(v)
  }
  return { positions: g.positions, normals: g.normals, truth: back, clean: Uint32Array.from(clean) }
}

const from = (s: Made, seed: number, mm: number): Rigid => {
  const r = mulberry32(seed * 31)
  const j = (a: number) => (r() - 0.5) * 2 * a
  return rigidCompose(rigidFromTwist([j(mm / 30), j(mm / 30), j(mm / 30)], [j(mm), j(mm), j(mm)]), s.truth)
}
const MODES: Record<string, (s: Made, seed: number) => AlignResult> = {
  auto: (s) => autoAlign(reference, s.positions, s.normals),
  points: (s, seed) => {
    const r = mulberry32(seed * 7)
    const pairs = [[0, 0, 0], [60, 0, 0], [0, 40, 12], [18, 14, 12]].map(([x, y, z]) => {
      const p = new Float64Array(3)
      rigidApply(rigidInvert(s.truth), x, y, z, p)
      return { scan: [p[0], p[1], p[2]] as Vec3, nominal: [x, y, z].map((c) => c + (r() - 0.5) * 2) as Vec3 }
    })
    return alignFromPairs(reference, s.positions, s.normals, pairs)
  },
  local: (s, seed) => alignLocal(reference, s.positions, s.normals, s.clean, from(s, seed, 0.2), { maxDistance: 1 }),
}
const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1]

describe('a noisy scan aligned to its reference', () => {
  const whole = () => true
  // Before: whole, a median of 0.014 and up to 0.039 mm; two thirds of it,
  // 0.005 (from pairs 0.010) and up to 0.016.
  for (const [name, seen, lump, middling, most] of [
    ['whole', whole, false, 0.003, 0.0075],
    ['two thirds of it seen', (x: number, y: number) => x + y < 40, false, 0.006, 0.008],
    ['with a lump on it', whole, true, 0.01, 0.025],
  ] as const) {
    for (const [mode, fit] of Object.entries(MODES)) {
      it(`${name}, ${mode}: lies where its passes settled`, () => {
        const off: number[] = []
        const passes: number[] = []
        for (const seed of [1, 2, 3, 4, 5]) {
          const s = scan(seed, seen, lump)
          const r = fit(s, seed)
          off.push(apart(r.transform, s.truth))
          passes.push(r.iterations)
        }
        expect(median(off)).toBeLessThan(middling)
        expect(Math.max(...off)).toBeLessThan(most)
        expect(Math.max(...passes)).toBeLessThan(40)
      }, 60_000)
    }
  }
})
