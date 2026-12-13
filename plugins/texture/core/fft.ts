// SPDX-License-Identifier: AGPL-3.0-only
// A radix-2 complex fast Fourier transform, in one and two dimensions, for
// the texture's autocorrelation and its wide smoothing filters. Built from
// the textbook iterative Cooley–Tukey algorithm (bit-reversed order, then
// butterflies stage by stage). The twiddle factors come from a table worked
// out once per length rather than by repeated multiplication, which would
// let rounding errors grow along a long transform.
// Lengths must be powers of two; `nextPow2` and `pad2d` make a grid one.

/** The smallest power of two at least `n` (1 for n ≤ 1). */
export function nextPow2(n: number): number {
  let p = 1
  while (p < n) p *= 2
  return p
}

function isPow2(n: number): boolean {
  return n >= 1 && (n & (n - 1)) === 0
}

interface Twiddles {
  cos: Float64Array
  sin: Float64Array
}

function twiddles(n: number): Twiddles {
  const half = n >> 1
  const cos = new Float64Array(half)
  const sin = new Float64Array(half)
  for (let k = 0; k < half; k++) {
    cos[k] = Math.cos((2 * Math.PI * k) / n)
    sin[k] = Math.sin((2 * Math.PI * k) / n)
  }
  return { cos, sin }
}

/** In place on `n` values starting at `off`, `stride` apart. */
function transform(re: Float64Array, im: Float64Array, n: number, off: number, stride: number, tw: Twiddles, inverse: boolean): void {
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      const a = off + i * stride
      const b = off + j * stride
      const tr = re[a]
      re[a] = re[b]
      re[b] = tr
      const ti = im[a]
      im[a] = im[b]
      im[b] = ti
    }
  }
  const sign = inverse ? 1 : -1
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1
    const step = n / len
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < half; k++) {
        const wr = tw.cos[k * step]
        const wi = sign * tw.sin[k * step]
        const a = off + (i + k) * stride
        const b = a + half * stride
        const tr = re[b] * wr - im[b] * wi
        const ti = re[b] * wi + im[b] * wr
        re[b] = re[a] - tr
        im[b] = im[a] - ti
        re[a] += tr
        im[a] += ti
      }
    }
  }
  if (inverse) {
    for (let i = 0; i < n; i++) {
      re[off + i * stride] /= n
      im[off + i * stride] /= n
    }
  }
}

/** The discrete Fourier transform of (re, im) in place: X(k) = Σ x(j)
 *  e^(−2πi jk/n); `inverse` gives the inverse, divided by n, so a forward
 *  then an inverse returns the input. The length must be a power of two. */
export function fft(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length
  if (im.length !== n || !isPow2(n)) throw new Error('fft: length must be a power of two, re and im alike')
  if (n === 1) return
  transform(re, im, n, 0, 1, twiddles(n), inverse)
}

/** The two-dimensional transform of a `cols` × `rows` grid stored row by
 *  row, in place: every row, then every column. Both sides must be powers
 *  of two. */
export function fft2d(re: Float64Array, im: Float64Array, cols: number, rows: number, inverse = false): void {
  if (re.length !== cols * rows || im.length !== cols * rows || !isPow2(cols) || !isPow2(rows)) {
    throw new Error('fft2d: sides must be powers of two and match the arrays')
  }
  if (cols > 1) {
    const tw = twiddles(cols)
    for (let r = 0; r < rows; r++) transform(re, im, cols, r * cols, 1, tw, inverse)
  }
  if (rows > 1) {
    const tw = twiddles(rows)
    for (let c = 0; c < cols; c++) transform(re, im, rows, c, cols, tw, inverse)
  }
}

/** A `cols` × `rows` grid copied into the corner of a `pcols` × `prows`
 *  one, zeros elsewhere — the padding that keeps a circular transform's
 *  wrap-around off the lags that matter. */
export function pad2d(values: ArrayLike<number>, cols: number, rows: number, pcols: number, prows: number): Float64Array {
  const out = new Float64Array(pcols * prows)
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) out[r * pcols + c] = values[r * cols + c]
  }
  return out
}
