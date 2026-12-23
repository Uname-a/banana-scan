// SPDX-License-Identifier: AGPL-3.0-only
// A tile closed for a texture with no repeat — leather, stipple, a cast
// surface. The tile's last few columns are laid over its first few and the
// two are joined along the path through that overlap where they differ
// least, so the join follows the texture's own valleys and ridges rather
// than crossing them; then the same across the rows. Built from Efros and
// Freeman, "Image quilting for texture synthesis and transfer" (SIGGRAPH
// 2001): the minimum-error boundary cut by dynamic programming over the
// squared differences of the overlap. The second direction's cut must
// close on itself round the tile, which the first's has made repeat, so it
// is solved once per starting cell and the cheapest closed path kept.
// Where no path matches well (the two edges simply differ), the overlap is
// cross-faded instead, which always joins smoothly but softens the relief
// there.
//
// The step a seam leaves is measured, not assumed: at each line across
// it, the height change over the join less the mean of the changes either
// side of it — zero where the surface carries on as it was going.

import type { HeightField } from './types'

export interface SeamStep {
  /** The step across the seam, over the lines that cross it: the root
   *  mean square and the largest, mm. */
  rms: number
  worst: number
}

export interface SeamReport extends SeamStep {
  /** How the seam was closed: by the cut, by the fade, or not at all (the
   *  tile too narrow for the overlap). */
  kind: 'quilt' | 'fade' | 'none'
}

export interface QuiltOptions {
  /** How far the opposite edges overlap, mm. */
  width: number
  /** The cut (default) or a plain cross-fade. */
  kind?: 'quilt' | 'fade'
  /** The cut falls back to the fade when the heights either side of its
   *  best path still differ, root mean square, by more than this share of
   *  the field's own spread. Default 1: two unrelated surfaces differ by
   *  √2 of it, so a cut that cannot do better than 1 has found nothing the
   *  two edges share to follow. */
  fadeAbove?: number
  /** Cells either side of the cut over which the two edges are blended, to
   *  soften what difference the cut leaves. Default 2; 0 is the bare cut. */
  feather?: number
}

export interface QuiltResult {
  /** The closed tile: smaller than the field by the overlap each way. */
  field: HeightField
  /** The seam across u (where the last columns meet the first), and across
   *  v. */
  u: SeamReport
  v: SeamReport
}

/** The step at the join between positions b and b + 1 of a line that
 *  closes on itself. */
function stepAt(get: (i: number) => number, n: number, b: number): number {
  const m = (i: number): number => get(((i % n) + n) % n)
  const t0 = m(b - 1)
  const t1 = m(b)
  const t2 = m(b + 1)
  const t3 = m(b + 2)
  return t2 - t1 - (t1 - t0 + (t3 - t2)) / 2
}

function transpose(values: Float32Array, cols: number, rows: number): Float32Array {
  const out = new Float32Array(cols * rows)
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out[c * rows + r] = values[r * cols + c]
  return out
}

function spread(values: Float32Array): number {
  let s = 0
  let s2 = 0
  let n = 0
  for (const v of values) {
    if (Number.isNaN(v)) continue
    s += v
    s2 += v * v
    n++
  }
  if (!n) return 0
  const m = s / n
  return Math.sqrt(Math.max(0, s2 / n - m * m))
}

function mix(l: number, r: number, wl: number): number {
  if (Number.isNaN(l)) return r
  if (Number.isNaN(r)) return l
  return l * wl + r * (1 - wl)
}

/** Close a grid across its columns with an overlap of `w` columns: column
 *  j < w of the result joins column j (L, which runs on into the middle)
 *  and column cols − w + j (R, which runs on from the middle's end). */
function closeColumns(values: Float32Array, cols: number, rows: number, w: number, kind: 'quilt' | 'fade', cyclic: boolean, fadeAbove: number, feather: number): { values: Float32Array; cols: number; report: SeamReport } {
  const nc = cols - w
  const out = new Float32Array(nc * rows)
  for (let r = 0; r < rows; r++) for (let c = w; c < nc; c++) out[r * nc + c] = values[r * cols + c]
  const L = (r: number, j: number): number => values[r * cols + j]
  const R = (r: number, j: number): number => values[r * cols + nc + j]

  let cut: Int32Array | null = null
  if (kind === 'quilt' && w >= 2 * feather + 3) {
    const err = new Float64Array(rows * w)
    for (let r = 0; r < rows; r++) {
      for (let j = 0; j < w; j++) {
        const d = L(r, j) - R(r, j)
        err[r * w + j] = Number.isNaN(d) ? 0 : d * d
      }
    }
    // The cut and its feather keep a cell clear of each end of the overlap,
    // so the first column is all R (running on from the tile's last) and the
    // last all L (running on into its middle).
    const lo = feather + 1
    const hi = w - 2 - feather
    const cost = new Float64Array(rows * w)
    const from = new Int8Array(rows * w)
    let bestTotal = Infinity
    let bestCut: Int32Array | null = null
    const starts = cyclic ? hi - lo + 1 : 1
    for (let si = 0; si < starts; si++) {
      const start = lo + si
      for (let j = 0; j < w; j++) cost[j] = j < lo || j > hi || (cyclic && j !== start) ? Infinity : err[j]
      for (let r = 1; r < rows; r++) {
        for (let j = lo; j <= hi; j++) {
          let best = cost[(r - 1) * w + j]
          let step = 0
          if (j > lo && cost[(r - 1) * w + j - 1] < best) {
            best = cost[(r - 1) * w + j - 1]
            step = -1
          }
          if (j < hi && cost[(r - 1) * w + j + 1] < best) {
            best = cost[(r - 1) * w + j + 1]
            step = 1
          }
          cost[r * w + j] = best + err[r * w + j]
          from[r * w + j] = step
        }
        cost[r * w] = Infinity
        cost[r * w + w - 1] = Infinity
      }
      let end = -1
      let total = Infinity
      for (let j = lo; j <= hi; j++) {
        if (cyclic && Math.abs(j - start) > 1) continue
        if (cost[(rows - 1) * w + j] < total) {
          total = cost[(rows - 1) * w + j]
          end = j
        }
      }
      if (end < 0 || !(total < bestTotal)) continue
      bestTotal = total
      const path = new Int32Array(rows)
      let j = end
      for (let r = rows - 1; r >= 0; r--) {
        path[r] = j
        if (r > 0) j += from[r * w + j]
      }
      bestCut = path
    }
    if (bestCut && Math.sqrt(bestTotal / rows) <= fadeAbove * spread(values)) cut = bestCut
  }

  for (let r = 0; r < rows; r++) {
    for (let j = 0; j < w; j++) {
      const wl = cut ? Math.min(1, Math.max(0, 0.5 + (j - cut[r]) / (2 * feather + 1))) : j / (w - 1)
      out[r * nc + j] = mix(L(r, j), R(r, j), wl)
    }
  }

  let s2 = 0
  let worst = 0
  let n = 0
  for (let r = 0; r < rows; r++) {
    const get = (i: number): number => out[r * nc + i]
    let rowWorst = 0
    const first = cut ? cut[r] - feather - 2 : -1
    const last = cut ? cut[r] + feather + 1 : w - 1
    for (let b = first; b <= last; b++) {
      const e = Math.abs(stepAt(get, nc, b))
      if (e > rowWorst) rowWorst = e
    }
    if (Number.isNaN(rowWorst)) continue
    s2 += rowWorst * rowWorst
    if (rowWorst > worst) worst = rowWorst
    n++
  }
  return { values: out, cols: nc, report: { kind: cut ? 'quilt' : 'fade', rms: n ? Math.sqrt(s2 / n) : 0, worst } }
}

/** Close a tile both ways: across u by a cut through the overlap of its
 *  first and last columns, then across v the same with rows, each falling
 *  back to a cross-fade where no cut matches. The tile comes out smaller by
 *  the overlap each way and repeats with no seam a cell's step can show. An
 *  overlap too wide for the tile (more than half of it) is narrowed; under
 *  three cells, that side is left as it was. */
export function quiltTile(field: HeightField, opts: QuiltOptions): QuiltResult {
  const kind = opts.kind ?? 'quilt'
  const fadeAbove = opts.fadeAbove ?? 1
  const feather = Math.max(0, Math.round(opts.feather ?? 2))
  const want = Math.max(3, Math.round(opts.width / field.cell))
  let values = field.heights
  let cols = field.cols
  let rows = field.rows
  const wrap = wrapStep(field)
  let u: SeamReport = { kind: 'none', rms: wrap.u.rms, worst: wrap.u.worst }
  let v: SeamReport = { kind: 'none', rms: wrap.v.rms, worst: wrap.v.worst }
  const wu = Math.min(want, cols >> 1)
  if (wu >= 3) {
    const done = closeColumns(values, cols, rows, wu, kind, false, fadeAbove, feather)
    values = done.values
    cols = done.cols
    u = done.report
  }
  const wv = Math.min(want, rows >> 1)
  if (wv >= 3) {
    const done = closeColumns(transpose(values, cols, rows), rows, cols, wv, kind, true, fadeAbove, feather)
    rows = done.cols
    values = transpose(done.values, rows, cols)
    v = done.report
  }
  return { field: { cols, rows, cell: field.cell, heights: values }, u, v }
}

/** The measures the seam is judged against: the same step taken at every
 *  join inside the tile, its root mean square over them all (`typical`)
 *  and the largest of the joins' own root mean squares (`inside`). A tile
 *  that closes shows a seam no worse than its worst inside join; a smooth
 *  surface shows some step at every join (the measure is a third
 *  difference), so neither is zero. */
export interface WrapStep extends SeamStep {
  typical: number
  inside: number
}

/** The step where a tile meets its next copy: across u (its last column
 *  against its first) and across v, with the inside joins to compare. */
export function wrapStep(field: HeightField): { u: WrapStep; v: WrapStep } {
  const { cols, rows, heights } = field
  const measure = (n: number, lines: number, get: (line: number, i: number) => number): WrapStep => {
    if (n < 4) return { rms: 0, worst: 0, typical: 0, inside: 0 }
    const joins = new Float64Array(n)
    const counts = new Float64Array(n)
    let worst = 0
    for (let l = 0; l < lines; l++) {
      const line = (i: number): number => get(l, i)
      for (let b = 0; b < n; b++) {
        const e = stepAt(line, n, b)
        if (Number.isNaN(e)) continue
        joins[b] += e * e
        counts[b]++
        if (b === n - 1) worst = Math.max(worst, Math.abs(e))
      }
    }
    let t2 = 0
    let tk = 0
    let inside = 0
    for (let b = 1; b < n - 2; b++) {
      if (!counts[b]) continue
      t2 += joins[b]
      tk += counts[b]
      inside = Math.max(inside, Math.sqrt(joins[b] / counts[b]))
    }
    const seam = counts[n - 1] ? Math.sqrt(joins[n - 1] / counts[n - 1]) : 0
    return { rms: seam, worst, typical: tk ? Math.sqrt(t2 / tk) : 0, inside }
  }
  return {
    u: measure(cols, rows, (r, i) => heights[r * cols + i]),
    v: measure(rows, cols, (c, i) => heights[i * cols + c]),
  }
}
