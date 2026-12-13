// SPDX-License-Identifier: AGPL-3.0-only
// Whether there is a texture to lift: how deep the relief is against the
// scan's scatter, how much of the grid is empty, whether the cells are fine
// enough for the repeat, and whether shape is left in what should be
// texture alone. Answered as numbers and short codes, which the panel and
// the agent word for themselves.
//
// The scatter adds to the texture's own spread as two independent things
// do, in quadrature: the texture's own RMS is what is left of the relief's
// when the noise's is taken off, so a relief of noise alone reads as no
// texture at all however tall its spikes. The long-wave part of a relief is
// read with the Gaussian filter of ISO 16610-21 at a cutoff wavelength (its
// sigma √(ln 2 / 2π²) of it, so a wave that long is halved), through the
// app's reliefGrid, which fits a plane under the Gaussian rather than
// averaging, so a lean at the field's edge is not taken for shape.

import { reliefGrid } from '../../../src/core/geometry/heightGrid'
import { fieldQuantiles, fieldStats, holeCells } from './heightField'
import type { HeightField, Period } from './types'

/** The Gaussian's sigma for a cutoff wavelength of one: a wave of the
 *  cutoff's length comes through the filter at half its height. */
export const CUTOFF_SIGMA = Math.sqrt(Math.LN2 / (2 * Math.PI * Math.PI))

/** Past this many cells of sigma the long waves are found on a coarser
 *  copy, at about this many of its cells. */
const COARSE_FROM = 4
const COARSE_SIGMA = 3

/** The mean of each k × k block of cells, the empty ones left out (a block
 *  with none empty), its centre where the block's middle is — the last
 *  block along each way short when k does not divide the field. */
function blockMean(f: HeightField, k: number): HeightField {
  const cols = Math.ceil(f.cols / k)
  const rows = Math.ceil(f.rows / k)
  const sum = new Float64Array(cols * rows)
  const got = new Uint32Array(cols * rows)
  for (let r = 0; r < f.rows; r++) {
    const R = Math.floor(r / k)
    for (let c = 0; c < f.cols; c++) {
      const h = f.heights[r * f.cols + c]
      if (Number.isNaN(h)) continue
      const i = R * cols + Math.floor(c / k)
      sum[i] += h
      got[i]++
    }
  }
  const heights = new Float32Array(cols * rows).fill(Number.NaN)
  for (let i = 0; i < heights.length; i++) if (got[i]) heights[i] = sum[i] / got[i]
  return { cols, rows, cell: f.cell * k, heights }
}

/** The heights less what is wider than `width` mm: the relief under a
 *  Gaussian filter of that cutoff, the empty cells left empty. A wide
 *  cutoff on a fine grid would cost a kernel hundreds of cells long at
 *  every cell; the long waves are then found on a copy averaged over
 *  blocks a third of sigma across (they change little within one) and read
 *  back between its cells, which leaves the cost about one pass over the
 *  grid. */
export function highPass(f: HeightField, width: number): Float32Array {
  const sigma = Math.max(0.5, (CUTOFF_SIGMA * width) / f.cell)
  if (sigma <= COARSE_FROM) return reliefGrid(f.heights, f.cols, f.rows, sigma)
  const k = Math.floor(sigma / COARSE_SIGMA)
  const coarse = blockMean(f, k)
  // A block's mean is itself a little smoothing (a box of k cells has a
  // variance of (k² − 1)/12 of them), taken off the Gaussian's so the two
  // together are the sigma asked for.
  const fine = reliefGrid(coarse.heights, coarse.cols, coarse.rows, Math.sqrt(Math.max(0.25 * k * k, sigma * sigma - (k * k - 1) / 12)) / k)
  const low = coarse.heights
  for (let i = 0; i < low.length; i++) low[i] -= fine[i]
  const out = new Float32Array(f.heights.length).fill(Number.NaN)
  // The four coarse cells round a place, and how far along between them it
  // lies — past the outer centres too (below 0 or above 1), so the cells at
  // the field's border, beyond the last block's middle, carry the base's
  // slope out rather than its last value.
  const span = (x: number, n: number): [number, number, number] => {
    if (n === 1) return [0, 0, 0]
    const i0 = Math.min(n - 2, Math.max(0, Math.floor(x)))
    return [i0, i0 + 1, x - i0]
  }
  for (let r = 0; r < f.rows; r++) {
    const [r0, r1, fy] = span((r + 0.5) / k - 0.5, coarse.rows)
    for (let c = 0; c < f.cols; c++) {
      const h = f.heights[r * f.cols + c]
      if (Number.isNaN(h)) continue
      const [c0, c1, fx] = span((c + 0.5) / k - 0.5, coarse.cols)
      const a = low[r0 * coarse.cols + c0]
      const b = low[r0 * coarse.cols + c1]
      const d = low[r1 * coarse.cols + c0]
      const e = low[r1 * coarse.cols + c1]
      const i = r * f.cols + c
      if (!Number.isNaN(a) && !Number.isNaN(b) && !Number.isNaN(d) && !Number.isNaN(e)) {
        out[i] = h - ((1 - fx) * (1 - fy) * a + fx * (1 - fy) * b + (1 - fx) * fy * d + fx * fy * e)
        continue
      }
      // Beside a hole or the outline: the corners that have a value,
      // weighed as near as the place lies to them; a cell with a height
      // lies in a block with one, so its own counts at least.
      const gx = Math.min(1, Math.max(0, fx))
      const gy = Math.min(1, Math.max(0, fy))
      let s = 0
      let w = 0
      const add = (v: number, q: number) => {
        if (q <= 0 || Number.isNaN(v)) return
        s += q * v
        w += q
      }
      add(a, (1 - gx) * (1 - gy))
      add(b, gx * (1 - gy))
      add(d, (1 - gx) * gy)
      add(e, gx * gy)
      if (w > 0) out[i] = h - s / w
      else {
        const own = low[Math.floor(r / k) * coarse.cols + Math.floor(c / k)]
        if (!Number.isNaN(own)) out[i] = h - own
      }
    }
  }
  return out
}

/** The cutoff the shape is told from the texture by unless told otherwise,
 *  mm: a third of the field's shorter side, eight cells at least — wide
 *  enough that a texture repeating several times across the field passes
 *  whole, narrow enough that a bow over the field does not. */
export function defaultShapeWidth(f: HeightField): number {
  return Math.max(8 * f.cell, (Math.min(f.cols, f.rows) * f.cell) / 3)
}

/** How much shape is left in a relief: the RMS of its part wider than
 *  `width` mm (about its mean), what a base that holds leaves near
 *  nothing of. */
export function shapeLeft(f: HeightField, width = defaultShapeWidth(f)): number {
  const fine = highPass(f, width)
  let n = 0
  let sum = 0
  for (let i = 0; i < fine.length; i++) {
    if (Number.isNaN(fine[i])) continue
    sum += f.heights[i] - fine[i]
    n++
  }
  if (n === 0) return 0
  const mean = sum / n
  let ss = 0
  for (let i = 0; i < fine.length; i++) {
    if (Number.isNaN(fine[i])) continue
    const d = f.heights[i] - fine[i] - mean
    ss += d * d
  }
  return Math.sqrt(ss / n)
}

/** One thing worth knowing about a capture, as a code and its numbers
 *  (mm unless named otherwise). */
export type CaptureWarning =
  /** The texture is about as deep as the scan's scatter or less: there is
   *  next to nothing to lift. */
  | { code: 'shallow'; textureDepth: number; noise: number; depth: number }
  /** There is a texture, but the scatter is a fair share of it: expect a
   *  rough result unless it is smoothed. */
  | { code: 'noisy'; textureDepth: number; noise: number }
  /** Cells inside the outline the scan has nothing for, a share of the
   *  outline's cells (0 to 1). */
  | { code: 'holes'; share: number }
  /** Fewer cells across one repeat than a clean tile needs. */
  | { code: 'coarse'; cellsPerRepeat: number; cell: number; period: number }
  /** The scan's own vertices lie too far apart for the repeat: no cell size
   *  brings back what the scan did not take. */
  | { code: 'sparseScan'; edgesPerRepeat: number; edge: number; period: number }
  /** The region spans fewer than two repeats along its shorter side. */
  | { code: 'fewRepeats'; repeats: number; period: number }
  /** Shape is left in the relief: the base does not hold. */
  | { code: 'shapeLeft'; shape: number; sq: number }
  /** Too few cells were read to judge anything. */
  | { code: 'tiny'; cells: number }
  /** Seen square onto a plane, a share of the region (0 to 1) slopes more
   *  than `limitDeg` from it, where the texture is foreshortened. */
  | { code: 'steep'; share: number; maxDeg: number; limitDeg: number }
  /** Unrolled off a cone, u is the arc at the middle ring; at the ends it
   *  is off true by up to this share. */
  | { code: 'stretched'; most: number }
  /** The base asked for could not be fitted; `used` was taken instead. */
  | { code: 'baseFailed'; asked: string; used: string }
  /** The cell was widened from `asked` to `cell` to keep to the most cells
   *  allowed. */
  | { code: 'widened'; asked: number; cell: number }

/** What the relief holds, as a texture. */
export interface TextureSignal {
  /** Its peak to valley, between the 0.5th and the 99.5th percentile, mm. */
  depth: number
  /** Its RMS about the mean (Sq), mm. */
  sq: number
  /** Its RMS with the scatter's taken off in quadrature: the texture's own,
   *  mm. */
  signal: number
  /** The peak to valley a sine of that RMS has (2√2 of it): the texture's
   *  own depth as the warnings judge it, mm. */
  textureDepth: number
  /** The scan's scatter it was judged against (an RMS), mm. */
  noise: number
  /** Empty cells, a share of all (0 to 1). */
  emptyShare: number
  /** Empty cells inside the outline, a share of the outline's cells. */
  holeShare: number
  /** The RMS of the part wider than the shape cutoff, mm. */
  shape: number
  /** Cells across the repeat, when a repeat was given. */
  cellsPerRepeat?: number
  warnings: CaptureWarning[]
}

/** Below twice the scatter the texture is shallow; below six times it is
 *  there but noisy. */
const SHALLOW_TIMES = 2
const NOISY_TIMES = 6
/** Holes worth saying: past this share of the outline. */
const HOLES_SHARE = 0.02
/** A clean tile wants this many cells across a repeat at least, and the
 *  scan this many of its edges. */
const CELLS_PER_REPEAT = 8
const EDGES_PER_REPEAT = 4
/** Shape is left when the long-wave part's RMS passes both this many times
 *  the scatter and this share of the relief's own RMS. */
const SHAPE_NOISE_TIMES = 3
const SHAPE_SHARE = 0.35
/** Fewer cells than this say nothing. */
const TINY_CELLS = 64

/** The shorter repeat of a period, mm, or the number given. */
function repeatOf(period: number | Period | undefined): number | undefined {
  if (period === undefined) return undefined
  if (typeof period === 'number') return period > 0 ? period : undefined
  const a = Math.hypot(period.a[0], period.a[1])
  const b = Math.hypot(period.b[0], period.b[1])
  const m = Math.min(a > 0 ? a : Infinity, b > 0 ? b : Infinity)
  return Number.isFinite(m) ? m : undefined
}

/** Whether a relief holds a texture worth lifting, judged against the
 *  scan's scatter `noise` (an RMS, mm): its depth, the share of empty cells
 *  and holes, cells per repeat when `period` is given (mm, or the two
 *  vectors of a Period), edges per repeat when the scan's mean edge
 *  `scanEdge` is given, and the shape left wider than `shapeWidth` mm. */
export function textureSignal(
  relief: HeightField,
  opts: { noise: number; period?: number | Period; scanEdge?: number; shapeWidth?: number },
): TextureSignal {
  const noise = Math.max(0, opts.noise)
  const stats = fieldStats(relief)
  const total = relief.heights.length
  const warnings: CaptureWarning[] = []
  const holes = holeCells(relief)
  let holeCount = 0
  for (let i = 0; i < holes.length; i++) holeCount += holes[i]
  const emptyShare = total ? (total - stats.count) / total : 1
  const holeShare = stats.count + holeCount > 0 ? holeCount / (stats.count + holeCount) : 0
  if (stats.count < TINY_CELLS) {
    warnings.push({ code: 'tiny', cells: stats.count })
    return { depth: 0, sq: 0, signal: 0, textureDepth: 0, noise, emptyShare, holeShare, shape: 0, warnings }
  }
  const [lo, hi] = fieldQuantiles(relief, [0.005, 0.995])
  const depth = hi - lo
  const sq = stats.rms
  const signal = Math.sqrt(Math.max(0, sq * sq - noise * noise))
  const textureDepth = 2 * Math.SQRT2 * signal
  if (textureDepth < SHALLOW_TIMES * noise) warnings.push({ code: 'shallow', textureDepth, noise, depth })
  else if (textureDepth < NOISY_TIMES * noise) warnings.push({ code: 'noisy', textureDepth, noise })
  if (holeShare > HOLES_SHARE) warnings.push({ code: 'holes', share: holeShare })
  const shape = shapeLeft(relief, opts.shapeWidth)
  if (shape > SHAPE_NOISE_TIMES * noise && shape > SHAPE_SHARE * sq) warnings.push({ code: 'shapeLeft', shape, sq })
  const period = repeatOf(opts.period)
  let cellsPerRepeat: number | undefined
  if (period !== undefined) {
    cellsPerRepeat = period / relief.cell
    if (cellsPerRepeat < CELLS_PER_REPEAT) warnings.push({ code: 'coarse', cellsPerRepeat, cell: relief.cell, period })
    if (opts.scanEdge && opts.scanEdge > 0 && period / opts.scanEdge < EDGES_PER_REPEAT) {
      warnings.push({ code: 'sparseScan', edgesPerRepeat: period / opts.scanEdge, edge: opts.scanEdge, period })
    }
    const repeats = (Math.min(relief.cols, relief.rows) * relief.cell) / period
    if (repeats < 2) warnings.push({ code: 'fewRepeats', repeats, period })
  }
  return { depth, sq, signal, textureDepth, noise, emptyShare, holeShare, shape, ...(cellsPerRepeat !== undefined ? { cellsPerRepeat } : {}), warnings }
}
