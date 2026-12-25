// SPDX-License-Identifier: AGPL-3.0-only
// A B-spline surface carried on past its ends (core/patchExtend.ts): of a
// surface that is a polynomial itself the same polynomial further out, and
// within its old ends what it was.
import { describe, expect, it } from 'vitest'
import type { NurbsPatch } from '../core/occtTypes'
import { extendedPatch } from '../core/patchExtend'

/** A point of a patch by de Boor's rule, its knots written out. */
const at = (p: NurbsPatch, u: number, v: number): number[] => {
  const full = (k: number[], m: number[]) => k.flatMap((x, i) => Array<number>(m[i]).fill(x))
  const one = (poles: number[][], knots: number[], d: number, t: number): number[] => {
    let s = d
    while (s < poles.length - 1 && t >= knots[s + 1]) s++
    const q = Array.from({ length: d + 1 }, (_, j) => poles[s - d + j])
    for (let r = 1; r <= d; r++)
      for (let j = d; j >= r; j--) {
        const i = s - d + j
        const a = (t - knots[i]) / (knots[i + d - r + 1] - knots[i])
        q[j] = q[j].map((x, c) => (1 - a) * q[j - 1][c] + a * x)
      }
    return q[d]
  }
  const rows = p.poles.map((r, i) => one(r.map((x, j) => { const w = p.weights?.[i][j] ?? 1; return [x.x * w, x.y * w, x.z * w, w] }), full(p.knotsV, p.multiplicitiesV), p.degreeV, v))
  const h = one(rows, full(p.knotsU, p.multiplicitiesU), p.degreeU, u)
  return h.slice(0, 3).map((x) => x / h[3])
}

describe('a patch carried on', () => {
  it('goes on as its last stretch bends, and is the same surface within', () => {
    // Poles of no pattern, an inner knot each way.
    const poles = Array.from({ length: 5 }, (_, i) => Array.from({ length: 4 }, (_, j) => ({ x: 10 * i + Math.sin(j), y: 8 * j + Math.cos(2 * i), z: Math.sin(3 * i + j) })))
    const patch: NurbsPatch = { degreeU: 3, degreeV: 2, poles, knotsU: [0, 0.4, 1], knotsV: [0, 0.7, 1], multiplicitiesU: [4, 1, 4], multiplicitiesV: [3, 1, 3] }
    const wide = extendedPatch(patch, 2)
    expect(wide.knotsU[0]).toBeLessThan(0)
    expect(wide.knotsV.at(-1)).toBeGreaterThan(1)
    expect(wide.knotsU[1]).toBeCloseTo(0.4, 12)
    for (const u of [0, 0.2, 0.4, 0.77, 1]) for (const v of [0, 0.35, 0.7, 0.99]) at(patch, u, v).forEach((x, c) => expect(at(wide, u, v)[c]).toBeCloseTo(x, 9))
    // Past the end, where the old last stretch goes when asked there too.
    const [u, v] = [wide.knotsU.at(-1)!, wide.knotsV.at(-1)!]
    at(patch, u, v).forEach((x, c) => expect(at(wide, u - 1e-12, v - 1e-12)[c]).toBeCloseTo(x, 6))
  })

  it('leaves the ends of a closed one where they are', () => {
    const ring = [[1, 0], [1, 1], [-1, 1], [-1, -1], [1, -1], [1, 0]]
    const patch: NurbsPatch = { degreeU: 2, degreeV: 1, poles: ring.map(([x, y]) => [0, 5].map((z) => ({ x, y, z }))), knotsU: [0, 1, 2, 3, 4], knotsV: [0, 1], multiplicitiesU: [3, 1, 1, 1, 3], multiplicitiesV: [2, 2] }
    const wide = extendedPatch(patch, 1)
    expect(wide.knotsU).toEqual(patch.knotsU)
    expect(wide.poles[0][0].z).toBeCloseTo(-1, 9)
    expect(wide.poles[0][1].z).toBeCloseTo(6, 9)
  })
})
