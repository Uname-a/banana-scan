// SPDX-License-Identifier: AGPL-3.0-only
// The cleanup of a lifted texture as a recipe: an ordered list of steps run
// from the raw grid each time, so any step can be changed or taken out
// later and the rest run again. Every step is its own function returning a
// new field; nothing here changes the grid it is given.
//
// Built from: least squares for the levelling surfaces; the Gaussian
// weighting function of ISO 16610-21 (s(x) = exp(−π (x / αλc)²) / (αλc),
// α = √(ln 2 / π), which passes half of a wave as long as the cut-off) for
// the high-pass and for Gaussian smoothing, applied as two passes of one
// dimension, by a Fourier transform when the kernel is wide; the median
// and the bilateral filter (Tomasi and Manduchi, ICCV 1998) as their
// definitions; percentiles by linear interpolation between order
// statistics; and holes filled with the membrane over them — the solution
// of Laplace's equation with the rim's heights held, by successive
// over-relaxation — which meets the rim with no step and is exact for a
// tilted plane. Empty cells weigh nothing in every filter and stay empty
// until the holes step.

import { solveLinear } from '../../../src/core/fit/linalg'
import { fft, nextPow2 } from './fft'
import { quiltTile, type SeamReport } from './quilt'
import type { CleanStep, HeightField } from './types'

/** σ of the ISO 16610-21 Gaussian as a share of its cut-off wavelength:
 *  α / √(2π). */
export const GAUSS_SIGMA_PER_CUTOFF = Math.sqrt(Math.log(2) / Math.PI) / Math.sqrt(2 * Math.PI)

function copy(f: HeightField, heights = Float32Array.from(f.heights)): HeightField {
  return { cols: f.cols, rows: f.rows, cell: f.cell, heights }
}

function gaussKernel(sigma: number): Float64Array {
  const reach = Math.max(1, Math.ceil(3 * sigma))
  const k = new Float64Array(2 * reach + 1)
  for (let i = -reach; i <= reach; i++) k[i + reach] = Math.exp(-(i * i) / (2 * sigma * sigma))
  return k
}

/** Convolve `n` values, `stride` apart from `off`, of num and den alike
 *  with a symmetric kernel, the line ending where the grid does. */
function convolveLine(num: Float64Array, den: Float64Array, off: number, stride: number, n: number, k: Float64Array, spec: Float64Array | null, re: Float64Array, im: Float64Array): void {
  const reach = (k.length - 1) / 2
  if (!spec) {
    for (let i = 0; i < n; i++) {
      re[i] = num[off + i * stride]
      im[i] = den[off + i * stride]
    }
    for (let i = 0; i < n; i++) {
      let sn = 0
      let sd = 0
      for (let j = Math.max(-reach, -i); j <= Math.min(reach, n - 1 - i); j++) {
        sn += k[j + reach] * re[i + j]
        sd += k[j + reach] * im[i + j]
      }
      num[off + i * stride] = sn
      den[off + i * stride] = sd
    }
    return
  }
  // A real symmetric kernel has a real spectrum, so the two lines ride as
  // the real and imaginary parts of one transform and come back apart.
  re.fill(0)
  im.fill(0)
  for (let i = 0; i < n; i++) {
    re[i] = num[off + i * stride]
    im[i] = den[off + i * stride]
  }
  fft(re, im)
  for (let i = 0; i < re.length; i++) {
    re[i] *= spec[i]
    im[i] *= spec[i]
  }
  fft(re, im, true)
  for (let i = 0; i < n; i++) {
    num[off + i * stride] = re[i]
    den[off + i * stride] = im[i]
  }
}

function spectrum(k: Float64Array, p: number): Float64Array {
  const reach = (k.length - 1) / 2
  const re = new Float64Array(p)
  const im = new Float64Array(p)
  for (let i = -reach; i <= reach; i++) re[(i + p) % p] += k[i + reach]
  fft(re, im)
  return re
}

/** Each read cell's Gaussian-weighted mean of the read cells round it (σ
 *  in cells), the weights renormalised where cells are empty or past the
 *  edge; NaN at empty cells. */
export function gaussianMean(f: HeightField, sigma: number): Float64Array {
  const { cols, rows, heights } = f
  const num = new Float64Array(cols * rows)
  const den = new Float64Array(cols * rows)
  for (let i = 0; i < num.length; i++) {
    if (Number.isNaN(heights[i])) continue
    num[i] = heights[i]
    den[i] = 1
  }
  const k = gaussKernel(sigma)
  const reach = (k.length - 1) / 2
  const wide = reach > 24
  const pu = nextPow2(cols + 2 * reach)
  const pv = nextPow2(rows + 2 * reach)
  const specU = wide ? spectrum(k, pu) : null
  const specV = wide ? spectrum(k, pv) : null
  let re = new Float64Array(wide ? pu : cols)
  let im = new Float64Array(wide ? pu : cols)
  for (let r = 0; r < rows; r++) convolveLine(num, den, r * cols, 1, cols, k, specU, re, im)
  re = new Float64Array(wide ? pv : rows)
  im = new Float64Array(wide ? pv : rows)
  for (let c = 0; c < cols; c++) convolveLine(num, den, c, cols, rows, k, specV, re, im)
  const out = new Float64Array(cols * rows)
  for (let i = 0; i < out.length; i++) out[i] = Number.isNaN(heights[i]) || !(den[i] > 1e-12) ? Number.NaN : num[i] / den[i]
  return out
}

/** Level: take out the tilt (order 1, the default), a bow too (order 2: the
 *  best second-order surface), or, given a cut-off in mm, everything wider
 *  than it — the field less its ISO 16610-21 Gaussian mean surface. */
export function level(f: HeightField, opts: { order?: 1 | 2; cutoff?: number } = {}): HeightField {
  const { cols, rows, heights } = f
  const out = copy(f)
  if (opts.cutoff !== undefined && opts.cutoff > 0) {
    const mean = gaussianMean(f, (GAUSS_SIGMA_PER_CUTOFF * opts.cutoff) / f.cell)
    for (let i = 0; i < heights.length; i++) if (!Number.isNaN(heights[i])) out.heights[i] = heights[i] - mean[i]
    return out
  }
  const order = opts.order ?? 1
  const m = order === 2 ? 6 : 3
  // Coordinates scaled to ±1 keep the normal equations well conditioned.
  const hu = Math.max(1, (cols - 1) / 2)
  const hv = Math.max(1, (rows - 1) / 2)
  const basis = (c: number, r: number, b: Float64Array): void => {
    const x = (c - (cols - 1) / 2) / hu
    const y = (r - (rows - 1) / 2) / hv
    b[0] = 1
    b[1] = x
    b[2] = y
    if (m === 6) {
      b[3] = x * x
      b[4] = x * y
      b[5] = y * y
    }
  }
  const ata = new Float64Array(m * m)
  const atb = new Float64Array(m)
  const b = new Float64Array(m)
  let n = 0
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const z = heights[r * cols + c]
      if (Number.isNaN(z)) continue
      basis(c, r, b)
      for (let i = 0; i < m; i++) {
        atb[i] += b[i] * z
        for (let j = 0; j < m; j++) ata[i * m + j] += b[i] * b[j]
      }
      n++
    }
  }
  if (n < m) return out
  const coef = solveLinear(m, ata, atb)
  if (!coef) return out
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c
      if (Number.isNaN(heights[i])) continue
      basis(c, r, b)
      let s = 0
      for (let j = 0; j < m; j++) s += coef[j] * b[j]
      out.heights[i] = heights[i] - s
    }
  }
  return out
}

/** The median absolute deviation from the median, scaled to a normal
 *  distribution's σ. */
function robustSpread(values: Float64Array): number {
  const v = values.filter((x) => !Number.isNaN(x)).sort()
  if (!v.length) return 0
  const med = v[v.length >> 1]
  const dev = v.map((x) => Math.abs(x - med)).sort()
  return 1.4826 * dev[dev.length >> 1]
}

/** Denoise: smooth out what is finer than `width` mm — a Gaussian with that
 *  cut-off wavelength (ISO 16610-21's σ), the median of a square window
 *  `width` across, or the bilateral filter: the Gaussian's spatial weights
 *  times a Gaussian of the height difference, σ `range` mm (default twice
 *  the scatter the Gaussian takes out), so a step taller than that keeps
 *  its edge. */
export function denoise(f: HeightField, opts: { kind: 'gaussian' | 'median' | 'bilateral'; width: number; range?: number }): HeightField {
  const { cols, rows, heights, cell } = f
  const out = copy(f)
  if (!(opts.width > 0)) return out
  const sigma = (GAUSS_SIGMA_PER_CUTOFF * opts.width) / cell
  if (opts.kind === 'gaussian') {
    if (sigma < 0.2) return out
    const mean = gaussianMean(f, sigma)
    for (let i = 0; i < heights.length; i++) if (!Number.isNaN(heights[i])) out.heights[i] = mean[i]
    return out
  }
  if (opts.kind === 'median') {
    const reach = Math.max(1, Math.round(opts.width / (2 * cell)))
    const buf = new Float64Array((2 * reach + 1) ** 2)
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (Number.isNaN(heights[r * cols + c])) continue
        let n = 0
        for (let j = Math.max(0, r - reach); j <= Math.min(rows - 1, r + reach); j++) {
          for (let i = Math.max(0, c - reach); i <= Math.min(cols - 1, c + reach); i++) {
            const v = heights[j * cols + i]
            if (!Number.isNaN(v)) buf[n++] = v
          }
        }
        const s = buf.subarray(0, n).sort()
        out.heights[r * cols + c] = n & 1 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2
      }
    }
    return out
  }
  const s = Math.max(sigma, 0.5)
  let range = opts.range
  if (!(range !== undefined && range > 0)) {
    const mean = gaussianMean(f, s)
    const resid = new Float64Array(heights.length)
    for (let i = 0; i < resid.length; i++) resid[i] = heights[i] - mean[i]
    range = Math.max(2 * robustSpread(resid), 1e-12)
  }
  const reach = Math.max(1, Math.ceil(3 * s))
  const ks = gaussKernel(s)
  const inv = 1 / (2 * range * range)
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const z = heights[r * cols + c]
      if (Number.isNaN(z)) continue
      let sw = 0
      let sz = 0
      for (let j = Math.max(-reach, -r); j <= Math.min(reach, rows - 1 - r); j++) {
        for (let i = Math.max(-reach, -c); i <= Math.min(reach, cols - 1 - c); i++) {
          const v = heights[(r + j) * cols + c + i]
          if (Number.isNaN(v)) continue
          const d = v - z
          const w = ks[i + reach] * ks[j + reach] * Math.exp(-d * d * inv)
          sw += w
          sz += w * v
        }
      }
      out.heights[r * cols + c] = sz / sw
    }
  }
  return out
}

/** The p-th percentile (0–100) of values sorted ascending, by linear
 *  interpolation between the order statistics either side of rank
 *  (n − 1)·p / 100. */
export function percentile(sorted: ArrayLike<number>, p: number): number {
  const n = sorted.length
  if (!n) return Number.NaN
  const h = ((n - 1) * Math.min(100, Math.max(0, p))) / 100
  const lo = Math.floor(h)
  const hi = Math.min(n - 1, lo + 1)
  return sorted[lo] + (h - lo) * (sorted[hi] - sorted[lo])
}

/** Spikes: every height clipped to the `low` and `high` percentiles of the
 *  read heights. */
export function spikes(f: HeightField, opts: { low: number; high: number }): HeightField {
  const sorted = Float64Array.from(f.heights.filter((v) => !Number.isNaN(v))).sort()
  const out = copy(f)
  if (!sorted.length) return out
  const lo = percentile(sorted, opts.low)
  const hi = percentile(sorted, opts.high)
  for (let i = 0; i < out.heights.length; i++) {
    const v = out.heights[i]
    if (Number.isNaN(v)) continue
    out.heights[i] = Math.min(hi, Math.max(lo, v))
  }
  return out
}

/** Holes: every empty cell filled with the membrane spanned over the hole
 *  from its rim — the solution of Laplace's equation, each filled cell the
 *  mean of its four neighbours, the read cells held and the grid's edge
 *  free. Started from the rim's heights carried inward ring by ring, then
 *  relaxed to convergence. A field with nothing read comes back all zero. */
export function holes(f: HeightField): HeightField {
  const { cols, rows } = f
  const out = copy(f)
  const h = out.heights
  const empty: number[] = []
  for (let i = 0; i < h.length; i++) if (Number.isNaN(h[i])) empty.push(i)
  if (!empty.length) return out
  if (empty.length === h.length) {
    h.fill(0)
    return out
  }
  const nb = (i: number, k: number): number => {
    const c = i % cols
    const r = (i - c) / cols
    if (k === 0) return c > 0 ? i - 1 : -1
    if (k === 1) return c < cols - 1 ? i + 1 : -1
    if (k === 2) return r > 0 ? i - cols : -1
    return r < rows - 1 ? i + cols : -1
  }
  // Ring by ring inward: each empty cell next to a set one takes their mean.
  const set = new Uint8Array(h.length)
  for (let i = 0; i < h.length; i++) if (!Number.isNaN(h[i])) set[i] = 1
  let front = empty.filter((i) => [0, 1, 2, 3].some((k) => nb(i, k) >= 0 && set[nb(i, k)]))
  const queued = new Uint8Array(h.length)
  for (const i of front) queued[i] = 1
  while (front.length) {
    const vals = front.map((i) => {
      let s = 0
      let n = 0
      for (let k = 0; k < 4; k++) {
        const j = nb(i, k)
        if (j >= 0 && set[j]) {
          s += h[j]
          n++
        }
      }
      return s / n
    })
    const next: number[] = []
    front.forEach((i, idx) => {
      h[i] = vals[idx]
      set[i] = 1
    })
    for (const i of front) {
      for (let k = 0; k < 4; k++) {
        const j = nb(i, k)
        if (j >= 0 && !set[j] && !queued[j]) {
          queued[j] = 1
          next.push(j)
        }
      }
    }
    front = next
  }
  // Successive over-relaxation, the factor set for a hole about as wide as
  // the empty cells would make one square.
  const span = Math.sqrt(empty.length) + 2
  const omega = 2 / (1 + Math.sin(Math.PI / span))
  let lo = Infinity
  let hi = -Infinity
  for (let i = 0; i < h.length; i++) {
    lo = Math.min(lo, h[i])
    hi = Math.max(hi, h[i])
  }
  const tol = 1e-7 * Math.max(hi - lo, 1e-12)
  const nbs = new Int32Array(empty.length * 4)
  empty.forEach((i, e) => {
    for (let k = 0; k < 4; k++) nbs[e * 4 + k] = nb(i, k)
  })
  const vals = Float64Array.from(empty, (i) => h[i])
  const index = new Int32Array(h.length).fill(-1)
  empty.forEach((i, e) => (index[i] = e))
  const val = (j: number): number => (index[j] >= 0 ? vals[index[j]] : h[j])
  const maxIter = Math.min(50000, Math.ceil(40 * span) + 200)
  for (let it = 0; it < maxIter; it++) {
    let change = 0
    for (let e = 0; e < empty.length; e++) {
      let s = 0
      let n = 0
      for (let k = 0; k < 4; k++) {
        const j = nbs[e * 4 + k]
        if (j < 0) continue
        s += val(j)
        n++
      }
      const d = omega * (s / n - vals[e])
      vals[e] += d
      change = Math.max(change, Math.abs(d))
    }
    if (change < tol) break
  }
  empty.forEach((i, e) => (h[i] = vals[e]))
  return out
}

/** Seams: the tile closed both ways by quilt.ts, `width` mm of overlap. */
export function seams(f: HeightField, opts: { width: number; kind?: 'quilt' | 'fade' }): HeightField {
  return quiltTile(f, opts).field
}

/** Depth, in this order: scale by `scale`, or to a peak to valley of
 *  `peakToValley` mm; turn upside down; move the zero to the mean, the
 *  valley floor or the peak; clamp to [low, high] mm. */
export function depth(f: HeightField, opts: { scale?: number; peakToValley?: number; clamp?: [number, number]; invert?: boolean; zero?: 'mean' | 'floor' | 'peak' }): HeightField {
  const out = copy(f)
  const h = out.heights
  const range = (): { lo: number; hi: number; mean: number } => {
    let lo = Infinity
    let hi = -Infinity
    let s = 0
    let n = 0
    for (const v of h) {
      if (Number.isNaN(v)) continue
      lo = Math.min(lo, v)
      hi = Math.max(hi, v)
      s += v
      n++
    }
    return { lo, hi, mean: n ? s / n : 0 }
  }
  let k = opts.scale ?? 1
  if (opts.peakToValley !== undefined) {
    const { lo, hi } = range()
    k = hi > lo ? opts.peakToValley / (hi - lo) : 1
  }
  if (opts.invert) k = -k
  if (k !== 1) for (let i = 0; i < h.length; i++) h[i] *= k
  if (opts.zero) {
    const { lo, hi, mean } = range()
    const z = opts.zero === 'mean' ? mean : opts.zero === 'floor' ? lo : hi
    if (Number.isFinite(z)) for (let i = 0; i < h.length; i++) h[i] -= z
  }
  if (opts.clamp) {
    const [lo, hi] = opts.clamp
    for (let i = 0; i < h.length; i++) if (!Number.isNaN(h[i])) h[i] = Math.min(hi, Math.max(lo, h[i]))
  }
  return out
}

/** Resize: the tile stretched to `width` × `height` mm, square cells as
 *  near the old ones as fit a whole number across; bilinear between cell
 *  centres, the edge cells held beyond them, empty cells weighing nothing.
 *  Shrinking first smooths by a Gaussian half the shrink wide, so a fine
 *  pattern does not alias. */
export function resize(f: HeightField, opts: { width: number; height: number }): HeightField {
  const cols = Math.max(1, Math.round(opts.width / f.cell))
  const cell = opts.width / cols
  const rows = Math.max(1, Math.round(opts.height / cell))
  const shrink = Math.max(f.cols / cols, f.rows / rows)
  let src: ArrayLike<number> = f.heights
  if (shrink > 1.25) {
    const mean = gaussianMean(f, 0.5 * shrink)
    src = mean
  }
  const heights = new Float32Array(cols * rows)
  for (let r = 0; r < rows; r++) {
    const fy = Math.min(f.rows - 1, Math.max(0, ((r + 0.5) / rows) * f.rows - 0.5))
    const r0 = Math.min(Math.floor(fy), Math.max(0, f.rows - 2))
    const ty = f.rows > 1 ? fy - r0 : 0
    for (let c = 0; c < cols; c++) {
      const fx = Math.min(f.cols - 1, Math.max(0, ((c + 0.5) / cols) * f.cols - 0.5))
      const c0 = Math.min(Math.floor(fx), Math.max(0, f.cols - 2))
      const tx = f.cols > 1 ? fx - c0 : 0
      let s = 0
      let w = 0
      for (let j = 0; j < 2; j++) {
        for (let i = 0; i < 2; i++) {
          const wt = (i ? tx : 1 - tx) * (j ? ty : 1 - ty)
          if (wt === 0) continue
          const cc = Math.min(f.cols - 1, c0 + i)
          const rr = Math.min(f.rows - 1, r0 + j)
          const v = src[rr * f.cols + cc]
          if (Number.isNaN(v)) continue
          s += wt * v
          w += wt
        }
      }
      heights[r * cols + c] = w > 0 ? s / w : Number.NaN
    }
  }
  return { cols, rows, cell, heights }
}

/** Turn: by `quarter` quarter turns anticlockwise (u toward v), then
 *  mirrored across u (left for right) and across v (top for bottom). */
export function turn(f: HeightField, opts: { quarter: 0 | 1 | 2 | 3; mirrorU?: boolean; mirrorV?: boolean }): HeightField {
  const { cols, rows, heights } = f
  const q = ((opts.quarter % 4) + 4) % 4
  const nc = q % 2 ? rows : cols
  const nr = q % 2 ? cols : rows
  const out = new Float32Array(cols * rows)
  for (let r = 0; r < nr; r++) {
    for (let c = 0; c < nc; c++) {
      const cm = opts.mirrorU ? nc - 1 - c : c
      const rm = opts.mirrorV ? nr - 1 - r : r
      let sc: number
      let sr: number
      if (q === 0) [sc, sr] = [cm, rm]
      else if (q === 1) [sc, sr] = [rm, rows - 1 - cm]
      else if (q === 2) [sc, sr] = [cols - 1 - cm, rows - 1 - rm]
      else [sc, sr] = [cols - 1 - rm, cm]
      out[r * nc + c] = heights[sr * cols + sc]
    }
  }
  return { cols: nc, rows: nr, cell: f.cell, heights: out }
}

/** One step of the recipe. */
export function applyStep(f: HeightField, step: CleanStep): HeightField {
  switch (step.step) {
    case 'level':
      return level(f, step)
    case 'denoise':
      return denoise(f, step)
    case 'spikes':
      return spikes(f, step)
    case 'holes':
      return holes(f)
    case 'seams':
      return seams(f, step)
    case 'depth':
      return depth(f, step)
    case 'resize':
      return resize(f, step)
    case 'turn':
      return turn(f, step)
  }
}

/** The recipe run in order from the raw field, which is left as it was;
 *  with the step the last seams step left, when there is one. */
export function runRecipe(raw: HeightField, steps: readonly CleanStep[]): { field: HeightField; seam?: { u: SeamReport; v: SeamReport } } {
  let f = copy(raw)
  let seam: { u: SeamReport; v: SeamReport } | undefined
  for (const step of steps) {
    if (step.step === 'seams') {
      const q = quiltTile(f, step)
      f = q.field
      seam = { u: q.u, v: q.v }
    } else {
      f = applyStep(f, step)
    }
  }
  return seam ? { field: f, seam } : { field: f }
}
