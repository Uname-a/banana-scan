// SPDX-License-Identifier: AGPL-3.0-only
// The alignment's passes with each sample's nearest face given, as the graphics card finds it (icpCard.ts): read off
// that face, a pair is the one the walk through the tree finds, so the fit is the same; with no card the passes are
// paired here and the pool says why.
import { describe, expect, it } from 'vitest'
import { icp, icpSteps, newPairArrays, pairRange, sampleScan, type IcpOptions, type IcpPool, type IcpResult, type PairingSession, type ScanSamples } from '../src/core/deviation/icp'
import { icpCardPool } from '../src/core/deviation/icpCard'
import { rigidApply, rigidFromTwist, type Rigid } from '../src/core/deviation/rigid'
import { emptyHit, NominalSurface } from '../src/core/deviation/surface'
import { icosphere } from './helpers'

async function drive(gen: Generator<void | Promise<void>, IcpResult, void>): Promise<IcpResult> {
  let step = gen.next()
  while (!step.done) {
    if (step.value instanceof Promise) await step.value
    step = gen.next()
  }
  return step.value
}

/** An egg with a lump, so the fit has every freedom held. */
function egg(sub: number) {
  const s = icosphere(sub, 1)
  const p = s.positions
  for (let i = 0; i < p.length; i += 3) {
    const l = Math.hypot(p[i], p[i + 1], p[i + 2])
    const x = p[i] / l, y = p[i + 1] / l, z = p[i + 2] / l
    const r = 1 + 0.25 * Math.exp(-((x - 0.6) ** 2 + (y - 0.5) ** 2 + z ** 2) / 0.05)
    p[i] = x * 30 * r; p[i + 1] = y * 20 * r; p[i + 2] = z * 15 * r
  }
  const n = new Float32Array(p.length)
  for (let t = 0; t < s.indices.length; t += 3) {
    const [a, b, c] = [s.indices[t] * 3, s.indices[t + 1] * 3, s.indices[t + 2] * 3]
    const u = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]], v = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]]
    const f = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
    for (const k of [a, b, c]) for (let d = 0; d < 3; d++) n[k + d] += f[d]
  }
  for (let i = 0; i < n.length; i += 3) { const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1; n[i] /= l; n[i + 1] /= l; n[i + 2] /= l }
  return { positions: p, normals: n, indices: s.indices }
}

/** The card stood in for: each sample's nearest face at any distance, found here; every seventh -1, as where the
 *  card could not say. */
function cardStandIn(surface: NominalSurface): IcpPool {
  return {
    session(samples: ScanSamples): PairingSession {
      const arrays = newPairArrays(samples.count)
      const hit = emptyHit()
      const p = new Float64Array(3)
      const session: PairingSession = {
        arrays,
        complete: false,
        ready: () => true,
        async pair(transform: Rigid, params) {
          const faces = new Int32Array(samples.count)
          for (let i = 0; i < samples.count; i++) {
            rigidApply(transform, samples.xyz[i * 3], samples.xyz[i * 3 + 1], samples.xyz[i * 3 + 2], p)
            faces[i] = i % 7 === 3 || !surface.closest(p[0], p[1], p[2], hit) ? -1 : hit.faceIndex
          }
          pairRange(surface, samples, transform, params, arrays, 0, samples.count, faces)
          session.complete = true
        },
      }
      return session
    },
  }
}

describe('the alignment with its nearest faces from the graphics card', () => {
  const reference = egg(4)
  const surface = new NominalSurface(reference.positions, reference.indices)
  const scan = egg(5)
  const start = rigidFromTwist([0.05, -0.03, 0.04], [1.5, -1, 0.8])
  const samples = sampleScan(scan.positions, scan.normals, 2000)

  for (const [name, options] of [
    ['plain', { maxIterations: 12 }],
    ['with a normals test', { maxIterations: 12, minNormalDot: 0.3 }],
    ['with a facing search and a reach', { maxIterations: 12, minNormalDot: 0.3, facingSearch: true, maxPairDistance: 2 }],
  ] as [string, IcpOptions][]) {
    it(`${name}: fits exactly as the search through the tree`, async () => {
      const alone = icp(surface, samples, start, options)
      const carded = await drive(icpSteps(surface, samples, start, { ...options, pool: cardStandIn(surface) }))
      expect(carded.iterations).toBe(alone.iterations)
      expect(carded.score).toBe(alone.score)
      expect(carded.matched).toBe(alone.matched)
      expect(Array.from(carded.transform.r)).toEqual(Array.from(alone.transform.r))
      expect(Array.from(carded.transform.t)).toEqual(Array.from(alone.transform.t))
    })
  }

  it('with no graphics card, pairs here as before and says why', async () => {
    const pool = icpCardPool(surface, null)
    expect(pool.search()).toBeNull()
    const alone = icp(surface, samples, start, { maxIterations: 8 })
    const got = await drive(icpSteps(surface, samples, start, { maxIterations: 8, pool }))
    expect(got.score).toBe(alone.score)
    expect(Array.from(got.transform.t)).toEqual(Array.from(alone.transform.t))
    expect(pool.search()).toEqual({ on: 'processor', why: 'this browser has no WebGPU' })
  })

  it('leaves samples too few for the card to the helpers, or here', () => {
    const few = sampleScan(scan.positions, scan.normals, 100)
    expect(icpCardPool(surface, null).session(few)).toBeNull()
  })
})
