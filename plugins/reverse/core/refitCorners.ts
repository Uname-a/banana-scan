// SPDX-License-Identifier: AGPL-3.0-only
// The corners four faces or more of a body meet in (Refit body). Three
// planes meet in a point wherever they stand; a fourth, each fitted to its
// own scan, passes it by the scan's scatter, and where the chamfer of a box
// ran into its corner there is a sliver of an edge no face was cut for.
//
// The planes are moved the least that brings them through one point again:
// each corner in turn, every plane by how unsure the scan leaves it, over
// and over until all of them hold — which comes to the nearest place that
// serves every corner. One that would take more than the tolerance is not
// the corner it was, and is left as it is found.

import { orthoBasis, solveLinear } from '../../../src/core/fit/linalg'
import type { Vec3 } from '../../../src/core/types'
import { addScaled, dot, len, normalize, scale, sub } from '../../../src/core/vec'
import { offSurface, type Surf, type Tolerance } from './refitSurfaces'

/** A place faces meet in: the point, and the faces by their places in the
 *  list. */
export interface Corner { at: Vec3; of: number[] }

/** A plane that may give way: the information its two leans and its place
 *  were found with (refitSurfaces.ts Fitted), whether it may lean — not
 *  where a relation holds its direction — and the planes that go with it. */
export interface Giving { info: ArrayLike<number>; lean: boolean; sure: number; with?: readonly number[] }

export interface CornerFound {
  of: number[]
  at: Vec3
  kept: boolean
  /** How far the faces passed one another by there, mm. */
  off: number
}

/** Under this a corner holds, mm. */
const HELD_MM = 1e-9
const SWEEPS = 4000

/** A surface's way out at a point near it. */
function outAt(s: Surf, p: Vec3): Vec3 {
  if (s.kind === 'plane') return s.dir
  const h = 1e-5
  const slope = [0, 1, 2].map((c) => {
    const [a, b] = [[...p] as Vec3, [...p] as Vec3]
    a[c] += h
    b[c] -= h
    return (offSurface(s, a) - offSurface(s, b)) / (2 * h)
  }) as Vec3
  return normalize(slope) ?? [0, 0, 1]
}

/** The point some surfaces come nearest to one another in, from `at`, and
 *  how far each passes it by. */
function meeting(all: readonly Surf[], at: Vec3): { at: Vec3; off: number[]; out: Vec3[] } | null {
  let x = at
  let out: Vec3[] = []
  for (let round = 0; round < 12; round++) {
    out = all.map((s) => outAt(s, x))
    const off = all.map((s) => offSurface(s, x))
    const A = new Float64Array(9)
    const b = new Float64Array(3)
    out.forEach((n, i) => {
      for (let r = 0; r < 3; r++) {
        b[r] -= n[r] * off[i]
        for (let c = 0; c < 3; c++) A[r * 3 + c] += n[r] * n[c]
      }
    })
    const step = solveLinear(3, A, b)
    if (!step || !step.every(Number.isFinite)) return null
    const d: Vec3 = [step[0], step[1], step[2]]
    x = addScaled(x, d, 1)
    if (len(d) < 1e-12) break
  }
  return { at: x, off: all.map((s) => offSurface(s, x)), out }
}

/**
 * The surfaces with the corners among them brought together: `surfs` is
 * changed in place, plane by plane of `giving`, and every corner that was
 * off is told. A corner is let go, with those it hangs together with, where
 * a plane would go further than `tol.mm` over its own corners, or no plane
 * of it may give.
 */
export function meetInCorners(surfs: (Surf | null)[], corners: readonly Corner[], giving: ReadonlyMap<number, Giving>, tol: Tolerance): CornerFound[] {
  const told: CornerFound[] = []
  const open = corners.filter((c) => {
    const all = c.of.map((i) => surfs[i])
    return c.of.length >= 4 && all.every((s) => s !== null)
  })
  const at = open.map((c) => meeting(c.of.map((i) => surfs[i]!), c.at))
  const first = at.map((m) => (m ? len3(m.off) : 0))
  // Those with a plane in common are settled together.
  const left = new Set(open.map((_, i) => i).filter((i) => at[i] !== null))
  while (left.size > 0) {
    const group = [left.values().next().value!]
    left.delete(group[0])
    for (let i = 0; i < group.length; i++)
      for (const j of left)
        if (open[j].of.some((f) => giving.has(f) && open[group[i]].of.some((g) => g === f || giving.get(f)!.with?.includes(g)))) {
          group.push(j)
          left.delete(j)
        }
    if (group.every((i) => first[i] < 1e-7)) continue
    const now = new Map<number, Surf>()
    const surf = (i: number): Surf => now.get(i) ?? surfs[i]!
    const places = new Map(group.map((i) => [i, at[i]!.at]))
    let worst = Infinity
    for (let sweep = 0; sweep < SWEEPS && worst > HELD_MM; sweep++) {
      worst = 0
      for (const i of group) {
        const of = open[i].of
        const m = meeting(of.map(surf), places.get(i)!)
        if (!m) {
          worst = Infinity
          break
        }
        places.set(i, m.at)
        const off = len3(m.off)
        worst = Math.max(worst, off)
        if (off <= HELD_MM) continue
        // Along this the point cannot follow: the planes have to.
        const share = m.off.map((o) => o / off)
        const steps: { faces: readonly number[]; by: number[]; u: Vec3; v: Vec3 }[] = []
        let gives = 0
        const done = new Set<number>()
        of.forEach((f, k) => {
          const g = giving.get(f)
          const s = surf(f)
          if (!g || s.kind !== 'plane' || done.has(f)) return
          const faces = [f, ...(g.with ?? [])]
          faces.forEach((x) => done.add(x))
          const [u, v] = orthoBasis(s.dir)
          const w = sub(m.at, s.at)
          const place = of.reduce((n, x, j) => (faces.includes(x) ? n - share[j] : n), 0)
          const slope = g.lean && faces.length === 1 ? [share[k] * dot(w, u), share[k] * dot(w, v), place] : [0, 0, place]
          const way = g.lean && faces.length === 1 ? solveLinear(3, Float64Array.from(g.info), Float64Array.from(slope)) : null
          const by = way ? [...way] : [0, 0, slope[2] / Math.max(1e-12, g.info[8])]
          gives += by[0] * slope[0] + by[1] * slope[1] + by[2] * slope[2]
          steps.push({ faces, by, u, v })
        })
        if (!(gives > 0)) {
          worst = Infinity
          break
        }
        for (const { faces, by, u, v } of steps) {
          const k = -off / gives
          for (const f of faces) {
            const s = surf(f) as Extract<Surf, { kind: 'plane' }>
            const lean = by[0] === 0 && by[1] === 0 ? s.dir : normalize(addScaled(addScaled(s.dir, u, k * by[0]), v, k * by[1]))!
            now.set(f, { ...s, dir: lean, at: addScaled(s.at, s.dir, k * by[2]) })
          }
        }
      }
      if (worst === Infinity) break
    }
    const far = (f: number): boolean => {
      const s = now.get(f)
      if (!s) return false
      const most = Math.max(tol.mm, 3 * (giving.get(f)?.sure ?? 0))
      return group.some((i) => open[i].of.includes(f) && Math.abs(offSurface(surfs[f]!, foot(s, places.get(i)!))) > most)
    }
    const kept = worst <= 1e-7 && ![...now.keys()].some(far)
    if (kept) for (const [f, s] of now) surfs[f] = s
    for (const i of group) if (first[i] >= 1e-7) told.push({ of: open[i].of, at: places.get(i)!, kept, off: first[i] })
  }
  return told
}

const len3 = (x: readonly number[]) => Math.hypot(...x)
/** The place on a plane nearest a point. */
const foot = (s: Surf, p: Vec3): Vec3 => (s.kind === 'plane' ? addScaled(p, scale(s.dir, 1), -offSurface(s, p)) : p)
