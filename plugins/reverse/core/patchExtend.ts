// SPDX-License-Identifier: AGPL-3.0-only
// A B-spline surface carried on past its ends: the last stretch of it at
// each side a polynomial, which goes on for ever, taken a little further —
// one surface still, the same within its old ends, bending on past them as
// it bends there.
//
// A pole of a spline is its last stretch's polar form (blossom) at the knots
// round it, so moving the end knot out is each of the last poles read again
// with the new end in the old one's place.

import type { Vec3 } from '../../../src/core/types'
import { len, sub } from '../../../src/core/vec'
import type { NurbsPatch } from './occtTypes'

type Row = number[][]

/** The knots written out, each as often as it counts. */
const flat = (knots: readonly number[], mults: readonly number[]) => knots.flatMap((k, i) => Array<number>(mults[i]).fill(k))

/** The last stretch's polar form at `at`, `degree` of them. */
function polar(poles: Row, knots: readonly number[], degree: number, at: readonly number[]): number[] {
  const n = poles.length - 1
  let d = poles.slice(n - degree)
  for (let r = 1; r <= degree; r++) {
    const next: Row = []
    for (let j = r; j <= degree; j++) {
      const i = n - degree + j
      const [a, b] = [knots[i], knots[i + degree - r + 1]]
      const t = (at[r - 1] - a) / (b - a)
      next.push(d[j - r].map((x, c) => (1 - t) * x + t * d[j - r + 1][c]))
    }
    d = next
  }
  return d[0]
}

/** Rows of poles with the last knot moved from where it is to `to`. */
function carriedOn(rows: Row[], knots: number[], degree: number, to: number): Row[] {
  const n = rows[0].length - 1
  const end = knots[knots.length - 1]
  const args = Array.from({ length: degree }, (_, k) => n - degree + 1 + k).map((i) => knots.slice(i + 1, i + degree + 1).map((t) => (t === end ? to : t)))
  return rows.map((row) => [...row.slice(0, n - degree + 1), ...args.map((a) => polar(row, knots, degree, a))])
}

/** The patch carried on by about `by` mm past each of its ends; an end it
 *  runs back into itself at, or whose weights would not stay weights, is
 *  left where it is. */
export function extendedPatch(patch: NurbsPatch, by: number): NurbsPatch {
  // u along the rows' places, v along each: worked in v, turned, twice.
  const own = patch.poles.map((row, i) => row.map((p, j) => {
    const w = patch.weights?.[i][j] ?? 1
    return [p.x * w, p.y * w, p.z * w, w]
  }))
  const place = (q: readonly number[]): Vec3 => [q[0] / q[3], q[1] / q[3], q[2] / q[3]]
  const turn = (rows: Row[]): Row[] => rows[0].map((_, j) => rows.map((r) => r[j]))
  const along = (rows: Row[], knots: readonly number[], mults: readonly number[], degree: number, periodic: boolean): { rows: Row[]; knots: number[] } => {
    const last = rows[0].length - 1
    const closed = rows.every((r) => len(sub(place(r[0]), place(r[last]))) < 1e-6)
    if (periodic || closed || mults[0] !== degree + 1 || mults[mults.length - 1] !== degree + 1) return { rows, knots: [...knots] }
    const at = [...knots]
    // The far end, then the near one as the far end of it turned round.
    for (let side = 0; side < 2; side++) {
      const full = flat(at, side === 0 ? mults : [...mults].reverse())
      const end = full[full.length - 1]
      // How much of the parameter a millimetre is there, at the slowest.
      const speeds = rows.map((r) => (degree * len(sub(place(r[last]), place(r[last - 1])))) / (end - full[last])).sort((a, b) => a - b)
      const mean = speeds.reduce((s, x) => s + x, 0) / speeds.length
      const speed = Math.max(speeds[0], mean / 3)
      if (speed > 0) {
        const to = end + by / speed
        const made = carriedOn(rows, full, degree, to)
        if (made.every((r) => r.every((q) => q[3] > 0 && q.every(Number.isFinite)))) {
          rows = made
          at[at.length - 1] = to
        }
      }
      rows = rows.map((r) => [...r].reverse())
      at.reverse()
      for (let i = 0; i < at.length; i++) at[i] = -at[i]
    }
    return { rows, knots: at }
  }
  const v = along(own, patch.knotsV, patch.multiplicitiesV, patch.degreeV, Boolean(patch.periodicV))
  const u = along(turn(v.rows), patch.knotsU, patch.multiplicitiesU, patch.degreeU, Boolean(patch.periodicU))
  const rows = turn(u.rows)
  const poles = rows.map((r) => r.map((q) => ({ x: q[0] / q[3], y: q[1] / q[3], z: q[2] / q[3] })))
  return { ...patch, poles, ...(patch.weights ? { weights: rows.map((r) => r.map((q) => q[3])) } : {}), knotsU: u.knots, knotsV: v.knots }
}
