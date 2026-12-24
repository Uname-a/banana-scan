// SPDX-License-Identifier: AGPL-3.0-only
// What a set of references leaves a rigid part free to do. Each reading holds
// one point along one direction; together they hold the part's six freedoms,
// or some of them. The ones left over are named the way a person would undo
// them — moving along X, turning about Z — so an alignment on too little can
// say what is missing rather than settle anywhere along it.

import { addScaled, cross, dot, normalize, scale, sub } from './vec'
import { symmetricEigen3, symmetricEigenN } from './fit/linalg'
import { slotOf, slotOutward } from './fit/slot'
import type { FitData, Vec3 } from './types'
import { msg, type Words } from '../i18n'

/** The freedoms left open: directions the part can slide along, and axes it
 *  can turn about. */
export interface Freedoms {
  moves: Vec3[]
  turns: Vec3[]
}

/** A point held along a direction. */
export interface Hold {
  at: Vec3
  /** Unit. */
  dir: Vec3
}

/** How near an axis of the frame a direction counts as it: 2.5°. */
const ON_AXIS = Math.cos((2.5 * Math.PI) / 180) ** 2

/** The directions of a subspace, by the frame's axes where they lie in it. */
function named(basis: Vec3[]): Vec3[] {
  const out: Vec3[] = []
  const inside = (v: Vec3): Vec3 => basis.reduce<Vec3>((p, b) => {
    const s = dot(v, b)
    return [p[0] + s * b[0], p[1] + s * b[1], p[2] + s * b[2]]
  }, [0, 0, 0])
  for (const axis of [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[]) {
    const p = inside(axis)
    if (dot(p, p) >= ON_AXIS && out.length < basis.length) out.push(axis)
  }
  // What the axes named do not span, square to them.
  for (const b of basis) {
    if (out.length === basis.length) break
    const rest = out.reduce<Vec3>((r, o) => {
      const s = dot(r, o)
      return [r[0] - s * o[0], r[1] - s * o[1], r[2] - s * o[2]]
    }, b)
    if (dot(rest, rest) < 0.01) continue
    const n = normalize(rest)!
    // Told by its larger part pointing the positive way.
    const k = [0, 1, 2].reduce((best, i) => (Math.abs(n[i]) > Math.abs(n[best]) + 1e-9 ? i : best), 0)
    out.push(n[k] < 0 ? scale(n, -1) : n)
  }
  return out
}

/** The freedoms the holds leave open, or null when they hold all six.
 *  `least` is the smallest share of the reach of the best-held freedom —
 *  as a mean square over the holds — a freedom must be held by. */
export function openFreedoms(holds: readonly Hold[], least: number): Freedoms | null {
  const n = holds.length
  if (n === 0) return { moves: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], turns: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] }
  const c = [0, 1, 2].map((k) => holds.reduce((s, h) => s + h.at[k], 0) / n) as Vec3
  // Turns are measured by how far they carry the holds, so a turn and a move
  // compare whatever the part's size.
  const reach = Math.sqrt(holds.reduce((s, h) => s + (h.at[0] - c[0]) ** 2 + (h.at[1] - c[1]) ** 2 + (h.at[2] - c[2]) ** 2, 0) / n) || 1
  const m = new Float64Array(36)
  for (const h of holds) {
    const arm: Vec3 = [(h.at[0] - c[0]) / reach, (h.at[1] - c[1]) / reach, (h.at[2] - c[2]) / reach]
    const row = [...h.dir, ...cross(arm, h.dir)]
    for (let a = 0; a < 6; a++) for (let b = 0; b < 6; b++) m[a * 6 + b] += (row[a] * row[b]) / n
  }
  const { values, vectors } = symmetricEigenN(6, m)
  const free = vectors.filter((_, j) => !(values[j] > least * values[5]))
  if (free.length === 0) return null

  // The turns: the directions the open freedoms rotate about. What of them
  // rotates about nothing is a pure slide.
  const turning = new Float64Array(9)
  for (const v of free) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) turning[a * 3 + b] += v[3 + a] * v[3 + b]
  const about = symmetricEigen3(turning)
  const turns = about.vectors.filter((_, j) => about.values[j] > SLIDES)
  const k = free.length
  const mix = new Float64Array(k * k)
  for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) mix[a * k + b] = free[a][3] * free[b][3] + free[a][4] * free[b][4] + free[a][5] * free[b][5]
  const still = symmetricEigenN(k, mix)
  const moves: Vec3[] = []
  for (let j = 0; j < k - turns.length; j++) {
    const d: Vec3 = [0, 0, 0]
    for (let a = 0; a < k; a++) for (let i = 0; i < 3; i++) d[i] += still.vectors[j][a] * free[a][i]
    const unit = normalize(d)
    if (unit) moves.push(unit)
  }
  return { moves: named(moves), turns: named(turns) }
}

/** The square of the turning part of an open freedom below which it is a
 *  slide. */
const SLIDES = 0.02

/** The open freedoms in words, in one list: "moving along X, turning about Z". */
export function freedomWords({ moves, turns }: Freedoms): Words {
  const name = (v: Vec3): string => {
    const k = v.findIndex((x) => x > 1 - 1e-9)
    // i18n-ok: an axis letter, or a direction in figures
    return k >= 0 ? 'XYZ'[k] : `(${v.map((x) => x.toFixed(2)).join(', ')})`
  }
  const all: Words[] = [
    ...moves.map((v) => msg('align.freedom.move', { axis: name(v) })),
    ...turns.map((v) => msg('align.freedom.turn', { axis: name(v) })),
  ]
  return all.reduce((a, b) => msg('tol.join.list', { a, b }))
}

/** Points read off an element's surface at most. */
const SURFACE_HOLDS = 2000

/** What a fitted surface holds of a part laid on it: each of its points along
 *  the fit's own normal there, so a bore holds neither its slide nor its turn
 *  however noisy the scan of it is. Null for a kind with no surface. */
export function surfaceHolds(points: Float32Array, fit: FitData): Hold[] | null {
  const normalAt = surfaceNormalOf(fit)
  if (!normalAt) return null
  const n = points.length / 3
  const step = Math.max(1, n / SURFACE_HOLDS)
  const out: Hold[] = []
  for (let i = 0; i < n; i += step) {
    const at = Array.from(points.subarray(3 * Math.floor(i), 3 * Math.floor(i) + 3)) as Vec3
    const dir = normalAt(at)
    if (dir) out.push({ at, dir })
  }
  return out
}

function surfaceNormalOf(fit: FitData): ((p: Vec3) => Vec3 | null) | null {
  /** From the axis straight out to a point. */
  const out = (p: Vec3, axis: Vec3): Vec3 | null => {
    const d = sub(p, fit.center)
    return normalize(addScaled(d, axis, -dot(d, axis)))
  }
  switch (fit.kind) {
    case 'plane':
      return () => fit.normal
    case 'sphere':
      return (p) => normalize(sub(p, fit.center))
    case 'cylinder':
      return (p) => out(p, fit.axis)
    case 'cone': {
      const slope = Math.tan((fit.halfAngle * Math.PI) / 180)
      return (p) => {
        const r = out(p, fit.axis)
        return r && normalize(addScaled(r, fit.axis, -slope))
      }
    }
    case 'torus':
      return (p) => {
        const r = out(p, fit.axis)
        return r && normalize(sub(p, addScaled(fit.center, r, fit.majorRadius)))
      }
    case 'slot':
      return (p) => slotOutward(slotOf(fit), p[0], p[1], p[2])
    default:
      return null
  }
}
