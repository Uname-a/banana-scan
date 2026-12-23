// SPDX-License-Identifier: AGPL-3.0-only
// The readouts of a texture: its roughness by the areal parameters of ISO
// 25178-2 — Sa, the mean of the absolute heights about the mean plane; Sq,
// their root mean square; Sz, the maximum height, highest peak plus deepest
// valley about the mean (so the peak to valley) — and what bears on
// printing it: the steepest slope and the narrowest feature.
//
// The narrowest feature is read from the autocorrelation's central peak
// (period.ts): its full width at half height in the direction it is
// narrowest, divided by √2. The autocorrelation of a feature is the feature
// laid over itself, √2 times wider than a Gaussian bump; so the figure is
// exactly the half-height width of a Gaussian bump, and for a sine of
// period p it is p / (3√2) ≈ 0.24 p. It is a typical width of the finest
// relief that carries real height, not of a single scratch; scanner noise
// new in every cell shows as a cell or less.

import { autocorrelation } from './period'
import type { HeightField, SurfaceStats } from './types'

/** SurfaceStats with the parts of Sz and what they were taken over. */
export interface SurfaceStatsFull extends SurfaceStats {
  /** Highest peak and deepest valley about the mean, mm (Sz = sp + sv). */
  sp: number
  sv: number
  /** The mean height, mm, and how many cells were read. */
  mean: number
  count: number
}

/** The readouts over the read cells of a field. Slopes are central
 *  differences (one-sided at an edge or beside an empty cell). */
export function surfaceStats(field: HeightField): SurfaceStatsFull {
  const { cols, rows, cell, heights } = field
  let s = 0
  let n = 0
  let lo = Infinity
  let hi = -Infinity
  for (const v of heights) {
    if (Number.isNaN(v)) continue
    s += v
    n++
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  if (!n) return { sa: 0, sq: 0, sz: 0, maxSlopeDeg: 0, narrowest: 0, sp: 0, sv: 0, mean: 0, count: 0 }
  const mean = s / n
  let sa = 0
  let sq = 0
  for (const v of heights) {
    if (Number.isNaN(v)) continue
    sa += Math.abs(v - mean)
    sq += (v - mean) ** 2
  }
  sa /= n
  sq = Math.sqrt(sq / n)

  const at = (c: number, r: number): number => heights[r * cols + c]
  const slope = (c: number, r: number, dc: number, dr: number): number => {
    const z = at(c, r)
    const fwd = c + dc < cols && r + dr < rows ? at(c + dc, r + dr) : Number.NaN
    const back = c - dc >= 0 && r - dr >= 0 ? at(c - dc, r - dr) : Number.NaN
    if (!Number.isNaN(fwd) && !Number.isNaN(back)) return (fwd - back) / (2 * cell)
    if (!Number.isNaN(fwd)) return (fwd - z) / cell
    if (!Number.isNaN(back)) return (z - back) / cell
    return 0
  }
  let steepest = 0
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (Number.isNaN(at(c, r))) continue
      const g = Math.hypot(slope(c, r, 1, 0), slope(c, r, 0, 1))
      if (g > steepest) steepest = g
    }
  }
  return {
    sa,
    sq,
    sz: hi - lo,
    maxSlopeDeg: (Math.atan(steepest) * 180) / Math.PI,
    narrowest: narrowestFeature(field),
    sp: hi - mean,
    sv: mean - lo,
    mean,
    count: n,
  }
}

/** The narrowest feature, mm: the autocorrelation's central peak's full
 *  width at half height, in its narrowest direction of 36, over √2. 0 for
 *  a flat field. */
export function narrowestFeature(field: HeightField): number {
  const ac = autocorrelation(field)
  const { lx, ly, values } = ac
  const w = 2 * lx + 1
  const get = (x: number, y: number): number => {
    const x0 = Math.floor(x)
    const y0 = Math.floor(y)
    if (x0 < -lx || y0 < -ly || x0 + 1 > lx || y0 + 1 > ly) return Number.NaN
    const fx = x - x0
    const fy = y - y0
    const i = (y0 + ly) * w + x0 + lx
    return (values[i] * (1 - fx) + values[i + 1] * fx) * (1 - fy) + (values[i + w] * (1 - fx) + values[i + w + 1] * fx) * fy
  }
  if (!(values[ly * w + lx] === 1) || Number.isNaN(get(0.5, 0.5))) return 0
  let best = Infinity
  for (let k = 0; k < 36; k++) {
    const th = (k * Math.PI) / 36
    const dx = Math.cos(th)
    const dy = Math.sin(th)
    let prev = 1
    for (let s = 0.25; ; s += 0.25) {
      const v = get(s * dx, s * dy)
      if (Number.isNaN(v)) break
      if (v < 0.5) {
        const half = s - 0.25 + (0.25 * (prev - 0.5)) / (prev - v)
        if (half < best) best = half
        break
      }
      prev = v
    }
  }
  if (!Number.isFinite(best)) return 0
  return (2 * best * field.cell) / Math.SQRT2
}
