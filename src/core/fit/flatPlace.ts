// SPDX-License-Identifier: AGPL-3.0-only
// Whether a click lies on a flat, for a cylinder's search to say so at once.
// A circle through points on a flat has no best radius — the larger the
// better — so every fit of the search runs to its limit of steps, on the
// whole face, three patches one after the other: most of a minute on a scan
// of millions of points, for an answer that is a refusal.
//
// So the search asks here once one of its own fits has come out of scale with
// the part. The place is judged by all that it could still reach: the surface
// about the seeds over which the normals stay within FLOOD_DEG of its own —
// wider than the search's own limit against a cylinder far out of scale — and
// a quadric height field through it, the rounded edges the surface runs out
// into left out. It is a flat when that bends to no radius near one the part
// could hold and leaves little over, and the seeds lie on it, clear of what
// was left out: beside a rounded edge the search has the edge in its reach,
// and finds its radius.

import type { MeshGraph, Vec3 } from '../types'
import { acquireStamps } from '../geometry/scratch'
import { kthSmallest, orthoBasis, solveLinear } from './linalg'

/** The search takes a vertex whose normal is within 32° of the cylinder's
 *  (regionGrow.ts); over a part's length a cylinder four times out of scale
 *  turns by 17° more. */
const FLOOD_DEG = 50
/** The field is first laid through the points whose normals are within this
 *  of the way the place faces: the edges would bend it to themselves. */
const FACING_DEG = 12
/** A seed whose own normal is further off than this lies on the rim, where a
 *  round may begin as well. */
const RIM_DEG = 30
/** Vertices the height field is fitted through, at most. */
const SAMPLE = 20_000
/** What the height field may leave, rms, as a share of the face's width: a
 *  corrugated sheet bends to nothing over its length and is no flat. */
const LEFT_OF_WIDTH = 0.005
/** Points this many times the scatter off the field belong to something else
 *  — a rounded edge, a boss's foot — and are left out of it: scatter as the
 *  median tells it, and never less than this share of the face's half
 *  length, for a mesh with none. */
const OUT_OF_SCATTER = 4
const LEAST_SCATTER = 1e-4
/** Rounds of leaving out, and the share of the surface that has to stay: a
 *  flat keeps most of itself, a narrow one with a fine mesh in its rounded
 *  edges two thirds, a round only a strip. */
const ROUNDS = 8
const STAYS = 0.6
/** The points nearest the seeds, as many as the search's smallest patch
 *  (regionGrow.ts), and the share of them that may lie off the field: more,
 *  and the round beside the flat is within the search's reach. */
const ABOUT = 1500
const STRAY = 0.01

/** Whether the surface about `seeds` is flat as far as `radius` goes: bent, if
 *  at all, to a larger one. `near` is some of it, for the way it faces. */
export function flatAbout(g: MeshGraph, seeds: ArrayLike<number>, near: ArrayLike<number>, radius: number): boolean {
  if (!seeds.length) return false
  const { positions: p, normals: n } = g
  // The way it faces: the mean normal, each turned to the first seed's side.
  const s = seeds[0] * 3
  const d: Vec3 = [0, 0, 0]
  for (let i = 0; i < near.length; i++) {
    const j = near[i] * 3
    const side = n[j] * n[s] + n[j + 1] * n[s + 1] + n[j + 2] * n[s + 2] < 0 ? -1 : 1
    for (let k = 0; k < 3; k++) d[k] += side * n[j + k]
  }
  const len = Math.hypot(d[0], d[1], d[2])
  if (!(len > 0)) return false
  for (let k = 0; k < 3; k++) d[k] /= len

  const rim = Math.cos((RIM_DEG * Math.PI) / 180)
  for (let i = 0; i < seeds.length; i++) {
    const j = seeds[i] * 3
    if (Math.abs(n[j] * d[0] + n[j + 1] * d[1] + n[j + 2] * d[2]) < rim) return false
  }

  const cos = Math.cos((FLOOD_DEG * Math.PI) / 180)
  const { stamp, gen } = acquireStamps(g, g.vertexCount)
  const reached: number[] = []
  for (let i = 0; i < seeds.length; i++) {
    if (stamp[seeds[i]] === gen) continue
    stamp[seeds[i]] = gen
    reached.push(seeds[i])
  }
  for (let head = 0; head < reached.length; head++) {
    const v = reached[head]
    for (let e = g.adjOffsets[v]; e < g.adjOffsets[v + 1]; e++) {
      const nb = g.adjList[e]
      if (stamp[nb] === gen) continue
      const j = nb * 3
      if (Math.abs(n[j] * d[0] + n[j + 1] * d[1] + n[j + 2] * d[2]) < cos) continue
      stamp[nb] = gen
      reached.push(nb)
    }
  }
  const stride = Math.max(1, Math.ceil(reached.length / SAMPLE))
  const count = Math.ceil(reached.length / stride)
  if (count < 100) return false

  // In the face's own frame about its middle, in units of its half length —
  // for the sums to be of one size.
  const [u, w] = orthoBasis(d)
  const at = new Float64Array(count * 3)
  const facing = Math.cos((FACING_DEG * Math.PI) / 180)
  /** How far off the field each point lies; to begin with, whether it faces
   *  another way. */
  const e = new Float64Array(count)
  const mid = [0, 0, 0]
  for (let i = 0; i < count; i++) {
    const j = reached[i * stride] * 3
    const x = p[j] - p[s], y = p[j + 1] - p[s + 1], z = p[j + 2] - p[s + 2]
    at[i * 3] = x * u[0] + y * u[1] + z * u[2]
    at[i * 3 + 1] = x * w[0] + y * w[1] + z * w[2]
    at[i * 3 + 2] = x * d[0] + y * d[1] + z * d[2]
    for (let k = 0; k < 3; k++) mid[k] += at[i * 3 + k] / count
    if (Math.abs(n[j] * d[0] + n[j + 1] * d[1] + n[j + 2] * d[2]) < facing) e[i] = 1
  }
  let half = 0
  let suu = 0, suw = 0, sww = 0
  for (let i = 0; i < count; i++) {
    const a = at[i * 3] - mid[0], b = at[i * 3 + 1] - mid[1]
    half = Math.max(half, Math.abs(a), Math.abs(b))
    suu += (a * a) / count
    suw += (a * b) / count
    sww += (b * b) / count
  }
  if (!(half > 0)) return false
  const row = [1, 0, 0, 0, 0, 0]
  const fill = (x: number, y: number, z: number) => {
    const a = (x - mid[0]) / half, b = (y - mid[1]) / half
    row[1] = a
    row[2] = b
    row[3] = a * a
    row[4] = a * b
    row[5] = b * b
    return (z - mid[2]) / half
  }
  let q: Float64Array | null = null
  const off = (x: number, y: number, z: number) => {
    let e = fill(x, y, z)
    for (let a = 0; a < 6; a++) e -= q![a] * row[a]
    return Math.abs(e)
  }
  const sorted = new Float64Array(count)
  let most = 0
  let stay = 0
  for (let round = 0; round < ROUNDS; round++) {
    const m = new Float64Array(36)
    const rhs = new Float64Array(6)
    for (let i = 0; i < count; i++) {
      if (e[i] > most) continue
      const h = fill(at[i * 3], at[i * 3 + 1], at[i * 3 + 2])
      for (let a = 0; a < 6; a++) {
        rhs[a] += row[a] * h
        for (let b = 0; b < 6; b++) m[a * 6 + b] += row[a] * row[b]
      }
    }
    q = solveLinear(6, m, rhs)
    if (!q) return false
    for (let i = 0; i < count; i++) sorted[i] = e[i] = off(at[i * 3], at[i * 3 + 1], at[i * 3 + 2])
    most = OUT_OF_SCATTER * Math.max(1.4826 * kthSmallest(sorted, count >> 1), LEAST_SCATTER)
    const before = stay
    stay = 0
    for (let i = 0; i < count; i++) if (e[i] <= most) stay++
    if (stay === before) break
  }
  if (!q || stay < STAYS * count) return false
  let left = 0
  for (let i = 0; i < count; i++) if (e[i] <= most) left += (e[i] * e[i]) / stay
  for (let i = 0; i < seeds.length; i++) {
    const j = seeds[i] * 3
    const x = p[j] - p[s], y = p[j + 1] - p[s + 1], z = p[j + 2] - p[s + 2]
    if (off(x * u[0] + y * u[1] + z * u[2], x * w[0] + y * w[1] + z * w[2], x * d[0] + y * d[1] + z * d[2]) > most) return false
  }
  // The surface was walked outward from the seeds: its first points are those
  // about them.
  const about = Math.min(ABOUT, reached.length)
  let stray = 0
  for (let i = 0; i < about; i++) {
    const j = reached[i] * 3
    const x = p[j] - p[s], y = p[j + 1] - p[s + 1], z = p[j + 2] - p[s + 2]
    if (off(x * u[0] + y * u[1] + z * u[2], x * w[0] + y * w[1] + z * w[2], x * d[0] + y * d[1] + z * d[2]) > most) stray++
  }
  if (stray > STRAY * about) return false
  // The strongest bend: the larger eigenvalue of the second derivatives.
  const bend = Math.abs(q[3] + q[5]) + Math.hypot(q[3] - q[5], q[4])
  // The width: that of an even strip with the scatter found across the face.
  const across = (suu + sww) / 2 - Math.hypot((suu - sww) / 2, suw)
  const width = Math.sqrt(12 * Math.max(0, across))
  return bend * radius < half && Math.sqrt(left) * half < LEFT_OF_WIDTH * width
}
