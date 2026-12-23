// SPDX-License-Identifier: AGPL-3.0-only
// Reading a texture's tile at any (u, v), mm: bicubic between the cells, the
// tile repeated where it closes on itself and mirrored where it does not, and
// coarser copies of it for a mesh too coarse to show its finest detail.
//
// Built from the textbook: the cubic convolution kernel of Keys ("Cubic
// convolution interpolation for digital image processing", IEEE ASSP 1981,
// a = −½, the Catmull–Rom spline), which passes through every cell's value
// so a cell centre reads its own height exactly; and a mip chain (Williams,
// "Pyramidal parametrics", SIGGRAPH 1983) whose levels are box filters of
// the one below. A vertex spacing much wider than a cell samples the tile
// far below its detail, and the heights it picks up are whichever peak or
// valley it happens to land on — aliasing, a moiré on the part. Reading a
// level whose cell is about the spacing averages that detail away instead.
//
// A tile that does not close is mirrored rather than clamped past its edge:
// mirrored, the surface stays continuous where the tile ends; clamped, the
// edge row would be drawn out into streaks.

import type { HeightField, Texture } from './types'

/** One level of the chain: `cols` × `rows` cells of `cellU` × `cellV` mm
 *  over the same tile, row by row. */
export interface TileLevel {
  cols: number
  rows: number
  cellU: number
  cellV: number
  heights: Float32Array
}

/** A texture made ready to read: its levels, finest first, and the range of
 *  its heights. */
export interface TileSampler {
  /** The tile's size, mm. */
  width: number
  height: number
  tilesU: boolean
  tilesV: boolean
  /** The finest level's cell, mm. */
  cell: number
  levels: TileLevel[]
  min: number
  max: number
  mean: number
}

/** The cells a level stops halving at. */
const COARSEST = 2

/**
 * A texture made ready to read. The levels halve the cells (rounding up)
 * until both ways are down to a couple of cells, each a box filter of the
 * one below weighted by how much of each finer cell a coarser one covers,
 * so an odd count halves without a lost row. Empty cells (NaN) read as the
 * mean — a texture should have none.
 */
export function tileSampler(texture: Texture): TileSampler {
  const f = texture.field
  if (!(f.cols > 0 && f.rows > 0 && f.cell > 0) || f.heights.length < f.cols * f.rows) {
    throw new Error('A texture needs a grid of at least one cell.')
  }
  let min = Infinity, max = -Infinity, sum = 0, n = 0
  for (let i = 0; i < f.cols * f.rows; i++) {
    const h = f.heights[i]
    if (!Number.isFinite(h)) continue
    if (h < min) min = h
    if (h > max) max = h
    sum += h
    n++
  }
  if (n === 0) min = max = 0
  const mean = n > 0 ? sum / n : 0
  const base = new Float32Array(f.cols * f.rows)
  for (let i = 0; i < base.length; i++) base[i] = Number.isFinite(f.heights[i]) ? f.heights[i] : mean
  const width = f.cols * f.cell
  const height = f.rows * f.cell
  const levels: TileLevel[] = [{ cols: f.cols, rows: f.rows, cellU: f.cell, cellV: f.cell, heights: base }]
  for (;;) {
    const last = levels[levels.length - 1]
    if (last.cols <= COARSEST && last.rows <= COARSEST) break
    const cols = Math.max(1, Math.ceil(last.cols / 2))
    const rows = Math.max(1, Math.ceil(last.rows / 2))
    const across = boxRows(last.heights, last.cols, last.rows, cols)
    const heights = boxColumns(across, cols, last.rows, rows)
    levels.push({ cols, rows, cellU: width / cols, cellV: height / rows, heights })
  }
  return { width, height, tilesU: texture.tiles.u, tilesV: texture.tiles.v, cell: f.cell, levels, min, max, mean }
}

/** Each row of `n` cells box-filtered down to `m`: destination cell j
 *  covers source cells j·n/m to (j+1)·n/m, each weighted by its overlap. */
function boxRows(src: Float32Array, n: number, rows: number, m: number): Float32Array {
  const out = new Float32Array(m * rows)
  const r = n / m
  for (let j = 0; j < m; j++) {
    const lo = j * r, hi = (j + 1) * r
    const first = Math.floor(lo), last = Math.min(n - 1, Math.ceil(hi) - 1)
    for (let y = 0; y < rows; y++) {
      let s = 0
      for (let i = first; i <= last; i++) s += src[y * n + i] * (Math.min(hi, i + 1) - Math.max(lo, i))
      out[y * m + j] = s / r
    }
  }
  return out
}

/** The same down the columns: `n` rows of `cols` cells to `m` rows. */
function boxColumns(src: Float32Array, cols: number, n: number, m: number): Float32Array {
  const out = new Float32Array(cols * m)
  const r = n / m
  for (let j = 0; j < m; j++) {
    const lo = j * r, hi = (j + 1) * r
    const first = Math.floor(lo), last = Math.min(n - 1, Math.ceil(hi) - 1)
    for (let i = first; i <= last; i++) {
      const w = (Math.min(hi, i + 1) - Math.max(lo, i)) / r
      for (let x = 0; x < cols; x++) out[j * cols + x] += src[i * cols + x] * w
    }
  }
  return out
}

/** Cell `i` of `n` as the tile repeats (periodic) or mirrors past its ends
 *  (each edge cell repeated once, so the surface stays continuous). */
function wrap(i: number, n: number, periodic: boolean): number {
  if (periodic) return ((i % n) + n) % n
  const p = ((i % (2 * n)) + 2 * n) % (2 * n)
  return p < n ? p : 2 * n - 1 - p
}

/** Keys' cubic weights for the four cells round a point `f` of the way from
 *  the second to the third — the Catmull–Rom spline. */
function keys(f: number, w: Float64Array): void {
  const f2 = f * f, f3 = f2 * f
  w[0] = (-f3 + 2 * f2 - f) / 2
  w[1] = (3 * f3 - 5 * f2 + 2) / 2
  w[2] = (-3 * f3 + 4 * f2 + f) / 2
  w[3] = (f3 - f2) / 2
}

const wu = new Float64Array(4)
const wv = new Float64Array(4)

/** One level read bicubically at (u, v), mm across the tile. */
function readLevel(s: TileSampler, level: TileLevel, u: number, v: number): number {
  const { cols, rows, heights } = level
  const x = u / level.cellU - 0.5
  const y = v / level.cellV - 0.5
  const i0 = Math.floor(x), j0 = Math.floor(y)
  keys(x - i0, wu)
  keys(y - j0, wv)
  let sum = 0
  for (let b = 0; b < 4; b++) {
    const row = wrap(j0 - 1 + b, rows, s.tilesV) * cols
    let line = 0
    for (let a = 0; a < 4; a++) line += wu[a] * heights[row + wrap(i0 - 1 + a, cols, s.tilesU)]
    sum += wv[b] * line
  }
  return sum
}

/**
 * The tile's height at (u, v), mm from its corner (column 0, row 0), read
 * for a sample spacing of `footprint` mm: at or under the finest cell the
 * finest level, wider than that the two levels whose cells bracket it,
 * blended by where it falls between them.
 */
export function sampleTile(s: TileSampler, u: number, v: number, footprint = 0): number {
  if (!(footprint > s.cell)) return readLevel(s, s.levels[0], u, v)
  const lod = Math.log2(footprint / s.cell)
  const top = s.levels.length - 1
  const lo = Math.min(top, Math.floor(lod))
  if (lo >= top) return readLevel(s, s.levels[top], u, v)
  const t = lod - lo
  const a = readLevel(s, s.levels[lo], u, v)
  return t > 0 ? a + (readLevel(s, s.levels[lo + 1], u, v) - a) * t : a
}

/** The steepest slope of a height field, rise over run, by central
 *  differences between cells — each way across a tile that closes, one-sided
 *  at the edge of one that does not. */
export function steepestSlope(field: HeightField, tiles: { u: boolean; v: boolean }): number {
  const { cols, rows, cell, heights } = field
  let most = 0
  const at = (i: number, j: number) => heights[wrap(j, rows, tiles.v) * cols + wrap(i, cols, tiles.u)]
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const gu = cols < 2 ? 0 : (at(i + 1, j) - at(i - 1, j)) / ((tiles.u || (i > 0 && i < cols - 1) ? 2 : 1) * cell)
      const gv = rows < 2 ? 0 : (at(i, j + 1) - at(i, j - 1)) / ((tiles.v || (j > 0 && j < rows - 1) ? 2 : 1) * cell)
      const g = Math.hypot(gu, gv)
      if (g > most) most = g
    }
  }
  return Number.isFinite(most) ? most : 0
}
