// SPDX-License-Identifier: AGPL-3.0-only
// The repeat of a regular texture — a knurl, a weave, ribs — found from the
// height field's autocorrelation: a pattern that repeats by a vector shows a
// peak of the autocorrelation at that vector and at every whole combination
// of the two shortest ones. Built from the Wiener–Khinchin theorem (the
// autocorrelation is the inverse transform of the power spectrum, worked out
// with fft.ts) and Gauss's reduction of a two-dimensional lattice basis.
//
// Empty cells count nothing: the field less its mean is zero there, and a
// second correlation of the mask of read cells gives, at each lag, how many
// pairs of cells were compared, by which the first is divided — the
// normalised autocorrelation of a gappy record. The lattice is then fitted
// by least squares to every peak it predicts inside the lag window, so a
// vector is measured over many repeats rather than read off the first peak:
// the sub-cell error of one peak is divided by how many repeats away the
// farthest peaks lie.

import { fft2d, nextPow2 } from './fft'
import type { HeightField, Period } from './types'

/** The normalised autocorrelation of a field over lags up to half its size
 *  each way: 1 at lag zero, near 1 at a lag the field repeats by, near 0
 *  where it is unrelated to itself. */
export interface Autocorrelation {
  /** The largest lag along u and along v, in cells. */
  lx: number
  ly: number
  /** The field's cell, mm. */
  cell: number
  /** (2·lx + 1) × (2·ly + 1) values, row by row, lag (−lx, −ly) first and
   *  lag (0, 0) in the middle; NaN where too few cell pairs overlap. */
  values: Float64Array
}

/** What `findPeriod` finds: the shared `Period` and how it was found. */
export interface PeriodFound extends Period {
  /** A pattern of parallel ribs: it repeats by `a` across them and by any
   *  shift along them. `b` is then one such shift, as long as `a`. */
  oneWay: boolean
  /** How many autocorrelation peaks the vectors were fitted to (0 when no
   *  repeat was found, and `a`, `b` are then the field's own sides). */
  peaks: number
}

export interface PeriodOptions {
  /** Larger fields are searched on a centre crop and on a coarsened copy of
   *  this many cells a side, and the surer finding kept. Default 512. */
  maxCells?: number
}

/** Pairs of cells under this share of the field's read cells make a lag too
 *  poorly measured to use. */
const MIN_OVERLAP = 0.25

export function autocorrelation(field: HeightField, minOverlap = MIN_OVERLAP): Autocorrelation {
  const { cols, rows, heights, cell } = field
  const lx = cols >> 1
  const ly = rows >> 1
  const w = 2 * lx + 1
  const h = 2 * ly + 1
  const values = new Float64Array(w * h).fill(Number.NaN)
  let sum = 0
  let count = 0
  for (let i = 0; i < cols * rows; i++) {
    const v = heights[i]
    if (Number.isNaN(v)) continue
    sum += v
    count++
  }
  if (count < 2) {
    values[ly * w + lx] = 1
    return { lx, ly, cell, values }
  }
  const mean = sum / count
  const pc = nextPow2(cols + lx)
  const pr = nextPow2(rows + ly)
  // The centred heights go in as the real part and the mask as the
  // imaginary part, so one transform serves both: the two spectra are
  // separated by the symmetry of a real signal's transform.
  const re = new Float64Array(pc * pr)
  const im = new Float64Array(pc * pr)
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const v = heights[r * cols + c]
      if (Number.isNaN(v)) continue
      re[r * pc + c] = v - mean
      im[r * pc + c] = 1
    }
  }
  fft2d(re, im, pc, pr)
  const sre = new Float64Array(pc * pr)
  const sim = new Float64Array(pc * pr)
  for (let ky = 0; ky < pr; ky++) {
    const ny = (pr - ky) % pr
    for (let kx = 0; kx < pc; kx++) {
      const k = ky * pc + kx
      const nk = ny * pc + ((pc - kx) % pc)
      const zr = re[k]
      const zi = im[k]
      const wr = re[nk]
      const wi = -im[nk]
      const fr = (zr + wr) / 2
      const fi = (zi + wi) / 2
      const mr = (zi - wi) / 2
      const mi = -(zr - wr) / 2
      sre[k] = fr * fr + fi * fi
      sim[k] = mr * mr + mi * mi
    }
  }
  fft2d(sre, sim, pc, pr, true)
  const pairs0 = sim[0]
  const var0 = sre[0] / pairs0
  if (!(var0 > 0)) {
    values[ly * w + lx] = 1
    return { lx, ly, cell, values }
  }
  for (let ty = -ly; ty <= ly; ty++) {
    const row = ((ty + pr) % pr) * pc
    for (let tx = -lx; tx <= lx; tx++) {
      const k = row + ((tx + pc) % pc)
      const pairs = sim[k]
      if (pairs < minOverlap * pairs0 || pairs < 1) continue
      values[(ty + ly) * w + tx + lx] = sre[k] / pairs / var0
    }
  }
  return { lx, ly, cell, values }
}

type V2 = [number, number]

function len(v: V2): number {
  return Math.hypot(v[0], v[1])
}

function cross(a: V2, b: V2): number {
  return a[0] * b[1] - a[1] * b[0]
}

/** Gauss's reduction: the two shortest vectors spanning the same lattice. */
function reduce(a0: V2, b0: V2): [V2, V2] {
  let a: V2 = [a0[0], a0[1]]
  let b: V2 = [b0[0], b0[1]]
  for (let guard = 0; guard < 64; guard++) {
    if (len(b) < len(a)) [a, b] = [b, a]
    const aa = a[0] * a[0] + a[1] * a[1]
    if (aa === 0) break
    const m = Math.round((a[0] * b[0] + a[1] * b[1]) / aa)
    if (m === 0) break
    b = [b[0] - m * a[0], b[1] - m * a[1]]
  }
  if (len(b) < len(a)) [a, b] = [b, a]
  return [a, b]
}

/** The lattice put in one form: `a` the shorter, pointing to +u (or +v when
 *  square across), `b` a quarter turn or less anticlockwise of it. */
function canonical(a0: V2, b0: V2): [V2, V2] {
  let [a, b] = reduce(a0, b0)
  if (a[0] < 0 || (a[0] === 0 && a[1] < 0)) a = [-a[0], -a[1]]
  if (cross(a, b) < 0) b = [-b[0], -b[1]]
  return [a, b]
}

interface Ac {
  values: Float64Array
  lx: number
  ly: number
  w: number
}

function at(ac: Ac, x: number, y: number): number {
  if (x < -ac.lx || x > ac.lx || y < -ac.ly || y > ac.ly) return Number.NaN
  return ac.values[(y + ac.ly) * ac.w + x + ac.lx]
}

function bilinear(ac: Ac, x: number, y: number): number {
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  const fx = x - x0
  const fy = y - y0
  const v00 = at(ac, x0, y0)
  const v10 = at(ac, x0 + 1, y0)
  const v01 = at(ac, x0, y0 + 1)
  const v11 = at(ac, x0 + 1, y0 + 1)
  return (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy
}

/** The top of a peak at a grid cell to a fraction of a cell: a quadratic
 *  surface fitted to the 3 × 3 cells round it by least squares (the
 *  closed form for that stencil), and the point where its slope is zero.
 *  [0, 0] when the cells round it do not make a cap. */
function subcell(ac: Ac, x: number, y: number): V2 {
  let s0 = 0
  let sx = 0
  let sy = 0
  let sxx = 0
  let syy = 0
  let sxy = 0
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const z = at(ac, x + i, y + j)
      if (Number.isNaN(z)) return [0, 0]
      s0 += z
      sx += i * z
      sy += j * z
      sxx += i * i * z
      syy += j * j * z
      sxy += i * j * z
    }
  }
  const c1 = sx / 6
  const c2 = sy / 6
  const c4 = sxy / 4
  const s = (sxx + syy - (4 / 3) * s0) / 2
  const c3 = (s + (sxx - syy) / 2) / 2
  const c5 = s - c3
  const det = 4 * c3 * c5 - c4 * c4
  if (!(c3 < 0) || !(det > 0)) return [0, 0]
  const dx = (-2 * c5 * c1 + c4 * c2) / det
  const dy = (-2 * c3 * c2 + c4 * c1) / det
  if (Math.abs(dx) > 1 || Math.abs(dy) > 1) return [0, 0]
  return [dx, dy]
}

function none(field: HeightField): PeriodFound {
  return { a: [field.cols * field.cell, 0], b: [0, field.rows * field.cell], confidence: 0, oneWay: false, peaks: 0 }
}

/** The search on a field of at most a few hundred cells a side; vectors in
 *  mm. */
function analyse(field: HeightField): PeriodFound {
  const full = autocorrelation(field)
  const { lx, ly, values } = full
  const w = 2 * lx + 1
  const h = 2 * ly + 1
  const ac: Ac = { values, lx, ly, w }
  const cell = field.cell
  if (lx < 2 || ly < 2) return none(field)

  // The height of the autocorrelation's central peak a cell out: scanner
  // noise that is new in every cell drops the peak from 1 to this at once,
  // and every repeat peak is lowered the same way, so it is the scale
  // thresholds and the confidence are read against.
  let h0 = 0
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (i || j) h0 = Math.max(h0, at(ac, i, j) || 0)
  if (h0 < 0.15) return none(field)

  // The central peak: what is joined to lag zero above half its height.
  // Ribs make it a ridge that runs out of the window.
  const half = 0.5 * h0
  const central = new Uint8Array(w * h)
  const stack: number[] = [ly * w + lx]
  central[ly * w + lx] = 1
  let touches = false
  let mxx = 0
  let myy = 0
  let mxy = 0
  while (stack.length) {
    const k = stack.pop() as number
    const x = (k % w) - lx
    const y = Math.floor(k / w) - ly
    const v = values[k]
    mxx += v * x * x
    myy += v * y * y
    mxy += v * x * y
    if (Math.abs(x) === lx || Math.abs(y) === ly) touches = true
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        if (!i && !j) continue
        const nx = x + i
        const ny = y + j
        if (nx < -lx || nx > lx || ny < -ly || ny > ly) continue
        const nk = (ny + ly) * w + nx + lx
        if (central[nk]) continue
        const nv = values[nk]
        if (Number.isNaN(nv)) {
          touches = true
          continue
        }
        if (nv < half) continue
        central[nk] = 1
        stack.push(nk)
      }
    }
  }
  const tr = (mxx + myy) / 2
  const dev = Math.hypot((mxx - myy) / 2, mxy)
  const elongation = tr - dev > 0 ? (tr + dev) / (tr - dev) : Infinity
  const oneWay = touches && elongation >= 8

  // Peaks outside the central one, on one half of the window (the other is
  // its mirror image).
  const cands: { x: number; y: number; v: number; d: number }[] = []
  const floor = Math.max(0.1, 0.3 * h0)
  for (let y = 0; y <= ly; y++) {
    for (let x = -lx; x <= lx; x++) {
      if (y === 0 && x <= 0) continue
      const k = (y + ly) * w + x + lx
      if (central[k]) continue
      const v = values[k]
      if (!(v >= floor)) continue
      let top = true
      for (let j = -1; j <= 1 && top; j++) {
        for (let i = -1; i <= 1; i++) {
          if (!i && !j) continue
          const nv = at(ac, x + i, y + j)
          if (Number.isNaN(nv)) continue
          // Ties go to the first cell in scan order, so a flat top counts once.
          if (nv > v || (nv === v && (j < 0 || (j === 0 && i < 0)))) {
            top = false
            break
          }
        }
      }
      if (top) cands.push({ x, y, v, d: Math.hypot(x, y) })
    }
  }
  if (!cands.length) return none(field)
  const best = Math.max(...cands.map((c) => c.v))
  const strong = cands.filter((c) => c.v >= 0.6 * best).sort((p, q) => p.d - q.d)

  if (oneWay) return ribs(ac, mxx, myy, mxy, strong[0], h0, cell, field)

  const a0: V2 = [strong[0].x, strong[0].y]
  const other = strong.find((c) => Math.abs(cross(a0, [c.x, c.y])) >= 0.25 * strong[0].d * c.d)
  if (!other) {
    // One row of peaks and nothing across it within the window: the repeat
    // across is longer than half the field. Say so by a halved confidence
    // and the field's extent as the second side.
    const u = len(a0)
    const across: V2 = [(-a0[1] / u) * 2 * ly, (a0[0] / u) * 2 * lx]
    const fit = fitLattice(ac, central, a0, across, h0, true)
    const [a, b] = canonical([fit.a[0] * cell, fit.a[1] * cell], [across[0] * cell, across[1] * cell])
    return { a, b, confidence: 0.5 * fit.confidence, oneWay: false, peaks: fit.peaks }
  }
  const [ra, rb] = reduce(a0, [other.x, other.y])
  const fit = fitLattice(ac, central, ra, rb, h0, false)
  const [a, b] = canonical([fit.a[0] * cell, fit.a[1] * cell], [fit.b[0] * cell, fit.b[1] * cell])
  return { a, b, confidence: fit.confidence, oneWay: false, peaks: fit.peaks }
}

/** Every peak the lattice (a, b) predicts inside the window, each found by
 *  climbing from the prediction and placed to a fraction of a cell, and the
 *  two vectors fitted to them all by least squares — three rounds, each
 *  predicting from the last. With `aOnly`, only the multiples of `a`. */
function fitLattice(ac: Ac, central: Uint8Array, a0: V2, b0: V2, h0: number, aOnly: boolean): { a: V2; b: V2; confidence: number; peaks: number } {
  let a: V2 = [a0[0], a0[1]]
  let b: V2 = [b0[0], b0[1]]
  let confidence = 0
  let peaks = 0
  for (let round = 0; round < 3; round++) {
    const det = cross(a, b)
    if (Math.abs(det) < 1e-9) break
    // The lattice coordinates of the window's corners bound the multiples.
    let imax = 0
    let jmax = 0
    for (const [cx, cy] of [[ac.lx, ac.ly], [ac.lx, -ac.ly]]) {
      imax = Math.max(imax, Math.abs((cx * b[1] - cy * b[0]) / det))
      jmax = Math.max(jmax, Math.abs((a[0] * cy - a[1] * cx) / det))
    }
    const I = Math.ceil(imax)
    const J = aOnly ? 0 : Math.ceil(jmax)
    const reach = 0.3 * Math.min(len(a), aOnly ? len(a) : len(b))
    let sii = 0, sij = 0, sjj = 0, sixx = 0, sjxx = 0, siyy = 0, sjyy = 0
    let score = 0
    let predicted = 0
    let found = 0
    for (let j = 0; j <= J; j++) {
      for (let i = -I; i <= I; i++) {
        if (j === 0 && i <= 0) continue
        const qx = i * a[0] + j * b[0]
        const qy = i * a[1] + j * b[1]
        if (Math.abs(qx) > ac.lx - 1.5 || Math.abs(qy) > ac.ly - 1.5) continue
        predicted++
        let x = Math.round(qx)
        let y = Math.round(qy)
        let v = at(ac, x, y)
        if (Number.isNaN(v)) continue
        for (let step = 0; step < 2 + Math.ceil(reach); step++) {
          let bx = x
          let by = y
          let bv = v
          for (let dj = -1; dj <= 1; dj++) {
            for (let di = -1; di <= 1; di++) {
              const nv = at(ac, x + di, y + dj)
              if (nv > bv) {
                bv = nv
                bx = x + di
                by = y + dj
              }
            }
          }
          if (bx === x && by === y) break
          x = bx
          y = by
          v = bv
        }
        const k = (y + ac.ly) * ac.w + x + ac.lx
        if (central[k] || Math.hypot(x - qx, y - qy) > reach + 0.75) {
          score += Math.max(0, at(ac, Math.round(qx), Math.round(qy)) || 0)
          continue
        }
        score += Math.max(0, v)
        const [dx, dy] = subcell(ac, x, y)
        const px = x + dx
        const py = y + dy
        const wgt = Math.max(v, 0.05)
        sii += wgt * i * i
        sij += wgt * i * j
        sjj += wgt * j * j
        sixx += wgt * i * px
        sjxx += wgt * j * px
        siyy += wgt * i * py
        sjyy += wgt * j * py
        found++
      }
    }
    if (!predicted || !found) {
      confidence = 0
      peaks = 0
      break
    }
    confidence = Math.min(1, score / predicted / h0) * Math.min(1, found / 3)
    peaks = found
    if (aOnly) {
      if (sii > 0) a = [sixx / sii, siyy / sii]
      continue
    }
    const d = sii * sjj - sij * sij
    if (Math.abs(d) < 1e-9 * Math.max(1, sii * sjj)) break
    a = [(sjj * sixx - sij * sjxx) / d, (sjj * siyy - sij * sjyy) / d]
    b = [(sii * sjxx - sij * sixx) / d, (sii * sjyy - sij * siyy) / d]
  }
  return { a, b, confidence, peaks }
}

/** Ribs: the central ridge's direction from the second moments of the
 *  central peak, and the spacing across it from the ridges' positions along
 *  the line square to it through lag zero, fitted over every ridge in the
 *  window. */
function ribs(ac: Ac, mxx: number, myy: number, mxy: number, first: { x: number; y: number } | undefined, h0: number, cell: number, field: HeightField): PeriodFound {
  const theta = 0.5 * Math.atan2(2 * mxy, mxx - myy)
  const t: V2 = [Math.cos(theta), Math.sin(theta)]
  let n: V2 = [-t[1], t[0]]
  if (!first) {
    // A ridge and nothing beside it: no spacing to give, the field's width
    // across it stands in.
    const span = Math.min(ac.lx / Math.max(Math.abs(n[0]), 1e-9), ac.ly / Math.max(Math.abs(n[1]), 1e-9))
    const a: V2 = [n[0] * 2 * span * cell, n[1] * 2 * span * cell]
    const [ca, cb] = canonical(a, [t[0] * len(a), t[1] * len(a)])
    return { a: ca, b: [cb[0], cb[1]], confidence: 0, oneWay: true, peaks: 0 }
  }
  let d = first.x * n[0] + first.y * n[1]
  if (d < 0) {
    n = [-n[0], -n[1]]
    d = -d
  }
  if (d < 1) return none(field)
  const smax = Math.min(ac.lx / Math.max(Math.abs(n[0]), 1e-9), ac.ly / Math.max(Math.abs(n[1]), 1e-9)) - 1.5
  const profile = (s: number): number => bilinear(ac, s * n[0], s * n[1])
  let confidence = 0
  let peaks = 0
  for (let round = 0; round < 3; round++) {
    let skk = 0
    let sks = 0
    let score = 0
    let predicted = 0
    let found = 0
    for (let k = 1; k * d <= smax; k++) {
      predicted++
      let sBest = k * d
      let vBest = -Infinity
      for (let s = k * d - 0.3 * d; s <= k * d + 0.3 * d; s += 0.25) {
        if (s > smax + 1) break
        const v = profile(s)
        if (v > vBest) {
          vBest = v
          sBest = s
        }
      }
      if (!(vBest > -Infinity)) continue
      score += Math.max(0, vBest)
      const l = profile(sBest - 0.5)
      const r = profile(sBest + 0.5)
      const curv = l - 2 * vBest + r
      let off = curv < 0 ? (0.5 * 0.5 * (l - r)) / curv : 0
      if (!(Math.abs(off) <= 0.5)) off = 0
      const s = sBest + off
      const wgt = Math.max(vBest, 0.05)
      skk += wgt * k * k
      sks += wgt * k * s
      found++
    }
    if (!found || !(skk > 0)) break
    d = sks / skk
    confidence = Math.min(1, score / predicted / h0) * Math.min(1, found / 2)
    peaks = found
  }
  const a: V2 = [n[0] * d * cell, n[1] * d * cell]
  const [ca] = canonical(a, [t[0] * d * cell, t[1] * d * cell])
  const b: V2 = [-ca[1], ca[0]]
  return { a: ca, b, confidence, oneWay: true, peaks }
}

function crop(field: HeightField, cols: number, rows: number): HeightField {
  const c0 = (field.cols - cols) >> 1
  const r0 = (field.rows - rows) >> 1
  const heights = new Float32Array(cols * rows)
  for (let r = 0; r < rows; r++) heights.set(field.heights.subarray((r0 + r) * field.cols + c0, (r0 + r) * field.cols + c0 + cols), r * cols)
  return { cols, rows, cell: field.cell, heights }
}

function coarsen(field: HeightField, f: number): HeightField {
  const cols = Math.floor(field.cols / f)
  const rows = Math.floor(field.rows / f)
  const heights = new Float32Array(cols * rows)
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let s = 0
      let n = 0
      for (let j = 0; j < f; j++) {
        for (let i = 0; i < f; i++) {
          const v = field.heights[(r * f + j) * field.cols + c * f + i]
          if (Number.isNaN(v)) continue
          s += v
          n++
        }
      }
      heights[r * cols + c] = n ? s / n : Number.NaN
    }
  }
  return { cols, rows, cell: field.cell * f, heights }
}

/** The two shortest independent vectors a regular pattern repeats by (mm,
 *  `a` the shorter), to a fraction of a cell, and a confidence 0–1: the
 *  autocorrelation's height at the lattice points it predicts, against its
 *  central peak, lowered when few repeats fit in the field. A random texture
 *  scores near 0; then `a` and `b` are the field's sides. */
export function findPeriod(field: HeightField, opts: PeriodOptions = {}): PeriodFound {
  const max = Math.max(16, opts.maxCells ?? 512)
  if (field.cols <= max && field.rows <= max) return analyse(field)
  // A fine pattern is found on a crop at full resolution, a coarse one on a
  // coarsened copy that still holds several repeats; the surer one wins.
  const fine = analyse(crop(field, Math.min(field.cols, max), Math.min(field.rows, max)))
  const coarse = analyse(coarsen(field, Math.ceil(Math.max(field.cols, field.rows) / max)))
  if (!fine.peaks && !coarse.peaks) return none(field)
  return coarse.confidence > fine.confidence ? coarse : fine
}
