// SPDX-License-Identifier: AGPL-3.0-only
// The shapes the Texture workspace's parts hand each other: a height field,
// a texture, the cleanup recipe, how a texture is laid onto a part, and what
// the smart tool finds. Kept in one place so Capture, the file, Apply and the
// smart tool agree on them; every length is in millimetres, as the agent API
// and the project file have them.

import type { Vec3 } from '../../../src/core/types'

/** A grid of heights over a rectangle: `cols` × `rows` square cells of
 *  `cell` mm, row by row, row 0 at the low v, column 0 at the low u. A
 *  height is mm off the base surface it was read against (positive out of
 *  the part); NaN where nothing was read. */
export interface HeightField {
  cols: number
  rows: number
  cell: number
  heights: Float32Array
}

/** The two vectors a regular pattern repeats by, in mm across the field
 *  (u, v), and how sure the finding is, 0 to 1. */
export interface Period {
  a: [number, number]
  b: [number, number]
  confidence: number
}

/** Areal roughness of a texture (ISO 25178-2 names), mm, and what bears on
 *  whether it can be printed: the steepest slope, degrees, and the narrowest
 *  feature, mm. */
export interface SurfaceStats {
  sa: number
  sq: number
  sz: number
  maxSlopeDeg: number
  narrowest: number
}

/** One step of the cleanup, run in order from the raw grid. */
export type CleanStep =
  /** Take out the tilt (order 1), a bow too (2), or everything wider than
   *  `cutoff` mm (a Gaussian filter, ISO 16610-21). */
  | { step: 'level'; order?: 1 | 2; cutoff?: number }
  /** Smooth out noise finer than `width` mm. */
  | { step: 'denoise'; kind: 'gaussian' | 'median' | 'bilateral'; width: number; range?: number }
  /** Clip heights beyond these percentiles (0–100). */
  | { step: 'spikes'; low: number; high: number }
  /** Fill empty cells from their rim. */
  | { step: 'holes' }
  /** Blend the tile's opposite edges over `width` mm so it closes. */
  | { step: 'seams'; width: number; kind?: 'quilt' | 'fade' }
  /** Depth: scale by `scale`, or set the peak to valley to `peakToValley`
   *  mm; clamp; invert; choose what height is zero. */
  | { step: 'depth'; scale?: number; peakToValley?: number; clamp?: [number, number]; invert?: boolean; zero?: 'mean' | 'floor' | 'peak' }
  /** Resample to another tile size, mm, keeping or not the aspect. */
  | { step: 'resize'; width: number; height: number }
  /** Turn by a quarter turn, or mirror. */
  | { step: 'turn'; quarter: 0 | 1 | 2 | 3; mirrorU?: boolean; mirrorV?: boolean }

/** Where a texture came from, for the file and the readout. */
export interface TextureSource {
  scan?: string
  base?: string
  cell?: number
  noise?: number
  app?: string
  made?: string
}

/** A texture as the workspace holds it: a tile of heights that repeats,
 *  the tile `field.cols * field.cell` mm wide and `field.rows * field.cell`
 *  mm high, with no empty cells. */
export interface Texture {
  name: string
  field: HeightField
  /** Whether the tile closes on itself across u, across v. */
  tiles: { u: boolean; v: boolean }
  period?: Period
  stats?: SurfaceStats
  source?: TextureSource
  /** The cleanup that made `field` from `raw`. */
  recipe?: CleanStep[]
  /** The grid as extracted, before cleanup, so it can be cleaned again. */
  raw?: HeightField
  credit?: { author: string; licence: string }
}

/** How a texture is laid onto a part: which way its u and v run. */
export type Mapping =
  /** Three planar projections blended by the surface's normal. */
  | { kind: 'triplanar'; sharpness?: number }
  /** Square onto a plane. */
  | { kind: 'planar'; origin: Vec3; normal: Vec3; u?: Vec3 }
  /** Round an axis: u is the arc round it at the surface, v the height
   *  along it. `repeats`, a whole number, fits the tile that many times
   *  round so it closes with no seam; absent, the tile keeps its width. */
  | { kind: 'cylindrical'; origin: Vec3; axis: Vec3; repeats?: number; seam?: Vec3 }
  /** Round a part's own axis by arc length along its sections — a handle
   *  whose girth changes — with a whole number of repeats round each. */
  | { kind: 'wrapped'; origin: Vec3; axis: Vec3; repeats: number; seam?: Vec3 }
  /** Laid on a cylinder or cone by unrolling it, true to size all over: v
   *  runs up the axis, u to the right of it seen from outside. `radius` is
   *  at `origin`, growing along the axis by `halfAngle` degrees — nought a
   *  cylinder. `front` is the way the middle of the texture faces; the seam
   *  runs up the other side. */
  | { kind: 'unrolled'; origin: Vec3; axis: Vec3; radius: number; halfAngle: number; front?: Vec3 }
  /** Over any painted patch, laid out flat with the least stretch and held
   *  at a place on it, `u` the texture's direction there. */
  | { kind: 'flattened'; origin: Vec3; normal: Vec3; u: Vec3 }
  /** Per vertex (u, v) in mm, worked out beforehand: a flattened patch
   *  once it is laid out (core/follow). */
  | { kind: 'uv'; uv: Float32Array }

/** Scale, turn and shift of a texture on the part, applied in its (u, v)
 *  before it is sampled. */
export interface Placement {
  scale: [number, number]
  rotationDeg: number
  offset: [number, number]
}

/** How the falloff at a mask's edge runs from nothing to full depth. */
export type FalloffCurve = 'linear' | 'smooth' | 'ease'

/** One texture on the part. */
export interface Layer {
  id: number
  name: string
  texture: Texture
  mapping: Mapping
  placement: Placement
  /** Peak to valley it is put on at, mm; the texture's own when absent. */
  depth?: number
  /** Outward from the surface, into it, or both ways about the zero
   *  level. */
  direction: 'out' | 'in' | 'both'
  /** Cover the layers below where it is, or add to them. */
  blend: 'cover' | 'add'
  falloff: { distance: number; curve: FalloffCurve }
  visible: boolean
}

/** What a part of the model is, to the smart tool. */
export type PartKind = 'handle' | 'knob' | 'lever' | 'face' | 'bed' | 'bore' | 'thread' | 'detail' | 'mating' | 'other'

/** The kinds the smart tool keeps a texture off unless told otherwise. */
export const KEEP_CLEAR: readonly PartKind[] = ['bore', 'thread', 'detail', 'mating', 'bed']

/** A part of the model the smart tool found. */
export interface SmartPart {
  id: number
  kind: PartKind
  /** How well it fits its kind, 0 to 1. */
  score: number
  /** The vertices it holds, of the mesh it was found on. */
  vertices: Uint32Array
  /** Its long axis through its middle, and its length along it, mm. */
  axis?: { origin: Vec3; direction: Vec3 }
  length?: number
  /** Its typical diameter across the axis, mm, and how much that varies
   *  along it (0 for steady). */
  girth?: number
  girthSpread?: number
  /** Surface area, mm². */
  area: number
  /** The mapping that suits it, with the fade off its ends, mm. */
  mapping?: Mapping
  fadeEnds?: number
  /** Why it is this kind, in words. */
  note: string
}

/** A mesh as plain arrays: xyz per vertex in mm, three vertex numbers a
 *  triangle. */
export interface PlainMesh {
  positions: Float32Array
  indices: Uint32Array
}
