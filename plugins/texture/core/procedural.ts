// SPDX-License-Identifier: AGPL-3.0-only
// i18n-ok-file: English from before the workspace had a word list (../words), to be moved there.
// The starter set (T22): textures made by formula at any size and depth, so
// the app ships no image with a licence of its own. Each is a height
// function periodic over a rectangle of whole repeats, sampled at cell
// centres, so the tile closes on itself exactly. Built from plane geometry
// (triangle waves crossed for a knurl, the hexagonal lattice's two
// rectangular sublattices for the nearest cell centre) and, for the random
// ones, a jittered grid of points with Worley's cellular noise ("A Cellular
// Texture Basis Function", SIGGRAPH 1996); the jitter is hashed from the
// cell's number by MurmurHash3's 32-bit finaliser (public domain), the
// numbers taken round the tile so the noise wraps.

import type { Period, Texture } from './types'
import { TextureFormatError } from './png'

export type ProceduralKind = 'knurl' | 'ribs' | 'hexagons' | 'dots' | 'pyramids' | 'stipple' | 'leather'

/** One setting of a generated texture, for the library to show. Lengths in
 *  mm, angles in degrees, fractions 0–1. */
export interface ProceduralParam {
  key: string
  type: 'length' | 'angle' | 'fraction' | 'choice' | 'seed' | 'flag'
  default: number | string | boolean
  min?: number
  max?: number
  choices?: readonly string[]
}

export interface ProceduralInfo {
  kind: ProceduralKind
  name: string
  params: readonly ProceduralParam[]
}

export type ProceduralValues = Record<string, number | string | boolean>

export interface ProceduralSpec {
  kind: ProceduralKind
  /** Any left out take their defaults; numbers out of range are brought
   *  into it. */
  params?: ProceduralValues
  /** The cell, mm; absent, an eighth of the texture's smallest feature. */
  cell?: number
}

const COMMON: readonly ProceduralParam[] = [
  { key: 'width', type: 'length', default: 20, min: 0.1, max: 1000 },
  { key: 'height', type: 'length', default: 20, min: 0.1, max: 1000 },
  { key: 'depth', type: 'length', default: 0.4, min: 0, max: 20 },
]

/** The generated textures, their settings and defaults. The tile's width
 *  and height are what is asked for; the tile made is the nearest whole
 *  number of repeats. */
export const PROCEDURAL_TEXTURES: readonly ProceduralInfo[] = [
  {
    kind: 'knurl', name: 'Diamond knurl', params: [...COMMON,
      { key: 'pitch', type: 'length', default: 1.5, min: 0.05, max: 100 },
      // Each set of grooves this far off the v axis: 30° makes the usual
      // diamond, 45° square ones.
      { key: 'angle', type: 'angle', default: 30, min: 10, max: 80 },
    ],
  },
  {
    kind: 'ribs', name: 'Straight ribs', params: [...COMMON,
      { key: 'pitch', type: 'length', default: 2, min: 0.05, max: 100 },
      { key: 'profile', type: 'choice', default: 'round', choices: ['round', 'v', 'square'] },
      // The rib's width as a share of the pitch.
      { key: 'fill', type: 'fraction', default: 0.5, min: 0.05, max: 1 },
    ],
  },
  {
    kind: 'hexagons', name: 'Hexagons', params: [...COMMON,
      // Across the flats, centre to centre.
      { key: 'size', type: 'length', default: 4, min: 0.1, max: 200 },
      { key: 'wall', type: 'length', default: 0.6, min: 0.02, max: 100 },
    ],
  },
  {
    kind: 'dots', name: 'Dots', params: [...COMMON,
      { key: 'pitch', type: 'length', default: 2, min: 0.05, max: 100 },
      { key: 'diameter', type: 'length', default: 1.2, min: 0.02, max: 100 },
      { key: 'shape', type: 'choice', default: 'dome', choices: ['dome', 'flat'] },
      { key: 'staggered', type: 'flag', default: false },
    ],
  },
  {
    kind: 'pyramids', name: 'Pyramids', params: [...COMMON,
      { key: 'pitch', type: 'length', default: 2, min: 0.05, max: 100 },
      // The flat top's width as a share of the pitch: 0 for points.
      { key: 'top', type: 'fraction', default: 0, min: 0, max: 0.9 },
    ],
  },
  {
    kind: 'stipple', name: 'Stipple', params: [...COMMON,
      // About one bump in each square this wide.
      { key: 'spacing', type: 'length', default: 1, min: 0.05, max: 100 },
      { key: 'diameter', type: 'length', default: 0.6, min: 0.02, max: 200 },
      { key: 'seed', type: 'seed', default: 1, min: 0, max: 0xffffffff },
    ],
  },
  {
    kind: 'leather', name: 'Leather', params: [...COMMON,
      // The pebbles' size, and the width of the creases between them.
      { key: 'grain', type: 'length', default: 2, min: 0.1, max: 100 },
      { key: 'crease', type: 'length', default: 0.3, min: 0.01, max: 50 },
      { key: 'seed', type: 'seed', default: 1, min: 0, max: 0xffffffff },
    ],
  },
]

/** The settings with the defaults filled in and numbers brought into
 *  range. */
export function resolveParams(kind: ProceduralKind, given: ProceduralValues = {}): ProceduralValues {
  const info = PROCEDURAL_TEXTURES.find((t) => t.kind === kind)
  if (!info) throw new TextureFormatError('procedural-unknown-kind', { kind })
  const out: ProceduralValues = {}
  for (const p of info.params) {
    const v = given[p.key]
    if (v === undefined) {
      out[p.key] = p.default
      continue
    }
    if (p.type === 'choice') {
      if (typeof v !== 'string' || !p.choices!.includes(v)) throw new TextureFormatError('procedural-bad-param', { param: p.key, value: String(v) })
      out[p.key] = v
    } else if (p.type === 'flag') {
      if (typeof v !== 'boolean') throw new TextureFormatError('procedural-bad-param', { param: p.key, value: String(v) })
      out[p.key] = v
    } else {
      if (typeof v !== 'number' || !Number.isFinite(v)) throw new TextureFormatError('procedural-bad-param', { param: p.key, value: String(v) })
      const n = p.type === 'seed' ? Math.floor(v) : v
      out[p.key] = Math.min(p.max ?? Infinity, Math.max(p.min ?? -Infinity, n))
    }
  }
  return out
}

/** A height function of the unit shape (about 0 to 1), periodic over `pu`
 *  in u and `pv` in v, and the smallest feature it has, mm. */
interface Pattern {
  pu: number
  pv: number
  feature: number
  period?: Period
  at(x: number, y: number): number
}

const frac = (t: number) => t - Math.floor(t)
/** 0 at whole numbers, 1 halfway between. */
const tri = (t: number) => 1 - Math.abs(2 * frac(t) - 1)
const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t)
const smoothstep = (t: number) => {
  const c = clamp01(t)
  return c * c * (3 - 2 * c)
}

function fmix(h: number): number {
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  h ^= h >>> 16
  return h >>> 0
}

/** A number in [0, 1) for a grid cell, a seed and which value of the cell
 *  is wanted. */
function hash(i: number, j: number, seed: number, k: number): number {
  return fmix(Math.imul(i, 0x27d4eb2d) + fmix(Math.imul(j, 0x165667b1) + fmix((seed >>> 0) + Math.imul(k, 0x9e3779b1)))) / 4294967296
}

const mod = (a: number, n: number) => ((a % n) + n) % n

/** Cells a side, at most: 4 M cells a tile. */
const MAX_SIDE = 2048

interface Layout {
  cols: number
  rows: number
  cell: number
  /** The pattern's v over the tile's v: within half a cell over the tile's
   *  height of 1, where a pattern's repeat in v is not a whole number of
   *  cells (a hexagon's √3). */
  sy: number
  pattern: Pattern
}

/** Whole repeats nearest the size asked for, and square cells that fit the
 *  tile's width exactly and its height as nearly as a few more columns can
 *  make them; the pattern is stretched in v by what is left so the tile
 *  still closes. */
function layout(pattern: Pattern, width: number, height: number, cell?: number): Layout {
  const k = Math.max(1, Math.round(width / pattern.pu))
  const m = Math.max(1, Math.round(height / pattern.pv))
  const W = k * pattern.pu
  const H = m * pattern.pv
  const target = Math.max(cell ?? pattern.feature / 8, Math.max(W, H) / MAX_SIDE)
  const c0 = Math.max(1, Math.ceil(W / target - 1e-9))
  let best = { cols: c0, rows: Math.max(1, Math.round((H * c0) / W)), err: Infinity }
  for (let cols = c0; cols <= Math.min(MAX_SIDE, Math.ceil(c0 * 1.25)); cols++) {
    const rows = Math.max(1, Math.round((H * cols) / W))
    if (rows > MAX_SIDE) break
    const err = Math.abs((rows * W) / cols - H) / H
    if (err < best.err - 1e-12) best = { cols, rows, err }
    if (err < 1e-12 || cell !== undefined) break
  }
  const c = W / best.cols
  return { cols: best.cols, rows: best.rows, cell: c, sy: H / (best.rows * c), pattern }
}

function knurl(p: ProceduralValues): Pattern {
  const pitch = p.pitch as number
  const a = ((p.angle as number) * Math.PI) / 180
  const ca = Math.cos(a)
  const sa = Math.sin(a)
  // Two sets of V grooves, each `angle` off the v axis; where both are at
  // their crest is a pyramid's point. Shifting by p / cos a in u or p / sin
  // a in v moves each set by a whole pitch.
  return {
    pu: pitch / ca,
    pv: pitch / sa,
    feature: pitch,
    period: { a: [pitch / (2 * ca), pitch / (2 * sa)], b: [pitch / (2 * ca), -pitch / (2 * sa)], confidence: 1 },
    at: (x, y) => Math.min(tri((x * ca - y * sa) / pitch), tri((x * ca + y * sa) / pitch)),
  }
}

function ribs(p: ProceduralValues, cell: () => number): Pattern {
  const pitch = p.pitch as number
  const fill = p.fill as number
  const half = (fill * pitch) / 2
  const profile = p.profile as string
  return {
    pu: pitch,
    pv: pitch,
    // The rib or the gap between, whichever is narrower; ribs that all but
    // touch leave a gap no one would size the grid by.
    feature: (1 - fill >= 0.05 ? Math.min(fill, 1 - fill) : fill) * pitch,
    period: { a: [pitch, 0], b: [0, pitch], confidence: 1 },
    at: (x) => {
      const t = Math.abs(frac(x / pitch) - 0.5) * pitch
      if (profile === 'v') return Math.max(0, 1 - t / half)
      // Square edges eased over one cell, as a pixel's share of the rib.
      if (profile === 'square') return clamp01((half - t) / cell() + 0.5)
      return t < half ? Math.sqrt(1 - (t / half) ** 2) : 0
    },
  }
}

function hexagons(p: ProceduralValues, cell: () => number): Pattern {
  const s = p.size as number
  const wall = Math.min(p.wall as number, 0.9 * s)
  const h = s * Math.sqrt(3)
  const r3 = Math.sqrt(3) / 2
  return {
    pu: s,
    pv: h,
    feature: Math.min(wall, s - wall),
    period: { a: [s, 0], b: [s / 2, h / 2], confidence: 1 },
    at: (x, y) => {
      // The hexagonal lattice is two rectangular ones, s × s√3, the second
      // shifted by half of each; the nearer of their nearest points is the
      // nearest centre.
      const ax = s * Math.round(x / s)
      const ay = h * Math.round(y / h)
      const bx = s * (Math.floor(x / s) + 0.5)
      const by = h * (Math.floor(y / h) + 0.5)
      const da = (x - ax) ** 2 + (y - ay) ** 2
      const db = (x - bx) ** 2 + (y - by) ** 2
      const dx = Math.abs(da <= db ? x - ax : x - bx)
      const dy = Math.abs(da <= db ? y - ay : y - by)
      // Distance from the centre across the flats; the wall's middle is at s / 2.
      const d = Math.max(dx, dx / 2 + dy * r3)
      return clamp01((wall / 2 - (s / 2 - d)) / cell() + 0.5)
    },
  }
}

function dots(p: ProceduralValues, cell: () => number): Pattern {
  const pitch = p.pitch as number
  const staggered = p.staggered as boolean
  const spacing = staggered ? pitch / Math.SQRT2 : pitch
  const r = Math.min(p.diameter as number, spacing) / 2
  const flat = p.shape === 'flat'
  const bump = (rho: number) => (flat ? clamp01((r - rho) / cell() + 0.5) : rho < r ? Math.sqrt(1 - (rho / r) ** 2) : 0)
  const gap = spacing - 2 * r
  return {
    pu: pitch,
    pv: pitch,
    feature: gap > 0.05 * spacing ? Math.min(2 * r, gap) : 2 * r,
    period: staggered ? { a: [pitch, 0], b: [pitch / 2, pitch / 2], confidence: 1 } : { a: [pitch, 0], b: [0, pitch], confidence: 1 },
    at: (x, y) => {
      const fx = frac(x / pitch)
      const fy = frac(y / pitch)
      const ax = fx - 0.5
      const ay = fy - 0.5
      let v = bump(Math.sqrt(ax * ax + ay * ay) * pitch)
      if (staggered) {
        const bx = fx - Math.round(fx)
        const by = fy - Math.round(fy)
        v = Math.max(v, bump(Math.sqrt(bx * bx + by * by) * pitch))
      }
      return v
    },
  }
}

function pyramids(p: ProceduralValues): Pattern {
  const pitch = p.pitch as number
  const top = p.top as number
  return {
    pu: pitch,
    pv: pitch,
    feature: pitch,
    period: { a: [pitch, 0], b: [0, pitch], confidence: 1 },
    at: (x, y) => {
      const m = Math.max(Math.abs(2 * frac(x / pitch) - 1), Math.abs(2 * frac(y / pitch) - 1))
      return Math.min(1, (1 - m) / (1 - top))
    },
  }
}

/** One point jittered in each square of a grid `cu` × `cv` squares, at
 *  least `margin` (a share of the square) off its edges, and a third number
 *  for the square to use as it likes; the squares numbered round the tile
 *  so the points repeat with it. */
function jitter(cu: number, cv: number, seed: number, k: number, margin: number) {
  const table = new Float64Array(cu * cv * 3)
  const span = 1 - 2 * margin
  for (let j = 0; j < cv; j++) {
    for (let i = 0; i < cu; i++) {
      const at = (j * cu + i) * 3
      table[at] = margin + span * hash(i, j, seed, k)
      table[at + 1] = margin + span * hash(i, j, seed, k + 1)
      table[at + 2] = hash(i, j, seed, k + 2)
    }
  }
  // One array handed back each time, read at once by the caller: the
  // sampler runs millions of times a tile.
  const out: [number, number, number] = [0, 0, 0]
  return (ci: number, cj: number): [number, number, number] => {
    // Inside the tile but for one square round it, as the sampler asks.
    const i = ci >= 0 && ci < cu ? ci : mod(ci, cu)
    const j = cj >= 0 && cj < cv ? cj : mod(cj, cv)
    const at = (j * cu + i) * 3
    out[0] = table[at]
    out[1] = table[at + 1]
    out[2] = table[at + 2]
    return out
  }
}

/** The squares of a random texture's grid kept to `most`, their size
 *  raised if need be: finer than a few cells a square shows nothing. */
function squares(width: number, height: number, size: number, most: number): { size: number; cu: number; cv: number } {
  const s = Math.max(size, Math.sqrt((width * height) / most))
  return { size: s, cu: Math.max(1, Math.round(width / s)), cv: Math.max(1, Math.round(height / s)) }
}

function stipple(p: ProceduralValues): Pattern {
  const { size: spacing, cu, cv } = squares(p.width as number, p.height as number, p.spacing as number, 512 * 512)
  // A bump no wider across than two squares, so the squares round the
  // point's own are all that can reach it.
  const r0 = Math.min(p.diameter as number, 2 * spacing) / 2
  const point = jitter(cu, cv, p.seed as number, 0, 0)
  return {
    pu: cu * spacing,
    pv: cv * spacing,
    feature: r0,
    at: (x, y) => {
      const i = Math.floor(x / spacing)
      const j = Math.floor(y / spacing)
      let v = 0
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          const q = point(i + di, j + dj)
          const jx = q[0]
          const jy = q[1]
          const h = q[2]
          // Each bump its own size and height, within a quarter.
          const r = r0 * (0.75 + 0.25 * h)
          const rho2 = ((x - (i + di + jx) * spacing) ** 2 + (y - (j + dj + jy) * spacing) ** 2) / (r * r)
          if (rho2 < 1) v = Math.max(v, (0.5 + 0.5 * h) * (1 - rho2) ** 2)
        }
      }
      return v
    },
  }
}

/** The nearest and second nearest of the jittered points, mm, into
 *  `out`: called twice a cell, so nothing is allocated. */
function worley(x: number, y: number, size: number, point: (i: number, j: number) => [number, number, number], out: Float64Array): void {
  const i = Math.floor(x / size)
  const j = Math.floor(y / size)
  let f1 = Infinity
  let f2 = Infinity
  for (let dj = -1; dj <= 1; dj++) {
    for (let di = -1; di <= 1; di++) {
      const q = point(i + di, j + dj)
      const dx = x - (i + di + q[0]) * size
      const dy = y - (j + dj + q[1]) * size
      const d = Math.sqrt(dx * dx + dy * dy)
      if (d < f1) {
        f2 = f1
        f1 = d
      } else if (d < f2) f2 = d
    }
  }
  out[0] = f1
  out[1] = f2
}

function leather(p: ProceduralValues): Pattern {
  const { size: grain, cu, cv } = squares(p.width as number, p.height as number, p.grain as number, 256 * 256)
  const crease = Math.min(p.crease as number, grain / 2)
  const seed = p.seed as number
  // The points kept off their squares' edges so the 3 × 3 squares round a
  // place nearly always hold its two nearest; a rare miss is a faint kink
  // in one crease, never a seam (the noise repeats exactly either way).
  const coarse = jitter(cu, cv, seed, 0, 0.15)
  const fine = jitter(3 * cu, 3 * cv, seed, 7, 0.15)
  const f = new Float64Array(2)
  const g = new Float64Array(2)
  return {
    pu: cu * grain,
    pv: cv * grain,
    feature: crease,
    at: (x, y) => {
      // Half of F2 − F1 is about the distance to the crease between two
      // pebbles: flat-topped, slightly domed pebbles with soft creases, and
      // a finer set of wrinkles over them.
      worley(x, y, grain, coarse, f)
      const pebble = smoothstep((f[1] - f[0]) / 2 / crease) * (1 - 0.3 * Math.min(1, (f[0] / grain) ** 2))
      worley(x, y, grain / 3, fine, g)
      const wrinkle = smoothstep((g[1] - g[0]) / 2 / (crease / 2))
      return 0.85 * pebble + 0.15 * wrinkle
    },
  }
}

/** How a generated texture is laid out and its height at any place, the
 *  unit shape before it is scaled to the depth: `at(x, y)` repeats over
 *  `cols * cell` in u and `rows * cell` in v exactly. */
export interface ProceduralSampler {
  kind: ProceduralKind
  params: ProceduralValues
  cols: number
  rows: number
  cell: number
  period?: Period
  at(x: number, y: number): number
}

export function proceduralSampler(spec: ProceduralSpec): ProceduralSampler {
  const params = resolveParams(spec.kind, spec.params)
  if (spec.cell !== undefined && !(spec.cell > 0 && Number.isFinite(spec.cell))) {
    throw new TextureFormatError('procedural-bad-param', { param: 'cell', value: String(spec.cell) })
  }
  // Patterns whose edges are eased over one cell need the cell, which is
  // only known once the layout has been chosen from the pattern's feature.
  let cellNow = spec.cell ?? 0
  const cell = () => cellNow
  let pattern: Pattern
  switch (spec.kind) {
    case 'knurl': pattern = knurl(params); break
    case 'ribs': pattern = ribs(params, cell); break
    case 'hexagons': pattern = hexagons(params, cell); break
    case 'dots': pattern = dots(params, cell); break
    case 'pyramids': pattern = pyramids(params); break
    case 'stipple': pattern = stipple(params); break
    case 'leather': pattern = leather(params); break
  }
  const l = layout(pattern, params.width as number, params.height as number, spec.cell)
  cellNow = l.cell
  const sy = l.sy
  const period = pattern.period
    ? { a: [pattern.period.a[0], pattern.period.a[1] / sy] as [number, number], b: [pattern.period.b[0], pattern.period.b[1] / sy] as [number, number], confidence: 1 }
    : undefined
  return {
    kind: spec.kind,
    params,
    cols: l.cols,
    rows: l.rows,
    cell: l.cell,
    period,
    at: (x, y) => pattern.at(x, y * sy),
  }
}

/** A generated texture: the sampler's shape at each cell's centre, scaled
 *  so it runs from 0 to the depth asked for exactly (0 the floor between
 *  the features, the base surface the texture stands out of). */
export function makeProcedural(spec: ProceduralSpec): Texture {
  const s = proceduralSampler(spec)
  const { cols, rows, cell } = s
  const raw = new Float64Array(cols * rows)
  let min = Infinity
  let max = -Infinity
  for (let r = 0; r < rows; r++) {
    const y = (r + 0.5) * cell
    for (let c = 0; c < cols; c++) {
      const v = s.at((c + 0.5) * cell, y)
      raw[r * cols + c] = v
      if (v < min) min = v
      if (v > max) max = v
    }
  }
  const depth = s.params.depth as number
  const scale = max > min ? depth / (max - min) : 0
  const heights = new Float32Array(cols * rows)
  for (let i = 0; i < raw.length; i++) heights[i] = (raw[i] - min) * scale
  const info = PROCEDURAL_TEXTURES.find((t) => t.kind === spec.kind)!
  const texture: Texture = {
    name: info.name,
    field: { cols, rows, cell, heights },
    tiles: { u: true, v: true },
    credit: { author: 'Banana Scan', licence: '' },
  }
  if (s.period) texture.period = s.period
  return texture
}
