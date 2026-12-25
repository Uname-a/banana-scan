// SPDX-License-Identifier: AGPL-3.0-only
// Closed outlines made rows of a skin (skin.ts): each cut into stretches,
// every outline into as many, and each stretch into the same poles on the
// same knots, so that the one outline can become the next. An outline alone
// is cut where its own pieces meet. Outlines of as many pieces are paired
// piece to piece, turned to where they lie nearest. Any others — a
// rectangle and a circle — are cut where any of them has a corner, the
// others at the same angle about their middle. Pure numbers, in each
// outline's own sheet: x, y and nothing for z.

import type { Vec3 } from '../../../src/core/types'
import { add, addScaled, dot, len, scale, sub } from '../../../src/core/vec'
import type { LoopPiece } from './kernelTypes'
import { curveOfPieces } from './pathPlanes'
import { slopesThrough } from './skin'
import { bezierChainToBSpline } from './sketchSpline'

/** How near its outline a row's curve runs, mm. */
const ROW_MM = 1e-4
/** The most spans a stretch of an outline takes, and how near it the curve
 *  has to run with that many, mm. */
const ROW_SPANS = 512
const ROW_MOST_MM = 0.01
/** Corners of different outlines within this of one another are one, degrees. */
const SAME_CORNER_DEG = 8

/** A closed outline, run counterclockwise in its sheet. */
interface Ring {
  total: number
  at(s: number): { point: Vec3; tangent: Vec3 }
  /** Where its pieces meet, along it; none for a circle. */
  joints: number[]
  middle: Vec3
  size: number
}

function ringOf(loop: readonly LoopPiece[]): Ring | string {
  const path = curveOfPieces(loop)
  if (typeof path === 'string') return path
  const total = path.spans.reduce((s, x) => s + x.length, 0)
  const read = (at: number) => {
    let s = ((at % total) + total) % total
    for (const x of path.spans) {
      if (s <= x.length) return x.at(s)
      s -= x.length
    }
    return path.spans[0].at(0)
  }
  const samples = Array.from({ length: 360 }, (_, i) => read((total * i) / 360).point)
  const area = samples.reduce((a, p, i) => a + p[0] * samples[(i + 1) % 360][1] - samples[(i + 1) % 360][0] * p[1], 0) / 2
  if (!(Math.abs(area) > 1e-9)) return 'An outline of the skin encloses nothing.'
  const turn = area < 0
  const at = turn
    ? (s: number) => {
        const r = read(total - (((s % total) + total) % total))
        return { point: r.point, tangent: scale(r.tangent, -1) }
      }
    : read
  let s = 0
  const joints = path.spans.length === 1 ? [] : path.spans.map((x) => (s += x.length) - x.length).map((x) => (turn ? (total - x) % total : x)).sort((a, b) => a - b)
  const middle = scale(samples.reduce((m, p) => add(m, p), [0, 0, 0] as Vec3), 1 / 360)
  return { total, at, joints, middle, size: Math.max(...samples.map((p) => len(sub(p, middle)))) }
}

const angleOf = (r: Ring, p: Vec3) => {
  const a = (Math.atan2(p[1] - r.middle[1], p[0] - r.middle[0]) * 180) / Math.PI
  return a < 0 ? a + 360 : a
}

/** Where on an outline it lies at an angle about its middle: null where it
 *  goes back on itself and an angle names more than one place. */
function atAngle(r: Ring, deg: number): number | null {
  const n = 720
  let found: number | null = null
  let was = angleOf(r, r.at(0).point)
  for (let i = 1; i <= n; i++) {
    const here = angleOf(r, r.at((r.total * i) / n).point)
    const step = ((here - was + 540) % 360) - 180
    if (step < -1e-6) return null
    const past = (((deg - was) % 360) + 360) % 360
    if (past < step) {
      let [lo, hi] = [(r.total * (i - 1)) / n, (r.total * i) / n]
      for (let k = 0; k < 50; k++) {
        const mid = (lo + hi) / 2
        const d = (((angleOf(r, r.at(mid).point) - was) % 360) + 360) % 360
        if (d <= past || d > 359) lo = mid
        else hi = mid
      }
      found ??= lo
    }
    was = here
  }
  return found ?? 0
}

/** Where every outline is cut, as many places on each, or why they cannot
 *  be told apart. */
function cutsOf(rings: readonly Ring[]): number[][] | string {
  const counts = rings.map((r) => r.joints.length)
  if (counts.every((n) => n === counts[0]) && counts[0] > 1) {
    // Piece to piece, from where the next lies nearest the one before.
    const out = [rings[0].joints]
    for (let i = 1; i < rings.length; i++) {
      const spots = (r: Ring, at: readonly number[]) => at.map((s) => scale(sub(r.at(s).point, r.middle), 1 / r.size))
      const before = spots(rings[i - 1], out[i - 1])
      const own = rings[i].joints
      const here = spots(rings[i], own)
      const n = own.length
      const cost = (k: number) => before.reduce((s, p, j) => s + len(sub(p, here[(j + k) % n])) ** 2, 0)
      let best = 0
      for (let k = 1; k < n; k++) if (cost(k) < cost(best) - 1e-9) best = k
      out.push(own.map((_, j) => own[(j + best) % n]))
    }
    return out
  }
  const found = rings.flatMap((r, ring) => r.joints.map((s) => ({ ring, s, deg: angleOf(r, r.at(s).point) }))).sort((a, b) => a.deg - b.deg)
  type Group = { deg: number; own: Map<number, number> }
  const groups: Group[] = []
  for (const f of found) {
    const last = groups[groups.length - 1]
    if (last && f.deg - last.deg <= SAME_CORNER_DEG && !last.own.has(f.ring)) last.own.set(f.ring, f.s)
    else groups.push({ deg: f.deg, own: new Map([[f.ring, f.s]]) })
  }
  if (groups.length > 1 && groups[0].deg + 360 - groups[groups.length - 1].deg <= SAME_CORNER_DEG && [...groups[0].own.keys()].every((k) => !groups[groups.length - 1].own.has(k))) for (const [k, s] of groups.pop()!.own) groups[0].own.set(k, s)
  while (groups.length < 2) groups.push({ deg: ((groups[0]?.deg ?? 0) + 180 * groups.length) % 360, own: new Map() })
  groups.sort((a, b) => a.deg - b.deg)
  const out: number[][] = []
  for (const [i, r] of rings.entries()) {
    const cuts = groups.map((g) => g.own.get(i) ?? atAngle(r, g.deg))
    if (cuts.some((c) => c === null)) return 'One of the outlines goes back on itself round its middle, and has another number of pieces than the others: draw them of as many pieces, so that each has one to become.'
    // In order round it: a cut out of order would run a stretch backwards.
    const turned = cuts.map((c) => (((c! - cuts[0]!) % r.total) + r.total) % r.total)
    if (turned.some((c, k) => k > 0 && c <= turned[k - 1] + 1e-9)) return 'The outlines’ corners do not come in one order round their middles: draw them of as many pieces, so that each has one to become.'
    out.push(cuts as number[])
  }
  return out
}

/** One stretch of every outline as poles on the same knots. */
export interface RowStretch {
  degree: 1 | 3
  knots: number[]
  mults: number[]
  /** Per outline. */
  poles: Vec3[][]
}

/** Closed outlines cut into stretches paired one to one, each stretch as
 *  poles on knots shared by all. */
export function stretchesOf(loops: readonly (readonly LoopPiece[])[]): RowStretch[] | string {
  const rings: Ring[] = []
  for (const l of loops) {
    const r = ringOf(l)
    if (typeof r === 'string') return r
    rings.push(r)
  }
  const cuts = cutsOf(rings)
  if (typeof cuts === 'string') return cuts
  const n = cuts[0].length
  const out: RowStretch[] = []
  for (let k = 0; k < n; k++) {
    const parts = rings.map((r, i) => {
      const from = cuts[i][k]
      const length = (((cuts[i][(k + 1) % n] - from) % r.total) + r.total) % r.total || r.total
      // Just inside its ends, where a corner's way is the stretch's own.
      const inside = Math.min(1e-7 * r.total, length / 100)
      return { length, at: (f: number) => r.at(from + length * f).point, way: (f: number) => r.at(from + Math.max(inside, Math.min(length - inside, length * f))).tangent }
    })
    const straight = parts.every((p) => {
      const [a, b] = [p.at(0), p.at(1)]
      const d = sub(b, a)
      return [0.13, 0.35, 0.5, 0.71, 0.9].every((f) => len(sub(p.at(f), addScaled(a, d, f))) < 1e-7 * p.length + 1e-9)
    })
    if (straight) {
      out.push({ degree: 1, knots: [0, 1], mults: [2, 2], poles: parts.map((p) => [p.at(0), p.at(1)]) })
      continue
    }
    for (let spans = 4; ; spans *= 2) {
      const at = Array.from({ length: spans + 1 }, (_, i) => i / spans)
      let off = 0
      const made = parts.map((p) => {
        const values = at.map((f) => Float64Array.from(p.at(f)))
        const slopes = slopesThrough(at, values, { start: Float64Array.from(scale(p.way(0), p.length)), end: Float64Array.from(scale(p.way(1), p.length)) })
        const beziers = at.slice(1).map((_, i) => [Array.from(values[i]), Array.from(values[i], (v, c) => v + slopes[i][c] / spans / 3), Array.from(values[i + 1], (v, c) => v - slopes[i + 1][c] / spans / 3), Array.from(values[i + 1])])
        for (let i = 0; i < spans; i++)
          for (const f of [0.25, 0.5, 0.75]) {
            const [a, b, c, d] = beziers[i]
            const g = 1 - f
            const q = a.map((v, j) => g * g * g * v + 3 * g * g * f * b[j] + 3 * g * f * f * c[j] + f * f * f * d[j]) as Vec3
            // Off it square to its way: how it is walked is its own affair.
            const v = sub(p.at((i + f) / spans), q)
            const w = p.way((i + f) / spans)
            off = Math.max(off, len(addScaled(v, w, -dot(v, w))))
          }
        return beziers
      })
      if (off > ROW_MM && spans < ROW_SPANS) continue
      // units-ok: build message, also the agent's answer
      if (off > ROW_MOST_MM) return `An outline of the skin bends too often to be followed: laid as finely as it can be, the skin would still run ${Math.ceil(off * 100) / 100} mm off it. Draw it with fewer bends, or with a corner between them.`
      const splines = made.map((b) => bezierChainToBSpline(b, Array<number>(spans).fill(1 / spans)))
      if (splines.some((s) => s.mults.length !== splines[0].mults.length || s.mults.some((m, i) => m !== splines[0].mults[i]))) return 'The outlines could not be brought onto the same poles.'
      out.push({ degree: 3, knots: splines[0].knots, mults: splines[0].mults, poles: splines.map((s) => s.poles as Vec3[]) })
      break
    }
  }
  return out
}

/** How many points say a stretch closely enough to measure by: a cubic's by
 *  its spans. */
export const drawnWith = (s: RowStretch) => (s.degree === 1 ? 24 : Math.max(48, 16 * (s.knots.length - 1)))

/** Points along a stretch from its poles, its last left to the next — or,
 *  `whole`, its two ends among them. */
export function curvePoints(s: RowStretch, poles: readonly Vec3[], count: number, whole = false): Vec3[] {
  const parts = whole ? count - 1 : count
  if (s.degree === 1) return Array.from({ length: count }, (_, i) => addScaled(poles[0], sub(poles[1], poles[0]), i / parts))
  const U = s.mults.flatMap((m, k) => Array<number>(m).fill(s.knots[k]))
  return Array.from({ length: count }, (_, i) => {
    const t = s.knots[0] + ((s.knots[s.knots.length - 1] - s.knots[0]) * i) / parts
    let k = 3
    while (k < poles.length - 1 && U[k + 1] <= t) k++
    const d = [0, 1, 2, 3].map((j) => poles[k - 3 + j])
    for (let r = 1; r <= 3; r++)
      for (let j = 3; j >= r; j--) {
        const a = (t - U[k - 3 + j]) / (U[k + 1 + j - r] - U[k - 3 + j])
        d[j] = add(scale(d[j - 1], 1 - a), scale(d[j], a))
      }
    return d[3]
  })
}
