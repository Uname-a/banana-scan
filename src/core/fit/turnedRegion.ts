// SPDX-License-Identifier: AGPL-3.0-only
// The axis a region of the scan is turned about, whatever its profile: a
// cylinder's or a cone's wall, a groove, a face with the step beside it, a
// curved flank no element is fitted to.
//
// Started from the normals — every normal of a turned surface meets the axis,
// a linear condition on the axis's line coordinates (Pottmann and Wallner,
// Computational Line Geometry) — and settled on the points themselves, which
// are the better by far on a noisy scan: the axis that folds them onto the
// thinnest half profile (see profileCells).
//
// Three shapes have no one axis, and are said so rather than answered: a
// ball is turned about every line through its middle, a flat face about
// every line square to it, and a surface that is not turned about none. In
// between lie the ones that have an axis the scan barely tells, a shallow
// piece of a wide turn above all: those are answered, marked as a guess.

import type { MeshGraph, Vec3 } from '../types'
import { add, addScaled, cross, dot, len, normalize, scale, sub } from '../vec'
import { orthoBasis, solveLinear, symmetricEigen3 } from './linalg'
import { turnedApart, type Apart } from './partsAgree'
import { agreeWithin, cellFor, foldedFor, FIRST_LOOK, regionPoints, solveCells, spreadOf, thinned, type Folded, type RegionPoints, type Solved } from './profileCells'

/** Why a region has no answer. */
export type NoFinding =
  /** Flat: turned about any line square to it, pulled along any in it. */
  | 'flat'
  /** A ball: every line through its middle is an axis. */
  | 'ball'
  /** Not one shape of the kind: not turned, or not pulled one way. */
  | 'none'
  /** Turned, it may be, but over too little of a turn to say about what. */
  | 'shallow'
  /** Too few points. */
  | 'few'
  /** Two walls opposite each other alone. */
  | 'opposite'

export interface Finding {
  /** A point on the line, in the middle of the region along it. */
  at: Vec3
  dir: Vec3
  /** How far the region reaches along it, mm. */
  length: number
  /** How far the points that agree stand off the shape found, mm RMS, and
   *  how far their normals turn off what it asks of them, degrees RMS. */
  spreadMm: number
  spreadDeg: number
  /** The share of the region that agrees, 0 to 1, and the points read. */
  share: number
  points: number
  /** The standard error of the line, from the scatter and from how far the
   *  region's own parts stand apart: beside itself in the region's middle, mm
   *  (nothing for a direction, which has no place), and in its direction,
   *  degrees. */
  errorMm: number
  errorDeg: number
  /** The scan tells it so weakly that it is a guess. */
  guess: boolean
  /** Whether the parts of the region bear the answer out: they `agree`; they
   *  are `apart`, each telling a line or a lean of its own, and the answer
   *  lies between them; or nothing in the region says (`unchecked`). */
  parts: 'agree' | 'apart' | 'unchecked'
}

export interface TurnedAxis extends Finding {
  /** How much of a turn the region covers, degrees. */
  turnDeg: number
}

const DEG = Math.PI / 180
/** Fewer points tell nothing. */
export const LEAST_POINTS = 24
/** An answer whose standard error is past these is a guess… */
export const GUESS_MM = 0.05
export const GUESS_DEG = 0.2
/** …and past these none at all. */
const NONE_DEG = 10
/** An axis further off than this many times the region's size is no axis:
 *  every wall pulled straight is turned about one far enough away. */
const FAR = 30
/** Less of a turn than this, and tipping the axis by ten degrees bends the
 *  surface by less than its scatter: nothing is told, not even a guess. */
const LEAST_TURN_DEG = 15
/** Less of the region than this on the shape, and it is another shape. */
export const LEAST_SHARE = 0.6
/** A normal further than this off what the shape asks is another surface's. */
export const OFF_DEG = 20
/** A plainer shape that fits this nearly as well is the one it is. */
const AS_GOOD = 1.15
/** The least scatter reckoned with, mm: a tessellated part has none, and its
 *  errors would come out as nothing. */
export const LEAST_SCATTER = 0.002

/** The axis the vertices are turned about, or why there is none. `starts`:
 *  directions worth trying, an element's own axis; `like`: the way the
 *  answer should point where either would do. */
export function turnedAxis(g: MeshGraph, vertices: Uint32Array, starts: readonly Vec3[] = [], like: Vec3 | null = null): TurnedAxis | { why: NoFinding } {
  const r = regionPoints(g, vertices)
  if (r.n < LEAST_POINTS || !(r.size > 0)) return { why: 'few' }
  const few = thinned(r, FIRST_LOOK)
  const plain = plainer(r)

  let best: (Settled & { mid: number }) | null = null
  const lines = [...starts.map((d) => lineAlong(few, d)), ...linesByNormals(few)].filter((l) => l !== null)
  for (const line of lines) {
    const s = settle(few, cellFor(few), line, 6)
    const mid = spreadOf(s.solved.off, s.all)
    if (!best || mid < best.mid) best = { ...s, mid }
  }
  if (!best) return { why: plain.flat < plain.ball ? 'flat' : 'none' }
  const s = settle(r, cellFor(r), best.line, 40)
  const { at, dir } = s.line

  // What agrees, measured the same for every point of the region.
  const near = agreeWithin(r)
  let n = 0
  let mm = 0
  let deg = 0
  let lo = Infinity
  let hi = -Infinity
  const round = new Set<number>()
  for (let i = 0; i < r.n; i++) {
    const h = r.p[i * 3] * dir[0] + r.p[i * 3 + 1] * dir[1] + r.p[i * 3 + 2] * dir[2]
    // Not a number where the normal passes the axis by, or a cell is bare.
    if (!(Math.abs(s.solved.off[i]) <= near)) continue
    n++
    mm += s.solved.off[i] ** 2
    deg += s.miss[i] ** 2
    lo = Math.min(lo, h)
    hi = Math.max(hi, h)
    round.add(Math.round(((s.phi[i] + Math.PI) / DEG) * 2) % 720)
  }
  const share = n / r.n
  const spreadMm = Math.sqrt(mm / Math.max(1, n))
  const loose = Math.max(Math.min(spreadMm, near), r.noise ?? 0, 0.01)
  // The plainer shapes first: a ball or a flat face folds as thin round many
  // axes, and any of them would look like an answer.
  if (plain.flat <= AS_GOOD * loose) return { why: 'flat' }
  if (plain.ball <= AS_GOOD * loose) return { why: 'ball' }
  if (share < LEAST_SHARE) return { why: 'none' }

  const scatter = Math.max(spreadMm, LEAST_SCATTER)
  const cov = s.solved.cov
  const scatterDeg = (scatter * Math.sqrt(largest(cov[2][2], cov[3][3], cov[2][3]))) / r.size / DEG
  const scatterMm = scatter * Math.sqrt(largest(cov[0][0], cov[1][1], cov[0][1]))
  // Flat faces square to the axis and nothing else, one behind the other:
  // the direction is told, the place is not.
  let along = 0
  for (let i = 0; i < r.n; i++) along += Math.abs(r.m[i * 3] * dir[0] + r.m[i * 3 + 1] * dir[1] + r.m[i * 3 + 2] * dir[2]) / r.n
  if (along > 0.98) return { why: 'flat' }
  if (len(at) > FAR * r.size) return { why: 'none' }
  const turnDeg = covered(round)
  if (turnDeg < LEAST_TURN_DEG || !(scatterDeg < NONE_DEG) || !(scatterMm < r.size)) return { why: 'shallow' }
  const way = pointed(dir, like)
  const { errorMm, errorDeg, apart } = widened(scatterMm, scatterDeg, turnedApart(r, s.f, s.phi, s.use, cellFor(r), scatter, turnDeg))
  // Parts that far off one another are of no one axis.
  if (errorDeg > NONE_DEG || errorMm > r.size) return { why: 'none' }
  const h0 = dot(at, dir)
  return {
    at: add(r.middle, addScaled(at, dir, (lo + hi) / 2 - h0)),
    dir: way,
    length: hi - lo,
    spreadMm,
    spreadDeg: Math.sqrt(deg / Math.max(1, n)) / DEG,
    share,
    points: n,
    errorMm,
    errorDeg,
    guess: errorMm > GUESS_MM || errorDeg > GUESS_DEG,
    parts: apart ? 'apart' : 'agree',
    turnDeg,
  }
}

/** How much of a turn the angles seen cover, degrees: a whole one less the
 *  gaps, a gap being wider than 15° and than three of the mesh's own steps.
 *  `seen`: the half degrees something lies at. */
function covered(seen: ReadonlySet<number>): number {
  const at = [...seen].sort((a, b) => a - b)
  const least = Math.max(30, (3 * 720) / at.length)
  let gaps = 0
  at.forEach((a, i) => {
    const gap = (i + 1 < at.length ? at[i + 1] : at[0] + 720) - a
    if (gap > least) gaps += gap
  })
  return (720 - gaps) / 2
}

/** The larger root of a symmetric 2 × 2. */
export function largest(a: number, b: number, c: number): number {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return Infinity
  return Math.max(0, (a + b) / 2 + Math.hypot((a - b) / 2, c))
}

/** An error with what the parts are apart by, and whether they are what makes
 *  the answer a guess. */
export function widened(mm: number, deg: number, apart: Apart): { errorMm: number; errorDeg: number; apart: boolean } {
  const errorMm = Math.max(mm * apart.factor, Math.hypot(mm, apart.mm))
  const errorDeg = Math.max(deg * apart.factor, Math.hypot(deg, apart.deg))
  return { errorMm, errorDeg, apart: (errorMm > GUESS_MM && errorMm > 2 * mm) || (errorDeg > GUESS_DEG && errorDeg > 2 * deg) }
}

/** A line has two ways to point: as `like` does, else up its largest axis,
 *  so that a line found again points as it did. */
export function pointed(dir: Vec3, like: Vec3 | null): Vec3 {
  const k = [0, 1, 2].reduce((m, i) => (Math.abs(dir[i]) > Math.abs(dir[m]) + 1e-6 ? i : m), 0)
  return (like ? dot(dir, like) : dir[k]) < 0 ? scale(dir, -1) : dir
}

interface Line {
  at: Vec3
  dir: Vec3
}

interface Settled {
  line: Line
  solved: Solved
  use: Uint8Array
  all: Uint8Array
  phi: Float64Array
  /** How far each normal passes the axis by, radians. */
  miss: Float64Array
  f: Folded
}

/** The axis moved until the half profile is as thin as it gets. */
function settle(r: RegionPoints, cell: number, from: Line, most: number): Settled {
  let line = from
  const all = new Uint8Array(r.n).fill(1)
  let use = all
  const f = foldedFor(r.n, 4)
  const phi = new Float64Array(r.n)
  const miss = new Float64Array(r.n)
  let solved!: Solved
  for (let round = 0; round < most; round++) {
    const { at, dir } = line
    const [u, v] = orthoBasis(dir)
    for (let i = 0; i < r.n; i++) {
      const w: Vec3 = [r.p[i * 3] - at[0], r.p[i * 3 + 1] - at[1], r.p[i * 3 + 2] - at[2]]
      const m: Vec3 = [r.m[i * 3], r.m[i * 3 + 1], r.m[i * 3 + 2]]
      const h = dot(w, dir)
      const [a, b] = [dot(w, u), dot(w, v)]
      const rho = Math.hypot(a, b)
      const [c, s] = rho > 0 ? [a / rho, b / rho] : [1, 0]
      phi[i] = Math.atan2(b, a)
      f.x[i] = rho
      f.y[i] = h
      const [mu, mv, md] = [dot(m, u), dot(m, v), dot(m, dir)]
      const out = mu * c + mv * s
      miss[i] = Math.asin(Math.min(1, Math.abs(mv * c - mu * s)))
      const l = Math.hypot(out, md)
      const good = l > 0 && miss[i] < OFF_DEG * DEG
      f.nx[i] = good ? out / l : 0
      f.ny[i] = good ? md / l : 0
      // The axis put aside by a and b, and tipped by c and d — over the
      // region's size, so that all four are millimetres.
      const o = i * 4
      f.dx[o] = -c
      f.dx[o + 1] = -s
      f.dx[o + 2] = (-h * c) / r.size
      f.dx[o + 3] = (-h * s) / r.size
      f.dy[o + 2] = a / r.size
      f.dy[o + 3] = b / r.size
    }
    // Two passes to a step: what lies far off the first is left out of the
    // second.
    solved = solveCells(f, cell, use)
    const sd = Math.max(spreadOf(solved.off, all), 1e-6)
    use = new Uint8Array(r.n)
    for (let i = 0; i < r.n; i++) use[i] = Math.abs(solved.off[i]) <= 3 * sd ? 1 : 0
    solved = solveCells(f, cell, use)
    const most = r.size * 0.3
    const [a, b, c, d] = solved.step.map((x) => Math.min(most, Math.max(-most, x)))
    const moved = add(add(at, scale(u, a)), scale(v, b))
    const dirNew = normalize(add(add(dir, scale(u, c / r.size)), scale(v, d / r.size)))!
    // Told at the region's middle, where it is steadiest.
    line = { at: addScaled(moved, dirNew, -dot(moved, dirNew)), dir: dirNew }
    if (Math.hypot(a, b, c, d) < 1e-6 * r.size) break
  }
  return { line, solved, use, all, phi, miss, f }
}

/** The line along `dir` the normals come nearest to all meeting. */
function lineAlong(r: RegionPoints, dir: Vec3): Line | null {
  const d = normalize(dir)
  if (!d) return null
  const [u, v] = orthoBasis(d)
  let [aa, ab, bb, ra, rb] = [0, 0, 0, 0, 0]
  for (let i = 0; i < r.n; i++) {
    const p: Vec3 = [r.p[i * 3], r.p[i * 3 + 1], r.p[i * 3 + 2]]
    const m: Vec3 = [r.m[i * 3], r.m[i * 3 + 1], r.m[i * 3 + 2]]
    // Square to the normal's own shadow, a line in the plane across d.
    const [tu, tv] = [-dot(m, v), dot(m, u)]
    const e = tu * dot(p, u) + tv * dot(p, v)
    aa += tu * tu
    ab += tu * tv
    bb += tv * tv
    ra += tu * e
    rb += tv * e
  }
  const x = solveLinear(2, Float64Array.from([aa + 1e-9, ab, ab, bb + 1e-9]), Float64Array.from([ra, rb]))
  return x ? { at: add(scale(u, x[0]), scale(v, x[1])), dir: d } : null
}

/** Lines the normals all but meet: the axis's line coordinates (dir, moment)
 *  for which m · (dir × p) + m · moment is least over the region, the moment
 *  solved for first. Each way the direction could lie is given — for a flank
 *  that is nearly a cylinder, a cone or a disc the least is not always the
 *  one — and the way the normals scatter least along. */
function linesByNormals(r: RegionPoints): (Line | null)[] {
  const weight = new Float64Array(r.n).fill(1)
  const out: (Line | null)[] = []
  for (let round = 0; round < 3; round++) {
    const mm = new Float64Array(9)
    const mt = new Float64Array(9)
    const tt = new Float64Array(9)
    const rows = new Float64Array(6)
    const row = (i: number) => {
      const p: Vec3 = [r.p[i * 3] / r.size, r.p[i * 3 + 1] / r.size, r.p[i * 3 + 2] / r.size]
      const m: Vec3 = [r.m[i * 3], r.m[i * 3 + 1], r.m[i * 3 + 2]]
      const t = cross(p, m)
      for (let k = 0; k < 3; k++) [rows[k], rows[3 + k]] = [m[k], t[k]]
    }
    for (let i = 0; i < r.n; i++) {
      row(i)
      for (let a = 0; a < 3; a++) {
        for (let b = 0; b < 3; b++) {
          mm[a * 3 + b] += weight[i] * rows[a] * rows[b]
          mt[a * 3 + b] += weight[i] * rows[a] * rows[3 + b]
          tt[a * 3 + b] += weight[i] * rows[3 + a] * rows[3 + b]
        }
      }
    }
    // mm turned over, the ways it says nothing of left out: along a
    // cylinder's axis no normal has a part.
    const e = symmetricEigen3(mm)
    const inverse = new Float64Array(9)
    e.values.forEach((value, j) => {
      if (value < 0.003 * e.values[2]) return
      for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) inverse[a * 3 + b] += (e.vectors[j][a] * e.vectors[j][b]) / value
    })
    const solve = new Float64Array(9)
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) for (let k = 0; k < 3; k++) solve[a * 3 + b] -= inverse[a * 3 + k] * mt[k * 3 + b]
    const left = tt.slice()
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) for (let k = 0; k < 3; k++) left[a * 3 + b] += mt[k * 3 + a] * solve[k * 3 + b]
    for (const a of [0, 1, 2]) for (let b = 0; b < a; b++) left[a * 3 + b] = left[b * 3 + a] = (left[a * 3 + b] + left[b * 3 + a]) / 2
    const ways = symmetricEigen3(left).vectors
    const lineOf = (dir: Vec3): Line => {
      const moment: Vec3 = [0, 1, 2].map((a) => solve[a * 3] * dir[0] + solve[a * 3 + 1] * dir[1] + solve[a * 3 + 2] * dir[2]) as Vec3
      return { at: scale(cross(dir, moment), r.size), dir }
    }
    if (round === 2) out.push(...ways.map(lineOf))
    if (round === 0) out.push(lineAlong(r, e.vectors[0]), lineOf(ways[0]))
    // Normals that pass the first line by far belong to something else.
    const { at, dir } = lineOf(ways[0])
    for (let i = 0; i < r.n; i++) {
      const p: Vec3 = [r.p[i * 3], r.p[i * 3 + 1], r.p[i * 3 + 2]]
      const across = cross(dir, sub(p, at))
      const l = len(across)
      const off = l > 0 ? (r.m[i * 3] * across[0] + r.m[i * 3 + 1] * across[1] + r.m[i * 3 + 2] * across[2]) / l : 0
      weight[i] = 1 / (1 + (off / 0.1) ** 2)
    }
  }
  return out
}

/** How near the region is to a flat face and to a ball, mm: the middle of
 *  the distances off each. */
export function plainer(r: RegionPoints): { flat: number; ball: number } {
  let use = new Uint8Array(r.n).fill(1)
  const off = new Float64Array(r.n)
  let flat = Infinity
  for (let round = 0; round < 4; round++) {
    const mean: Vec3 = [0, 0, 0]
    const c = new Float64Array(9)
    let n = 0
    for (let i = 0; i < r.n; i++) if (use[i] && ++n) for (let k = 0; k < 3; k++) mean[k] += r.p[i * 3 + k]
    for (let k = 0; k < 3; k++) mean[k] /= n
    for (let i = 0; i < r.n; i++) if (use[i]) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) c[a * 3 + b] += (r.p[i * 3 + a] - mean[a]) * (r.p[i * 3 + b] - mean[b])
    const m = symmetricEigen3(c).vectors[0]
    for (let i = 0; i < r.n; i++) off[i] = (r.p[i * 3] - mean[0]) * m[0] + (r.p[i * 3 + 1] - mean[1]) * m[1] + (r.p[i * 3 + 2] - mean[2]) * m[2]
    flat = rootMean(off, use)
    use = within(off, use)
  }
  use = new Uint8Array(r.n).fill(1)
  let ball = Infinity
  for (let round = 0; round < 4; round++) {
    // |p|² = 2 c·p + k, in units of the region's size.
    const a = new Float64Array(16)
    const b = new Float64Array(4)
    for (let i = 0; i < r.n; i++) {
      if (!use[i]) continue
      const row = [r.p[i * 3] / r.size, r.p[i * 3 + 1] / r.size, r.p[i * 3 + 2] / r.size, 1]
      const e = row[0] ** 2 + row[1] ** 2 + row[2] ** 2
      for (let x = 0; x < 4; x++) {
        b[x] += row[x] * e
        for (let y = 0; y < 4; y++) a[x * 4 + y] += row[x] * row[y]
      }
    }
    const s = solveLinear(4, a, b)
    if (!s) break
    const c = [s[0] / 2, s[1] / 2, s[2] / 2]
    const radius = Math.sqrt(Math.max(0, s[3] + c[0] ** 2 + c[1] ** 2 + c[2] ** 2))
    for (let i = 0; i < r.n; i++) off[i] = (Math.hypot(r.p[i * 3] / r.size - c[0], r.p[i * 3 + 1] / r.size - c[1], r.p[i * 3 + 2] / r.size - c[2]) - radius) * r.size
    ball = rootMean(off, use)
    // Two rings of points lie on a ball as well: its normals tell it.
    let turned = 0
    for (let i = 0; i < r.n; i++) {
      const w = [r.p[i * 3] / r.size - c[0], r.p[i * 3 + 1] / r.size - c[1], r.p[i * 3 + 2] / r.size - c[2]]
      turned += Math.abs(w[0] * r.m[i * 3] + w[1] * r.m[i * 3 + 1] + w[2] * r.m[i * 3 + 2]) / Math.max(1e-9, Math.hypot(...w))
    }
    if (turned / r.n < Math.cos(OFF_DEG * 0.5 * DEG)) return { flat, ball: Infinity }
    use = within(off, use)
  }
  return { flat, ball }
}

function rootMean(off: Float64Array, use: Uint8Array): number {
  let s = 0
  let n = 0
  for (let i = 0; i < off.length; i++) if (use[i] && ++n) s += off[i] ** 2
  return Math.sqrt(s / Math.max(1, n))
}

/** What lies within three deviations — unless that is not most of it: then
 *  the shape is not this one, and trimming must not make it so. */
function within(off: Float64Array, use: Uint8Array): Uint8Array<ArrayBuffer> {
  const sd = 3 * spreadOf(off, use)
  const next = new Uint8Array(off.length)
  let n = 0
  for (let i = 0; i < off.length; i++) if (Math.abs(off[i]) <= sd) n += next[i] = 1
  return n > 0.9 * off.length ? next : new Uint8Array(off.length).fill(1)
}
