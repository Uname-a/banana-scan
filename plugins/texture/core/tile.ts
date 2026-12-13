// SPDX-License-Identifier: AGPL-3.0-only
// A tile cut from a regular texture by its repeat: the smallest rectangle
// whose two sides are whole combinations of the lattice vectors (so it
// closes on itself exactly), sampled from the field with every repeat in it
// laid over the others and the median taken cell by cell — scanner noise
// and a local dent, which differ from repeat to repeat, drop out, and what
// every repeat shares stays.
//
// Built from the lattice the autocorrelation gives (period.ts): a lattice
// vector is a shift that maps the pattern onto itself, so any two of them
// at a right angle bound a rectangle that tiles. A lattice measured off a
// scan is never exactly rectangular in the field's axes, so the sides are
// searched over all lattice vectors up to a size limit and a pair is taken
// when it is square within a tolerance; the tile is then sampled along the
// two lattice vectors themselves, so it closes exactly and the only error
// is that tolerance, as a shear.
// The median is the plain order statistic (Hoare's selection).

import type { HeightField, Period } from './types'

type V2 = [number, number]

export interface TileOptions {
  /** The longest side a tile may have, mm. Default: the field's longer
   *  side. */
  maxSize?: number
  /** 'lattice' (default) takes the smallest tile whatever its turn in the
   *  field; 'field' keeps its sides along the field's u and v. */
  align?: 'lattice' | 'field'
  /** How far the sides may be from square (the cosine of the angle
   *  between them) and, aligned to the field, off its axes (the sine).
   *  Default 0.005, about 0.3°. */
  tolerance?: number
  /** Lay every repeat over the tile and take the median (default true);
   *  false samples one repeat only. */
  stack?: boolean
  /** The most repeats one cell takes its median of; more are thinned
   *  evenly. Default 256. */
  maxStack?: number
  /** Where the tile's corner lies in the field, mm. Default: the tile
   *  centred on the field. */
  origin?: V2
  /** For ribs, the tile's length along them, mm. Default: their spacing. */
  ribLength?: number
}

export interface TileResult {
  /** The tile, square cells close to the field's own. */
  field: HeightField
  /** How many repeats went into each cell's median (0: none reached it,
   *  and the cell is NaN). */
  counts: Uint16Array
  /** The lattice vectors the tile's u and v sides are, mm in the field. */
  u: V2
  v: V2
  /** The tile's corner (its low u, low v) in the field, mm. */
  origin: V2
  /** The turn of the tile's u side from the field's u axis, degrees. */
  angleDeg: number
  /** The cosine of the angle between the sides: the shear the tile takes
   *  to be a rectangle (0 when square). */
  shear: number
  /** The tile's v side over the true distance across it: the stretch that
   *  makes it a whole number of cells (1 ± half a cell). */
  stretch: number
  /** How many of the pattern's own repeats (its lattice cell) the tile
   *  holds. */
  repeats: number
  /** Cells no repeat reached. */
  empty: number
}

function len(v: V2): number {
  return Math.hypot(v[0], v[1])
}

function cross(a: V2, b: V2): number {
  return a[0] * b[1] - a[1] * b[0]
}

interface Lv {
  x: number
  y: number
  ang: number
  l: number
}

/** The two sides of the smallest tile, as lattice vectors (u then v
 *  anticlockwise of it); null when none fits the size limit. */
export function tileSides(period: Period & { oneWay?: boolean }, maxSize: number, align: 'lattice' | 'field' = 'lattice', tolerance = 0.005, ribLength?: number): { u: V2; v: V2 } | null {
  const a = period.a
  const b = period.b
  if (period.oneWay) return ribSides(a, maxSize, align, tolerance, ribLength)
  const det = cross(a, b)
  if (!(Math.abs(det) > 1e-12) || !(maxSize > 0)) return null
  // Cap the search: the lattice vectors inside the limit number about
  // π·maxSize² / |det|.
  const limit = Math.min(maxSize, Math.sqrt((2e5 * Math.abs(det)) / Math.PI))
  const I = Math.ceil((limit * len(b)) / Math.abs(det))
  const J = Math.ceil((limit * len(a)) / Math.abs(det))
  const vecs: Lv[] = []
  for (let i = -I; i <= I; i++) {
    for (let j = -J; j <= J; j++) {
      if (!i && !j) continue
      const x = i * a[0] + j * b[0]
      const y = i * a[1] + j * b[1]
      const l = Math.hypot(x, y)
      if (l > limit) continue
      vecs.push({ x, y, ang: Math.atan2(y, x), l })
    }
  }
  vecs.sort((p, q) => p.ang - q.ang)
  const angs = Float64Array.from(vecs, (v) => v.ang)
  const lower = (t: number): number => {
    let lo = 0
    let hi = angs.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (angs[mid] < t) lo = mid + 1
      else hi = mid
    }
    return lo
  }
  const spread = Math.asin(Math.min(1, tolerance))
  let best: { u: Lv; v: Lv; area: number; off: number; shear: number } | null = null
  for (const u of vecs) {
    if (u.ang < -Math.PI / 2 || u.ang >= Math.PI / 2) continue
    const off = Math.abs(Math.sin(u.ang))
    if (align === 'field' && off > tolerance) continue
    const target = u.ang + Math.PI / 2
    const ranges: [number, number][] = [[target - spread, target + spread]]
    if (target + spread > Math.PI) ranges.push([-Math.PI, target + spread - 2 * Math.PI])
    for (const [lo, hi] of ranges) {
      for (let k = lower(lo); k < vecs.length && vecs[k].ang <= hi; k++) {
        const v = vecs[k]
        const shear = Math.abs(u.x * v.x + u.y * v.y) / (u.l * v.l)
        if (shear > tolerance) continue
        if (align === 'field' && Math.abs(v.x) / v.l > tolerance) continue
        const area = u.x * v.y - u.y * v.x
        if (!(area > 0)) continue
        const better =
          !best ||
          area < best.area * (1 - 1e-9) ||
          (area <= best.area * (1 + 1e-9) && (off < best.off - 1e-9 || (off <= best.off + 1e-9 && shear < best.shear)))
        if (better) best = { u, v, area, off, shear }
      }
    }
  }
  if (!best) return null
  return { u: [best.u.x, best.u.y], v: [best.v.x, best.v.y] }
}

/** Ribs repeat by their spacing across them and by any shift along them:
 *  aligned to the lattice the tile is one spacing across and `ribLength`
 *  along; aligned to the field each side is the shortest shift along that
 *  axis that crosses a whole number of ribs — or, when the ribs run along
 *  the axis within the tolerance, a shift along the ribs themselves. */
function ribSides(a: V2, maxSize: number, align: 'lattice' | 'field', tolerance: number, ribLength?: number): { u: V2; v: V2 } | null {
  const p = len(a)
  if (!(p > 0)) return null
  const n: V2 = [a[0] / p, a[1] / p]
  const t: V2 = [-n[1], n[0]]
  const along = ribLength && ribLength > 0 ? ribLength : p
  if (align === 'lattice') {
    if (p > maxSize || along > maxSize) return null
    return { u: [a[0], a[1]], v: [t[0] * along, t[1] * along] }
  }
  const side = (axis: 0 | 1): V2 | null => {
    if (Math.abs(n[axis]) <= tolerance) {
      const s = t[axis] < 0 ? -1 : 1
      return [t[0] * along * s, t[1] * along * s]
    }
    const l = p / Math.abs(n[axis])
    if (l > maxSize) return null
    return axis === 0 ? [l, 0] : [0, l]
  }
  const u = side(0)
  const v = side(1)
  if (!u || !v || u[0] <= 0 || v[1] <= 0) return null
  return { u, v }
}

function sample(field: HeightField, x: number, y: number): number {
  const fx = x / field.cell - 0.5
  const fy = y / field.cell - 0.5
  if (fx < 0 || fy < 0 || fx > field.cols - 1 || fy > field.rows - 1) return Number.NaN
  if (field.cols === 1 || field.rows === 1) return field.heights[Math.round(fy) * field.cols + Math.round(fx)]
  const c0 = Math.min(Math.floor(fx), field.cols - 2)
  const r0 = Math.min(Math.floor(fy), field.rows - 2)
  const tx = fx - c0
  const ty = fy - r0
  const h = field.heights
  const i = r0 * field.cols + c0
  return (h[i] * (1 - tx) + h[i + 1] * tx) * (1 - ty) + (h[i + field.cols] * (1 - tx) + h[i + field.cols + 1] * tx) * ty
}

/** The k-th smallest of the first n values (Hoare's selection), the values
 *  reordered. */
function select(buf: Float64Array, n: number, k: number): number {
  let lo = 0
  let hi = n - 1
  while (lo < hi) {
    const pivot = buf[(lo + hi) >> 1]
    let i = lo
    let j = hi
    while (i <= j) {
      while (buf[i] < pivot) i++
      while (buf[j] > pivot) j--
      if (i <= j) {
        const t = buf[i]
        buf[i] = buf[j]
        buf[j] = t
        i++
        j--
      }
    }
    if (k <= j) hi = j
    else if (k >= i) lo = i
    else return buf[k]
  }
  return buf[k]
}

/** The median of the first n values; the values reordered. */
export function median(buf: Float64Array, n: number): number {
  if (n === 0) return Number.NaN
  const hi = select(buf, n, n >> 1)
  if (n & 1) return hi
  let lo = -Infinity
  for (let i = 0; i < n >> 1; i++) if (buf[i] > lo) lo = buf[i]
  return (lo + hi) / 2
}

/** The tile of a regular texture: the smallest rectangle the lattice
 *  closes (`tileSides`), sampled along its two lattice vectors so it
 *  repeats exactly, each cell the median of every repeat of it in the
 *  field (ignoring empty cells), with how many went in. */
export function makeTile(field: HeightField, period: Period & { oneWay?: boolean }, opts: TileOptions = {}): TileResult {
  const { cols: fc, rows: fr, cell } = field
  const maxSize = opts.maxSize ?? Math.max(fc, fr) * cell
  const tolerance = opts.tolerance ?? 0.005
  let sides = tileSides(period, maxSize, opts.align ?? 'lattice', tolerance, opts.ribLength)
  if (!sides && opts.align === 'field') sides = tileSides(period, maxSize, 'lattice', tolerance, opts.ribLength)
  if (!sides) throw new Error('makeTile: no tile within the size limit')
  const { u, v } = sides
  const lu = len(u)
  const height = Math.abs(cross(u, v)) / lu
  const cols = Math.max(1, Math.round(lu / cell))
  const out = lu / cols
  const rows = Math.max(1, Math.round(height / out))
  const origin: V2 = opts.origin ?? [(fc * cell - u[0] - v[0]) / 2, (fr * cell - u[1] - v[1]) / 2]

  // The repeats laid over each cell are the shifts by the pattern's own
  // lattice — for ribs, by a cell along them — not just by the tile's sides,
  // so a tile of several repeats takes in every one of them.
  const A: V2 = period.a
  const B: V2 = period.oneWay ? [(-period.a[1] / len(period.a)) * cell, (period.a[0] / len(period.a)) * cell] : period.b
  const det = cross(A, B)
  const lat = (x: number, y: number): V2 => [(x * B[1] - y * B[0]) / det, (A[0] * y - A[1] * x) / det]
  let amin = Infinity
  let amax = -Infinity
  let bmin = Infinity
  let bmax = -Infinity
  for (const [x, y] of [[0.5, 0.5], [fc - 0.5, 0.5], [0.5, fr - 0.5], [fc - 0.5, fr - 0.5]]) {
    const [al, be] = lat(x * cell, y * cell)
    amin = Math.min(amin, al)
    amax = Math.max(amax, al)
    bmin = Math.min(bmin, be)
    bmax = Math.max(bmax, be)
  }
  const stack = opts.stack !== false
  const maxStack = Math.max(1, opts.maxStack ?? 256)
  let sm = 1
  let sn = 1
  const na = Math.floor(amax - amin) + 1
  const nb = Math.floor(bmax - bmin) + 1
  while (Math.ceil(na / sm) * Math.ceil(nb / sn) > maxStack) {
    if (na / sm >= nb / sn) sm++
    else sn++
  }
  const buf = new Float64Array(stack ? Math.ceil(na / sm) * Math.ceil(nb / sn) + 4 : 1)

  const heights = new Float32Array(cols * rows)
  const counts = new Uint16Array(cols * rows)
  let empty = 0
  for (let r = 0; r < rows; r++) {
    const t = (r + 0.5) / rows
    for (let c = 0; c < cols; c++) {
      const s = (c + 0.5) / cols
      const qx = origin[0] + s * u[0] + t * v[0]
      const qy = origin[1] + s * u[1] + t * v[1]
      let n = 0
      if (stack) {
        const [al, be] = lat(qx, qy)
        for (let m = Math.ceil(amin - al); m <= Math.floor(amax - al); m += sm) {
          for (let k = Math.ceil(bmin - be); k <= Math.floor(bmax - be); k += sn) {
            const h = sample(field, qx + m * A[0] + k * B[0], qy + m * A[1] + k * B[1])
            if (!Number.isNaN(h) && n < buf.length) buf[n++] = h
          }
        }
      } else {
        const h = sample(field, qx, qy)
        if (!Number.isNaN(h)) buf[n++] = h
      }
      heights[r * cols + c] = median(buf, n)
      counts[r * cols + c] = Math.min(n, 65535)
      if (!n) empty++
    }
  }
  const lv = len(v)
  return {
    field: { cols, rows, cell: out, heights },
    counts,
    u,
    v,
    origin,
    angleDeg: (Math.atan2(u[1], u[0]) * 180) / Math.PI,
    shear: (u[0] * v[0] + u[1] * v[1]) / (lu * lv),
    stretch: (rows * out) / height,
    repeats: period.oneWay ? Math.abs(cross(u, v)) / (len(period.a) * (opts.ribLength && opts.ribLength > 0 ? opts.ribLength : len(period.a))) : Math.abs(cross(u, v)) / Math.abs(cross(period.a, period.b)),
    empty,
  }
}
