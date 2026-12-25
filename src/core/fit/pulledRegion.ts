// SPDX-License-Identifier: AGPL-3.0-only
// The way a region of the scan, or several together, is pulled: the
// direction a profile was extruded along, or a moulding drawn from its tool.
// Its walls all lean off that direction by one angle — nothing, for a plain
// extrusion; the draft, for a moulded side — so their normals lie on one
// small circle about it. Started from that circle and settled on the points:
// the direction, and the lean with it, that fold the walls onto the thinnest
// outline (see profileCells).
//
// Walls that face one way alone say nothing: a flat one can be pulled along
// any direction in it. Two walls that face two ways tell the direction only
// if they are taken to stand without a lean, and so does a round side seen
// over a small part of a turn; that is what is taken, and said (`assumed`).

import type { MeshGraph, Vec3 } from '../types'
import { add, addScaled, dot, normalize, scale } from '../vec'
import { orthoBasis, symmetricEigen3 } from './linalg'
import { pulledApart, unchecked } from './partsAgree'
import { agreeWithin, cellFor, foldedFor, FIRST_LOOK, regionPoints, solveCells, spreadOf, thinned, type Folded, type RegionPoints, type Solved } from './profileCells'
import { GUESS_DEG, largest, LEAST_POINTS, LEAST_SCATTER, LEAST_SHARE, OFF_DEG, plainer, pointed, widened, type Finding, type NoFinding } from './turnedRegion'

export interface PulledWay extends Finding {
  /** How far the walls lean off the direction, degrees: positive where they
   *  face partly along it, so that a tool drawn that way lets go. */
  leanDeg: number
  /** The walls could not tell their lean: none was taken. */
  assumed: boolean
}

const DEG = Math.PI / 180
const NONE_DEG = 10
/** Walls lean at most this far off the way they are pulled. */
const MOST_LEAN = Math.sin(45 * DEG)
/** The facings must spread this far off one line for two of them to be told:
 *  the square of the sine of some 6°. */
const TWO_WAYS = 0.01
/** A lean told this much better than its error, and past this, decides which
 *  way the direction points. */
const LEAN_TOLD_DEG = 0.2

/** The way the vertices are pulled, or why there is none. `starts` and
 *  `like` as turnedAxis takes them. */
export function pulledWay(g: MeshGraph, vertices: Uint32Array, starts: readonly Vec3[] = [], like: Vec3 | null = null): PulledWay | { why: NoFinding } {
  const r = regionPoints(g, vertices)
  if (r.n < LEAST_POINTS || !(r.size > 0)) return { why: 'few' }
  const cell = cellFor(r)
  const few = thinned(r, FIRST_LOOK)
  const plain = plainer(few)
  const still = Math.max(r.noise ?? 0, 0.01)
  if (plain.flat <= 1.15 * still) return { why: 'flat' }
  if (plain.ball <= 1.15 * still) return { why: 'ball' }

  // Each start twice: with a lean of its own to find, and without.
  let best: (Settled & { mid: number }) | null = null
  for (const w of [...starts.map((dir) => ({ dir, lean: 0 })), ...waysByNormals(few)]) {
    const s = settle(few, cellFor(few), w, false, 6)
    // Along one wall's own facing the others may agree as well as on the way
    // they are pulled: of ways as thin, the one more of the walls stand on,
    // and one that leaves them facing one way and back only if there is no
    // other.
    const mid = (spreadOf(s.solved.off, s.all) * few.n) / Math.max(1, s.good) + (s.good < LEAST_SHARE * few.n ? 1e6 : across(s) < TWO_WAYS ? 1e3 : 0)
    if (!best || mid < best.mid) best = { ...s, mid }
  }
  if (!best || best.mid >= 1e6) return { why: oneWay(r) ?? 'none' }

  const near = agreeWithin(r)
  const told = (s: Settled) => {
    let n = 0
    let mm = 0
    for (let i = 0; i < r.n; i++) if (Math.abs(s.solved.off[i]) <= near && ++n) mm += s.solved.off[i] ** 2
    const spreadMm = Math.sqrt(mm / Math.max(1, n))
    const cov = s.solved.cov
    const errorDeg = (Math.max(spreadMm, LEAST_SCATTER) * Math.sqrt(largest(cov[0][0], cov[1][1], cov[0][1]))) / r.size / DEG
    return { n, spreadMm, errorDeg }
  }
  let s = settle(r, cell, best.way, true, 40)
  let t = told(s)
  let assumed = false
  // The lean and the direction trade against each other where the walls face
  // too few ways: then the walls are taken to have none.
  if (!(t.errorDeg <= GUESS_DEG) || t.n < LEAST_SHARE * r.n) {
    const upright = settle(r, cell, { dir: best.way.dir, lean: 0 }, false, 40)
    const u = told(upright)
    if (!(t.errorDeg < NONE_DEG) || (u.n >= 0.98 * t.n && u.spreadMm <= Math.max(1.05 * t.spreadMm, t.spreadMm + 0.1 * still))) {
      ;[s, t, assumed] = [upright, u, true]
    }
  }
  if (across(s) < TWO_WAYS) return { why: oneWay(r) ?? 'opposite' }
  if (t.n < LEAST_SHARE * r.n || !(t.errorDeg < NONE_DEG)) return { why: 'none' }

  const { dir, lean } = s.way
  let lo = Infinity
  let hi = -Infinity
  let deg = 0
  for (let i = 0; i < r.n; i++) {
    if (!(Math.abs(s.solved.off[i]) <= near)) continue
    const h = r.p[i * 3] * dir[0] + r.p[i * 3 + 1] * dir[1] + r.p[i * 3 + 2] * dir[2]
    lo = Math.min(lo, h)
    hi = Math.max(hi, h)
    deg += s.miss[i] ** 2
  }
  const leanDeg = Math.atan(lean) / DEG
  const heights = Float64Array.from({ length: r.n }, (_, i) => r.p[i * 3] * dir[0] + r.p[i * 3 + 1] * dir[1] + r.p[i * 3 + 2] * dir[2])
  const { errorDeg, apart } = widened(0, t.errorDeg, pulledApart(r, s.f, heights, s.use, cell, Math.max(t.spreadMm, LEAST_SCATTER)))
  if (errorDeg > NONE_DEG) return { why: 'none' }
  const leanTold = !assumed && Math.abs(leanDeg) > LEAN_TOLD_DEG
  const way = !like && leanTold ? (lean < 0 ? scale(dir, -1) : dir) : pointed(dir, like)
  return {
    at: add(r.middle, scale(dir, (lo + hi) / 2)),
    dir: way,
    length: hi - lo,
    spreadMm: t.spreadMm,
    spreadDeg: Math.sqrt(deg / Math.max(1, t.n)) / DEG,
    share: t.n / r.n,
    points: t.n,
    errorMm: 0,
    errorDeg,
    guess: assumed || errorDeg > GUESS_DEG,
    parts: apart ? 'apart' : unchecked(s.f, s.use) ? 'unchecked' : 'agree',
    leanDeg: dot(way, dir) < 0 ? -leanDeg : leanDeg,
    assumed,
  }
}

interface Way {
  dir: Vec3
  /** The tangent of the walls' lean. */
  lean: number
}

interface Settled {
  way: Way
  solved: Solved
  all: Uint8Array
  miss: Float64Array
  /** How many normals are within reach of the way. */
  good: number
  f: Folded
  use: Uint8Array
}

/** How far the facings of the walls spread off one line, as a share. */
function across({ solved }: Settled): number {
  const [xx, xy, yy] = solved.facing
  const total = xx + yy
  return total > 0 ? ((xx + yy) / 2 - Math.hypot((xx - yy) / 2, xy)) / total : 0
}

/** The direction, and with `free` the lean, moved until the outline is as
 *  thin as it gets. */
function settle(r: RegionPoints, cell: number, from: Way, free: boolean, most: number): Settled {
  let way = from
  const all = new Uint8Array(r.n).fill(1)
  let use = all
  const k = free ? 3 : 2
  const f = foldedFor(r.n, k)
  const miss = new Float64Array(r.n)
  let solved!: Solved
  let good = 0
  for (let round = 0; round < most; round++) {
    const { dir, lean } = way
    const [u, v] = orthoBasis(dir)
    const angle = Math.atan(lean)
    good = 0
    for (let i = 0; i < r.n; i++) {
      const p: Vec3 = [r.p[i * 3], r.p[i * 3 + 1], r.p[i * 3 + 2]]
      const m: Vec3 = [r.m[i * 3], r.m[i * 3 + 1], r.m[i * 3 + 2]]
      const h = dot(p, dir)
      const [mu, mv] = [dot(m, u), dot(m, v)]
      const l = Math.hypot(mu, mv)
      miss[i] = Math.abs(Math.atan2(dot(m, dir), l) - angle)
      const on = l > 0 && miss[i] < OFF_DEG * DEG
      if (on) good++
      f.nx[i] = on ? mu / l : 0
      f.ny[i] = on ? mv / l : 0
      // The lean taken back out, every wall stands on one outline.
      f.x[i] = dot(p, u) + f.nx[i] * h * lean
      f.y[i] = dot(p, v) + f.ny[i] * h * lean
      const o = i * k
      f.dx[o] = -h / r.size
      f.dy[o + 1] = -h / r.size
      if (free) {
        f.dx[o + 2] = (f.nx[i] * h) / r.size
        f.dy[o + 2] = (f.ny[i] * h) / r.size
      }
    }
    solved = solveCells(f, cell, use)
    const sd = Math.max(spreadOf(solved.off, all), 1e-6)
    use = new Uint8Array(r.n)
    for (let i = 0; i < r.n; i++) use[i] = Math.abs(solved.off[i]) <= 3 * sd ? 1 : 0
    solved = solveCells(f, cell, use)
    const step = solved.step.map((x) => Math.min(0.2, Math.max(-0.2, x / r.size)))
    way = {
      dir: normalize(add(addScaled(dir, u, step[0]), scale(v, step[1])))!,
      lean: free ? Math.min(1, Math.max(-1, lean + step[2])) : lean,
    }
    if (Math.hypot(...step) < 1e-7) break
  }
  return { way, solved, all, miss, good, f, use }
}

/** Whether every normal of the region looks one way, or one way and back. */
function oneWay(r: RegionPoints): 'flat' | 'opposite' | null {
  const e = symmetricEigen3(scatterOf(r, [0, 0, 0]))
  if (e.values[1] >= TWO_WAYS * e.values[2]) return null
  const mean: Vec3 = [0, 0, 0]
  for (let i = 0; i < r.m.length; i++) mean[i % 3] += r.m[i] / r.n
  return Math.hypot(...mean) > 0.95 ? 'flat' : 'opposite'
}

function scatterOf(r: RegionPoints, mean: Vec3, weight?: Float64Array): Float64Array {
  const c = new Float64Array(9)
  for (let i = 0; i < r.n; i++) {
    const w = weight ? weight[i] : 1
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) c[a * 3 + b] += w * (r.m[i * 3 + a] - mean[a]) * (r.m[i * 3 + b] - mean[b])
  }
  return c
}

/** Trials of three normals, and the normals each is judged on. */
const TRIALS = 400
const JUDGES = 1500
const ON_CIRCLE = Math.sin(3 * DEG)

/** The small circles the normals may lie on: square to the direction they
 *  scatter least along, with no lean; about the direction their ends lie
 *  flattest across; and the one that most of them lie on, of many tried —
 *  a floor or a round among the walls puts the first two off. */
function waysByNormals(r: RegionPoints): Way[] {
  const mean: Vec3 = [0, 0, 0]
  for (let i = 0; i < r.m.length; i++) mean[i % 3] += r.m[i] / r.n
  const upright = symmetricEigen3(scatterOf(r, [0, 0, 0])).vectors[0]
  const level = symmetricEigen3(scatterOf(r, mean)).vectors[0]
  const out: Way[] = [{ dir: upright, lean: 0 }]
  const leaning = (dir: Vec3, sine: number) => {
    if (Math.abs(sine) < MOST_LEAN) out.push({ dir, lean: sine / Math.sqrt(1 - sine * sine) })
  }
  leaning(level, dot(mean, level))

  // The same draws each time: a region found again is found the same.
  let seed = 12345
  const draw = (): Vec3 => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    const i = Math.floor((seed / 2147483648) * r.n) * 3
    return [r.m[i], r.m[i + 1], r.m[i + 2]]
  }
  const judges = Math.min(JUDGES, r.n)
  let top: { dir: Vec3; sine: number; score: number } | null = null
  for (let t = 0; t < TRIALS; t++) {
    const [a, b, c] = [draw(), draw(), draw()]
    // Through two with no lean, and through three with theirs.
    for (const [x, y] of [[a, b], [[b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]]] as [Vec3, Vec3][]) {
      const w: Vec3 = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]]
      const l = Math.hypot(...w)
      if (l < 0.05) continue
      const dir = scale(w, 1 / l)
      const sine = x === a ? 0 : dot(a, dir)
      if (Math.abs(sine) > MOST_LEAN) continue
      let score = 0
      for (let j = 0; j < judges; j++) {
        const i = Math.floor((j * r.n) / judges) * 3
        if (Math.abs(r.m[i] * dir[0] + r.m[i + 1] * dir[1] + r.m[i + 2] * dir[2] - sine) < ON_CIRCLE) score++
      }
      // Of two that hold as many, the more upright.
      score *= 1 - 0.1 * Math.abs(sine)
      if (!top || score > top.score) top = { dir, sine, score }
    }
  }
  if (top) leaning(top.dir, top.sine)
  return out
}
