// SPDX-License-Identifier: AGPL-3.0-only
// Height fields made by formula for the repeat, tile, quilt, cleanup and
// readout tests: a sine grid, a pyramid knurl, a lattice of any two
// vectors, ribs and smooth random noise, each turnable, with a seeded
// random source so every run sees the same field.

import type { HeightField, Period } from '../core/types'

export type V2 = [number, number]

/** A field `cols` × `rows` of `cell` mm whose heights are f at each cell's
 *  centre (x, y in mm). */
export function makeField(cols: number, rows: number, cell: number, f: (x: number, y: number) => number): HeightField {
  const heights = new Float32Array(cols * rows)
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) heights[r * cols + c] = f((c + 0.5) * cell, (r + 0.5) * cell)
  return { cols, rows, cell, heights }
}

/** A seeded uniform source on [0, 1) (mulberry32). */
export function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A normal deviate source from a uniform one (Box–Muller). */
export function normal(u: () => number): () => number {
  return () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u())
}

function turned(angleDeg: number): (x: number, y: number) => V2 {
  const a = (angleDeg * Math.PI) / 180
  const c = Math.cos(a)
  const s = Math.sin(a)
  return (x, y) => [x * c + y * s, -x * s + y * c]
}

/** Two crossed sines of period p, amplitude A each, turned by angleDeg. */
export function sineGrid(p: number, angleDeg: number, A = 0.1): (x: number, y: number) => number {
  const t = turned(angleDeg)
  return (x, y) => {
    const [u, v] = t(x, y)
    return A * (Math.sin((2 * Math.PI * u) / p) + Math.sin((2 * Math.PI * v) / p))
  }
}

/** Square pyramids p across, height A, turned by angleDeg: a knurl. */
export function pyramids(p: number, angleDeg: number, A = 0.2): (x: number, y: number) => number {
  const t = turned(angleDeg)
  const frac = (z: number): number => z - Math.floor(z)
  return (x, y) => {
    const [u, v] = t(x, y)
    return A * (1 - 2 * Math.max(Math.abs(frac(u / p) - 0.5), Math.abs(frac(v / p) - 0.5)))
  }
}

/** Ribs of spacing p whose crests run at angleDeg from u. */
export function ribs(p: number, angleDeg: number, A = 0.1): (x: number, y: number) => number {
  const a = (angleDeg * Math.PI) / 180
  const n: V2 = [-Math.sin(a), Math.cos(a)]
  return (x, y) => A * Math.sin((2 * Math.PI * (x * n[0] + y * n[1])) / p)
}

/** A pattern that repeats by exactly the lattice (a, b): cosines along the
 *  reciprocal vectors and their sum. */
export function lattice(a: V2, b: V2, A = 0.1): (x: number, y: number) => number {
  const det = a[0] * b[1] - a[1] * b[0]
  const ra: V2 = [b[1] / det, -b[0] / det]
  const rb: V2 = [-a[1] / det, a[0] / det]
  return (x, y) => {
    const pa = 2 * Math.PI * (x * ra[0] + y * ra[1])
    const pb = 2 * Math.PI * (x * rb[0] + y * rb[1])
    return A * (Math.cos(pa) + Math.cos(pb) + 0.5 * Math.cos(pa + pb))
  }
}

/** White noise smoothed by a Gaussian of `sigma` cells, scaled to a spread
 *  of 1. Smoothed over a margin and cut from it, so its opposite edges are
 *  unrelated (it does not tile). */
export function smoothNoise(cols: number, rows: number, sigma: number, seed: number): HeightField {
  const g = normal(rng(seed))
  const reach = Math.ceil(3 * sigma)
  const wc = cols + 2 * reach
  const wr = rows + 2 * reach
  const raw = new Float64Array(wc * wr)
  for (let i = 0; i < raw.length; i++) raw[i] = g()
  const k = new Float64Array(2 * reach + 1)
  for (let i = -reach; i <= reach; i++) k[i + reach] = Math.exp(-(i * i) / (2 * sigma * sigma))
  const pass = new Float64Array(wc * rows)
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < wc; c++) {
      let s = 0
      for (let j = -reach; j <= reach; j++) s += k[j + reach] * raw[(r + reach + j) * wc + c]
      pass[r * wc + c] = s
    }
  }
  const out = new Float64Array(cols * rows)
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let s = 0
      for (let i = -reach; i <= reach; i++) s += k[i + reach] * pass[r * wc + c + reach + i]
      out[r * cols + c] = s
    }
  }
  let m = 0
  for (const v of out) m += v
  m /= out.length
  let q = 0
  for (const v of out) q += (v - m) ** 2
  const sd = Math.sqrt(q / out.length)
  return { cols, rows, cell: 0.1, heights: Float32Array.from(out, (v) => (v - m) / sd) }
}

/** The largest error, as a share of the vector's length, with which each
 *  vector of one lattice basis is a whole combination of the other's — both
 *  ways round, so the two bases span the same lattice. */
export function latticeError(found: Period, truth: [V2, V2]): number {
  const worst = (basis: [V2, V2], vecs: V2[]): number => {
    const [a, b] = basis
    const det = a[0] * b[1] - a[1] * b[0]
    let e = 0
    for (const v of vecs) {
      const i = Math.round((v[0] * b[1] - v[1] * b[0]) / det)
      const j = Math.round((a[0] * v[1] - a[1] * v[0]) / det)
      const dx = v[0] - i * a[0] - j * b[0]
      const dy = v[1] - i * a[1] - j * b[1]
      e = Math.max(e, Math.hypot(dx, dy) / Math.hypot(v[0], v[1]))
    }
    return e
  }
  return Math.max(worst(truth, [found.a, found.b]), worst([found.a, found.b], truth))
}

/** Root mean square of a − b over cells where both are numbers. */
export function rmsDiff(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let s = 0
  let n = 0
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i]
    if (Number.isNaN(d)) continue
    s += d * d
    n++
  }
  return Math.sqrt(s / n)
}
