// SPDX-License-Identifier: AGPL-3.0-only
// What the two finders over a region share — the axis it is turned about
// (turnedRegion) and the way it is pulled (pulledRegion). Both ask the same
// question: which way of looking at the region folds all of its points onto
// one thin curve? Round an axis the curve is the half profile, along a pull
// it is the outline. The curve itself is not known and not wanted, so it is
// taken out of the least squares: the folded points are parted into small
// cells, each with a curve of its own (a parabola along the cell), and the
// axis or the direction is moved by what is left once those have had their
// share. That is why neither a radius nor a shape is asked for, and why the
// answer comes with an honest standard error — what the free curve could
// explain as well counts for nothing.

import type { MeshGraph, Vec3 } from '../types'
import { kthSmallest, symmetricEigenN } from './linalg'

/** The most points a region is read on; more are taken evenly out of it. */
const MOST_POINTS = 150_000
/** Normals are averaged with neighbours that face within this of them. */
const ALIKE_COS = Math.cos((30 * Math.PI) / 180)
/** Rounds of it: noise of a tenth of the mesh's edge turns a single vertex's
 *  own normal by some 8°. */
const NORMAL_PASSES = 4

/** A region as the finders read it. */
export interface RegionPoints {
  n: number
  /** Relative to `middle`, packed x y z. */
  p: Float64Array
  /** Unit normals, averaged, packed x y z; zero where there is none. */
  m: Float64Array
  middle: Vec3
  /** The root mean square distance from the middle, mm. */
  size: number
  /** The scan's own noise, mm, off each vertex and its neighbours; null
   *  where too little of the region has all its neighbours in it. */
  noise: number | null
}

/** The vertices of a region with normals of the region alone — a rim's
 *  vertex never takes the lean of the face beyond the rim. */
export function regionPoints(g: MeshGraph, vertices: Uint32Array): RegionPoints {
  const local = new Int32Array(g.vertexCount).fill(-1)
  const own: number[] = []
  for (const v of vertices) if (local[v] < 0) local[v] = own.push(v) - 1
  const all = own.length
  let normals = new Float64Array(all * 3)
  const { positions: q, indices } = g
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t], indices[t + 1], indices[t + 2]]
    if (local[a] < 0 || local[b] < 0 || local[c] < 0) continue
    const [ux, uy, uz] = [q[b * 3] - q[a * 3], q[b * 3 + 1] - q[a * 3 + 1], q[b * 3 + 2] - q[a * 3 + 2]]
    const [vx, vy, vz] = [q[c * 3] - q[a * 3], q[c * 3 + 1] - q[a * 3 + 1], q[c * 3 + 2] - q[a * 3 + 2]]
    const cr = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
    for (const v of [a, b, c]) for (let k = 0; k < 3; k++) normals[local[v] * 3 + k] += cr[k]
  }
  const unit = (a: Float64Array) => {
    for (let i = 0; i < a.length; i += 3) {
      const l = Math.hypot(a[i], a[i + 1], a[i + 2])
      if (l > 0) for (let k = 0; k < 3; k++) a[i + k] /= l
    }
  }
  unit(normals)
  // A marking of loose points holds no triangle: the scan's own normals.
  for (let i = 0; i < all; i++) {
    if (normals[i * 3] || normals[i * 3 + 1] || normals[i * 3 + 2]) continue
    for (let k = 0; k < 3; k++) normals[i * 3 + k] = g.normals[own[i] * 3 + k]
  }
  const noise = noiseOf(g, own, local, normals)
  for (let pass = 0; pass < NORMAL_PASSES; pass++) {
    const next = normals.slice()
    for (let i = 0; i < all; i++) {
      for (let e = g.adjOffsets[own[i]]; e < g.adjOffsets[own[i] + 1]; e++) {
        const j = local[g.adjList[e]]
        if (j < 0) continue
        const [x, y, z] = [normals[j * 3], normals[j * 3 + 1], normals[j * 3 + 2]]
        if (x * normals[i * 3] + y * normals[i * 3 + 1] + z * normals[i * 3 + 2] < ALIKE_COS) continue
        next[i * 3] += x
        next[i * 3 + 1] += y
        next[i * 3 + 2] += z
      }
    }
    unit(next)
    normals = next
  }
  const step = Math.max(1, all / MOST_POINTS)
  const n = Math.floor(all / step)
  const p = new Float64Array(n * 3)
  const m = new Float64Array(n * 3)
  const middle: Vec3 = [0, 0, 0]
  for (let i = 0; i < n; i++) {
    const s = Math.floor(i * step)
    for (let k = 0; k < 3; k++) {
      p[i * 3 + k] = q[own[s] * 3 + k]
      m[i * 3 + k] = normals[s * 3 + k]
      middle[k] += p[i * 3 + k] / n
    }
  }
  let sum = 0
  for (let i = 0; i < p.length; i++) {
    p[i] -= middle[i % 3]
    sum += p[i] * p[i]
  }
  return { n, p, m, middle, size: Math.sqrt(sum / Math.max(1, n)), noise }
}

/** Every so-manieth point of a region, for a first look at it. */
export function thinned(r: RegionPoints, most: number): RegionPoints {
  if (r.n <= most) return r
  const p = new Float64Array(most * 3)
  const m = new Float64Array(most * 3)
  for (let i = 0; i < most; i++) {
    const s = Math.floor((i * r.n) / most) * 3
    p.set(r.p.subarray(s, s + 3), i * 3)
    m.set(r.m.subarray(s, s + 3), i * 3)
  }
  return { ...r, n: most, p, m }
}

/** How far a vertex stands off its neighbours' mean, less how far they stand
 *  off theirs: a smooth surface's curve cancels, the scatter stays. On an
 *  even mesh of sixes that is 1.36 times each vertex's own. */
const TWICE_TAKEN = 1.36

function noiseOf(g: MeshGraph, own: number[], local: Int32Array, normals: Float64Array): number | null {
  const off = new Float64Array(own.length).fill(NaN)
  for (let i = 0; i < own.length; i++) {
    const [from, to] = [g.adjOffsets[own[i]], g.adjOffsets[own[i] + 1]]
    if (to - from < 4) continue
    let s = 0
    let inside = true
    for (let e = from; e < to && inside; e++) {
      const w = g.adjList[e]
      if (local[w] < 0) inside = false
      for (let k = 0; k < 3; k++) s += (g.positions[w * 3 + k] - g.positions[own[i] * 3 + k]) * normals[i * 3 + k]
    }
    if (inside) off[i] = s / (to - from)
  }
  const left: number[] = []
  for (let i = 0; i < own.length; i++) {
    if (Number.isNaN(off[i])) continue
    let s = 0
    let n = 0
    for (let e = g.adjOffsets[own[i]]; e < g.adjOffsets[own[i] + 1]; e++) {
      const w = off[local[g.adjList[e]]]
      if (Number.isNaN(w)) n = -1e9
      s += w
      n++
    }
    if (n > 0) left.push(Math.abs(off[i] - s / n))
  }
  if (left.length < 30) return null
  const a = Float64Array.from(left)
  return (1.4826 * kthSmallest(a, a.length >> 1)) / TWICE_TAKEN
}

/** The region folded: where each point falls on the sheet, which way the
 *  surface faces there (a unit pair; zero: not to be used), and how the
 *  place moves with each of the `k` unknowns — dx and dy, k to a point. */
export interface Folded {
  x: Float64Array
  y: Float64Array
  nx: Float64Array
  ny: Float64Array
  dx: Float64Array
  dy: Float64Array
  k: number
}

export const foldedFor = (n: number, k: number): Folded => ({
  x: new Float64Array(n),
  y: new Float64Array(n),
  nx: new Float64Array(n),
  ny: new Float64Array(n),
  dx: new Float64Array(n * k),
  dy: new Float64Array(n * k),
  k,
})

export interface Solved {
  /** The unknowns' change that folds the points thinnest. */
  step: number[]
  /** Their covariance for a scatter of one millimetre; infinite entries on
   *  the diagonal where the points say nothing. */
  cov: number[][]
  /** Each point's distance off its cell's curve, mm; NaN where it is not
   *  used or stands alone. */
  off: Float64Array
  /** Which way the curve faces where the points used lie: the weight of
   *  facings along and across, as a 2 × 2 scatter [xx, xy, yy]. */
  facing: [number, number, number]
  cells: number
  /** How much the squared distances off the curves shrink by that change,
   *  mm², and over how many unknowns that are told: a scatter's square to
   *  each where the points only scatter. */
  gain: number
  rank: number
}

/** The curve's own freedoms in a cell. */
const CURVE = 3
/** A cell with fewer points says nothing. */
const CELL_POINTS = 6
/** Cells are parted by which way the surface faces as well, so that the two
 *  sides of a thin wall, or of a corner, are two curves. */
const SECTORS = 8
/** An unknown that a millimetre of moves the points by less than a ten
 *  thousandth of one, on the root mean square, is not told by them. */
const SAYS_NOTHING = 1e-8

/** One step of the least squares with the curve taken out. `use`: which
 *  points count; the others are only measured against their cell's curve. */
export function solveCells(f: Folded, cell: number, use: Uint8Array): Solved {
  const n = f.x.length
  const k = f.k
  const ids = new Map<number, number>()
  const of = new Int32Array(n).fill(-1)
  for (let i = 0; i < n; i++) {
    if (f.nx[i] === 0 && f.ny[i] === 0) continue
    const sector = Math.floor(((Math.atan2(f.ny[i], f.nx[i]) + Math.PI) / (2 * Math.PI)) * SECTORS) % SECTORS
    const key = ((Math.floor(f.x[i] / cell) + 1e4) * 2e4 + Math.floor(f.y[i] / cell) + 1e4) * SECTORS + sector
    let c = ids.get(key)
    if (c === undefined) ids.set(key, (c = ids.size))
    of[i] = c
  }
  const cells = ids.size
  // Each cell's middle and the way it faces.
  const mid = new Float64Array(cells * 5)
  for (let i = 0; i < n; i++) {
    const c = of[i] * 5
    if (c < 0 || !use[i]) continue
    mid[c]++
    mid[c + 1] += f.x[i]
    mid[c + 2] += f.y[i]
    mid[c + 3] += f.nx[i]
    mid[c + 4] += f.ny[i]
  }
  for (let c = 0; c < mid.length; c += 5) {
    if (mid[c] < CELL_POINTS) continue
    mid[c + 1] /= mid[c]
    mid[c + 2] /= mid[c]
    const l = Math.hypot(mid[c + 3], mid[c + 4]) || 1
    mid[c + 3] /= l
    mid[c + 4] /= l
  }
  // The normal equations of the curve (1, s, s²), of the unknowns, and
  // between the two; the last column is the distance itself.
  const w = CURVE + k + 1
  const sums = new Float64Array(cells * w * w)
  const row = new Float64Array(w)
  const fill = (i: number, c: number) => {
    const [mx, my, nx, ny] = [mid[c + 1], mid[c + 2], mid[c + 3], mid[c + 4]]
    const [ex, ey] = [f.x[i] - mx, f.y[i] - my]
    const s = (ey * nx - ex * ny) / cell
    row[0] = 1
    row[1] = s
    row[2] = s * s
    for (let j = 0; j < k; j++) row[CURVE + j] = f.dx[i * k + j] * nx + f.dy[i * k + j] * ny
    row[w - 1] = ex * nx + ey * ny
  }
  for (let i = 0; i < n; i++) {
    if (of[i] < 0 || !use[i] || mid[of[i] * 5] < CELL_POINTS) continue
    fill(i, of[i] * 5)
    const at = of[i] * w * w
    for (let a = 0; a < w; a++) for (let b = a; b < w; b++) sums[at + a * w + b] += row[a] * row[b]
  }
  // The curve swept out of each cell: what is left is the unknowns' own.
  const left = new Float64Array((k + 1) * (k + 1))
  const facing: [number, number, number] = [0, 0, 0]
  let points = 0
  for (let c = 0; c < cells; c++) {
    const many = mid[c * 5]
    if (many < CELL_POINTS) continue
    points += many
    const [nx, ny] = [mid[c * 5 + 3], mid[c * 5 + 4]]
    facing[0] += many * nx * nx
    facing[1] += many * nx * ny
    facing[2] += many * ny * ny
    const at = c * w * w
    for (let a = 0; a < CURVE; a++) {
      const pivot = sums[at + a * w + a]
      // Too few places along the cell for a slope or a bend: none is taken.
      if (!(pivot > many * (a === 0 ? 0 : a === 1 ? 0.01 : 0.002))) {
        for (let b = 0; b < w; b++) sums[at + a * w + b] = 0
        continue
      }
      for (let b = a + 1; b < w; b++) {
        const share = sums[at + a * w + b] / pivot
        for (let d = b; d < w; d++) sums[at + b * w + d] -= share * sums[at + a * w + d]
      }
    }
    for (let a = 0; a <= k; a++) for (let b = a; b <= k; b++) left[a * (k + 1) + b] += sums[at + (CURVE + a) * w + CURVE + b]
  }
  const nn = new Float64Array(k * k)
  for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) nn[a * k + b] = left[Math.min(a, b) * (k + 1) + Math.max(a, b)]
  const eigen = symmetricEigenN(k, nn)
  const step = new Array<number>(k).fill(0)
  const cov = Array.from({ length: k }, () => new Array<number>(k).fill(0))
  let gain = 0
  let rank = 0
  eigen.values.forEach((value, j) => {
    const v = eigen.vectors[j]
    if (!(value > SAYS_NOTHING * points)) {
      for (let a = 0; a < k; a++) if (Math.abs(v[a]) > 1e-3) cov[a][a] = Infinity
      return
    }
    let g = 0
    for (let a = 0; a < k; a++) g -= v[a] * left[a * (k + 1) + k]
    gain += (g * g) / value
    rank++
    for (let a = 0; a < k; a++) {
      step[a] += (g / value) * v[a]
      for (let b = 0; b < k; b++) cov[a][b] += (v[a] * v[b]) / value
    }
  })
  // How far each point stands off its cell's curve.
  const off = new Float64Array(n).fill(NaN)
  for (let i = 0; i < n; i++) {
    if (of[i] < 0 || mid[of[i] * 5] < CELL_POINTS) continue
    fill(i, of[i] * 5)
    const at = of[i] * w * w
    let e = row[w - 1]
    for (let a = 0; a < CURVE; a++) {
      const pivot = sums[at + a * w + a]
      if (pivot === 0) continue
      // The row is swept as the sums were.
      for (let b = a + 1; b < CURVE; b++) row[b] -= (sums[at + a * w + b] / pivot) * row[a]
      e -= (sums[at + a * w + w - 1] / pivot) * row[a]
    }
    off[i] = e
  }
  return { step, cov, off, facing, cells, gain, rank }
}

/** The middle of the distances off the curve, as a standard deviation. */
export function spreadOf(off: Float64Array, use: Uint8Array): number {
  const a = new Float64Array(off.length)
  let n = 0
  for (let i = 0; i < off.length; i++) if (use[i] && !Number.isNaN(off[i])) a[n++] = Math.abs(off[i])
  return n ? 1.4826 * kthSmallest(a, n >> 1, n) : Infinity
}

/** Points a start is tried on. */
export const FIRST_LOOK = 6000

/** A cell's width: fine enough that a parabola follows the profile, coarse
 *  enough that a cell holds some forty points and is wide against the noise. */
export function cellFor(r: RegionPoints): number {
  const along = Math.min(32, Math.max(5, Math.sqrt(r.n / 8)))
  return Math.max((3 * r.size) / along, 8 * (r.noise ?? 0), 1e-6)
}

/** Whether a point agrees with the shape found: within this of it, mm, or
 *  within four times the scan's own noise. */
export const agreeWithin = (r: RegionPoints): number => Math.max(0.1, 4 * (r.noise ?? 0))
