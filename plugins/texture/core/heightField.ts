// SPDX-License-Identifier: AGPL-3.0-only
// i18n-ok-file: English from before the workspace had a word list (../words), to be moved there.
// Helpers on the height field every part of the Texture workspace hands
// round: making one, reading it between its cells, its statistics, a copy at
// another cell size, and a turned rectangle cut out of it. A field's empty
// cells (NaN) are where the scan had nothing, and every helper here reads
// round them rather than through them: a hole stays a hole, its rim is not
// dragged towards zero.
//
// Built from the textbook bilinear interpolation and box filter; nothing
// copied.

import type { HeightField } from './types'

/** A field of `cols` × `rows` cells of `cell` mm, every height `fill`
 *  (empty by default). */
export function makeField(cols: number, rows: number, cell: number, fill = Number.NaN): HeightField {
  const c = Math.max(0, Math.floor(cols))
  const r = Math.max(0, Math.floor(rows))
  return { cols: c, rows: r, cell, heights: new Float32Array(c * r).fill(fill) }
}

/** The field's width and height, mm. */
export const fieldSize = (f: HeightField): [number, number] => [f.cols * f.cell, f.rows * f.cell]

export interface FieldStats {
  /** Cells with a height. */
  count: number
  min: number
  max: number
  mean: number
  /** The root mean square about the mean (Sq once the mean is the zero). */
  rms: number
}

/** Lowest, highest, mean and spread of the cells with a height; NaN for
 *  all but `count` when there is none. */
export function fieldStats(f: HeightField): FieldStats {
  const h = f.heights
  let count = 0
  let min = Infinity
  let max = -Infinity
  let sum = 0
  for (let i = 0; i < h.length; i++) {
    const v = h[i]
    if (Number.isNaN(v)) continue
    count++
    sum += v
    if (v < min) min = v
    if (v > max) max = v
  }
  if (count === 0) return { count, min: Number.NaN, max: Number.NaN, mean: Number.NaN, rms: Number.NaN }
  const mean = sum / count
  let ss = 0
  for (let i = 0; i < h.length; i++) {
    const v = h[i]
    if (!Number.isNaN(v)) ss += (v - mean) * (v - mean)
  }
  return { count, min, max, mean, rms: Math.sqrt(ss / count) }
}

/** The share of the cells with no height, 0 to 1 (1 for a field with no
 *  cells). */
export function emptyShare(f: HeightField): number {
  const n = f.heights.length
  if (n === 0) return 1
  let empty = 0
  for (let i = 0; i < n; i++) if (Number.isNaN(f.heights[i])) empty++
  return empty / n
}

/** The heights at the given shares of the way up their sorted order (0 to
 *  1), the empty cells left out; NaN each when there is none. */
export function fieldQuantiles(f: HeightField, qs: readonly number[]): number[] {
  const vals: number[] = []
  for (let i = 0; i < f.heights.length; i++) if (!Number.isNaN(f.heights[i])) vals.push(f.heights[i])
  if (vals.length === 0) return qs.map(() => Number.NaN)
  const sorted = Float64Array.from(vals).sort()
  return qs.map((q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))])
}

/** The height at (u, v) mm from the field's low corner, read bilinearly
 *  between the four cell centres round it. Empty cells are left out and the
 *  rest weighed up to one, so a reading beside a hole comes from the side
 *  that has heights; it is NaN when less than half the weight falls on
 *  cells with a height, and outside the field. Within half a cell of the
 *  border the edge cells' heights are carried out to it. */
export function sampleField(f: HeightField, u: number, v: number): number {
  const { cols, rows, cell, heights } = f
  if (cols === 0 || rows === 0) return Number.NaN
  if (!(u >= 0 && v >= 0 && u <= cols * cell && v <= rows * cell)) return Number.NaN
  const x = Math.min(cols - 1, Math.max(0, u / cell - 0.5))
  const y = Math.min(rows - 1, Math.max(0, v / cell - 0.5))
  const c0 = Math.min(cols - 1, Math.floor(x))
  const r0 = Math.min(rows - 1, Math.floor(y))
  const c1 = Math.min(cols - 1, c0 + 1)
  const r1 = Math.min(rows - 1, r0 + 1)
  const fx = x - c0
  const fy = y - r0
  let s = 0
  let w = 0
  const add = (c: number, r: number, k: number) => {
    if (k <= 0) return
    const h = heights[r * cols + c]
    if (Number.isNaN(h)) return
    s += k * h
    w += k
  }
  add(c0, r0, (1 - fx) * (1 - fy))
  add(c1, r0, fx * (1 - fy))
  add(c0, r1, (1 - fx) * fy)
  add(c1, r1, fx * fy)
  return w >= 0.5 - 1e-9 ? s / w : Number.NaN
}

/** How many times finer than the new cells the old must be before they are
 *  averaged rather than read between: below it a box would take one old
 *  cell for some new ones and two for others, and the copy would shimmer. */
const BOX_FROM = 1.5

/** The field again with cells of `cell` mm over (as near as whole cells
 *  allow) the same rectangle. Finer, or not much coarser, it is read
 *  bilinearly at the new centres; coarser, each new cell is the mean of the
 *  old cells whose centres fall in it — a box filter, so a fine texture
 *  averages out rather than aliasing into a false coarse one. A new cell
 *  with fewer than half its old cells holding a height is left empty. */
export function resampleField(f: HeightField, cell: number): HeightField {
  if (!(cell > 0)) throw new RangeError('cell must be above zero')
  const [w, h] = fieldSize(f)
  const out = makeField(Math.max(1, Math.round(w / cell)), Math.max(1, Math.round(h / cell)), cell)
  if (cell / f.cell < BOX_FROM) {
    for (let r = 0; r < out.rows; r++) {
      for (let c = 0; c < out.cols; c++) out.heights[r * out.cols + c] = sampleField(f, (c + 0.5) * cell, (r + 0.5) * cell)
    }
    return out
  }
  const n = out.cols * out.rows
  const sum = new Float64Array(n)
  const got = new Uint32Array(n)
  const all = new Uint32Array(n)
  for (let r = 0; r < f.rows; r++) {
    const R = Math.min(out.rows - 1, Math.floor(((r + 0.5) * f.cell) / cell))
    for (let c = 0; c < f.cols; c++) {
      const C = Math.min(out.cols - 1, Math.floor(((c + 0.5) * f.cell) / cell))
      const k = R * out.cols + C
      all[k]++
      const v = f.heights[r * f.cols + c]
      if (Number.isNaN(v)) continue
      sum[k] += v
      got[k]++
    }
  }
  for (let k = 0; k < n; k++) if (got[k] > 0 && 2 * got[k] >= all[k]) out.heights[k] = sum[k] / got[k]
  return out
}

/** A rectangle on the field, turned: its centre (u, v) mm from the field's
 *  low corner, its width along its own u and height along its own v, mm,
 *  and how far its u is turned from the field's towards the field's v,
 *  degrees. */
export interface CropRect {
  centre: [number, number]
  width: number
  height: number
  angleDeg: number
}

/** The part of the field inside a turned rectangle, as a field of its own
 *  whose u and v run along the rectangle's sides: cells of `cell` mm (the
 *  field's by default), read bilinearly. What falls outside the field is
 *  empty. */
export function cropField(f: HeightField, rect: CropRect, cell = f.cell): HeightField {
  if (!(cell > 0)) throw new RangeError('cell must be above zero')
  const out = makeField(Math.max(1, Math.round(rect.width / cell)), Math.max(1, Math.round(rect.height / cell)), cell)
  const a = (rect.angleDeg * Math.PI) / 180
  const ca = Math.cos(a)
  const sa = Math.sin(a)
  const [cu, cv] = rect.centre
  const hw = (out.cols * cell) / 2
  const hh = (out.rows * cell) / 2
  for (let r = 0; r < out.rows; r++) {
    const y = (r + 0.5) * cell - hh
    for (let c = 0; c < out.cols; c++) {
      const x = (c + 0.5) * cell - hw
      out.heights[r * out.cols + c] = sampleField(f, cu + x * ca - y * sa, cv + x * sa + y * ca)
    }
  }
  return out
}

/** The field with its mean taken off every height, so zero is the mean
 *  level. A copy; the empty cells stay empty. */
export function centredField(f: HeightField): HeightField {
  const { mean, count } = fieldStats(f)
  const heights = new Float32Array(f.heights.length)
  for (let i = 0; i < heights.length; i++) heights[i] = count ? f.heights[i] - mean : Number.NaN
  return { cols: f.cols, rows: f.rows, cell: f.cell, heights }
}

/** Which empty cells are holes — cut off from the field's border by cells
 *  with heights — rather than the outside of an outline that does not fill
 *  the rectangle: 1 for a hole. A flood from every empty border cell along
 *  rows and columns marks the outside; what it does not reach is a hole. */
export function holeCells(f: HeightField): Uint8Array {
  const { cols, rows, heights } = f
  const n = cols * rows
  const outside = new Uint8Array(n)
  const stack: number[] = []
  const seed = (i: number) => {
    if (!outside[i] && Number.isNaN(heights[i])) {
      outside[i] = 1
      stack.push(i)
    }
  }
  for (let c = 0; c < cols; c++) {
    seed(c)
    seed((rows - 1) * cols + c)
  }
  for (let r = 0; r < rows; r++) {
    seed(r * cols)
    seed(r * cols + cols - 1)
  }
  while (stack.length) {
    const i = stack.pop()!
    const c = i % cols
    const r = (i - c) / cols
    if (c > 0) seed(i - 1)
    if (c + 1 < cols) seed(i + 1)
    if (r > 0) seed(i - cols)
    if (r + 1 < rows) seed(i + cols)
  }
  const hole = new Uint8Array(n)
  for (let i = 0; i < n; i++) if (Number.isNaN(heights[i]) && !outside[i]) hole[i] = 1
  return hole
}
