// SPDX-License-Identifier: AGPL-3.0-only
// What the main thread asks of the Texture workspace's part of the mesh
// worker (worker.ts), by op: each request's payload and its answer. The
// heavy work — lifting heights off the scan, filtering grids, refining and
// displacing a part — runs there, off the page's thread; the ops are added
// as each half is built.

import type { BakeOptions, BakeReport } from './bake'
import type { BucketFound } from './bucket'
import type { Words } from '../../../src/i18n'
import type { FittedKind } from './fitMapping'
import type { FollowReport } from './follow'
import type { TileSize } from './mapping'
import type { PlaceFrame } from './place'
import type { BaseChoice, BaseSurface } from './baseSurface'
import type { FinishOptions, Finished } from './finish'
import type { PeriodFound } from './period'
import type { CutPlan, PartCut } from './partCut'
import type { CreaseSetting, ScanRender } from '../../../src/core/geometry/crease'
import type { WorldBox } from './extract'
import type { CaptureWarning } from './signal'
import type { CleanStep, HeightField, SmartPart } from './types'
import type { Vec3 } from '../../../src/core/types'
import type { Layer, Mapping } from './types'

/** The plugin's id, which the worker routes its requests by. */
export const TEXTURE = 'texture'

/** Which mesh an op of the Apply half reads: the number the page gave the
 *  part's finer copy (partSet), or null for the scan itself. An op naming a
 *  copy the worker does not hold is refused. */
export type PartKey = number | null

/** Where the bucket starts: a vertex, or the vertex nearest a place. */
export type Seed = number | Vec3

/** The copy as the viewport draws it: with its sharp edges split. */
export type PartRender = ScanRender & { vertexCount: number; triangleCount: number }

/** Every op: its payload and its result. */
export interface TextureOps {
  /** Whether the worker's part is there: answers its op list. */
  ping: { payload: null; result: { ops: string[] } }
  /** How coarse the scan is to paint on, and what cutting it to `edge` —
   *  left out, one for its size — would make. */
  partPlan: { payload: { edge?: number }; result: CutPlan }
  /** The scan cut to `edge`, or null when nothing on it is longer: how it
   *  was cut, kept in the worker under `key`. With `masks` over the copy
   *  held under `from` (the scan, null), the same areas on the new one. */
  partMake: { payload: { edge: number; key: number; from: PartKey; masks: Uint8Array[] }; result: { cut: PartCut; masks: Uint8Array[] } | null }
  /** Whether the worker holds the copy `key`. */
  partHeld: { payload: { key: number }; result: boolean }
  /** Hold this copy of the scan; false when it was cut from another mesh. */
  partSet: { payload: { key: number; cut: PartCut }; result: boolean }
  /** The copy held, to draw. */
  partRender: { payload: { key: number; crease: CreaseSetting }; result: PartRender }
  /** The bucket by angle: from a vertex, across the surface while the
   *  normal turns less than `angleDeg` from one vertex to the next. */
  flood: { payload: { part: PartKey; seed: Seed; angleDeg: number }; result: { vertices: Uint32Array } }
  /** The bucket by surface: the whole fitted plane, cylinder, cone or
   *  sphere under a vertex, however it is faceted. */
  fillSurface: { payload: { part: PartKey; seed: Seed }; result: BucketFound | null }
  /** A plane, a cylinder or a cone fitted to a layer's painted vertices, as
   *  the mapping that lays a texture square onto it or unrolls it, with how
   *  far they lie off it; or the area laid out flat, whatever its shape,
   *  with how far that stretched it. `error` in the fit's own words when it
   *  cannot be. */
  fitMapping: {
    payload: { part: PartKey; vertices: Uint32Array; kind: FittedKind }
    result: { mapping: Mapping; radius?: number; sigma?: number; follow?: FollowReport } | { error: Words }
  }
  /** Where a layer is taken hold of to be turned or slid: how its texture
   *  runs at the painted place nearest `near`, or in the middle of what is
   *  painted. Null with nothing painted. */
  place: { payload: { part: PartKey; mapping: Mapping; mask: Uint8Array; tile: TileSize; near?: Vec3 }; result: PlaceFrame | null }
  /** The layers baked into the part the worker holds: each with its
   *  weight per vertex (0 out, 1 in). Answers the baked part as a binary
   *  STL, or no bytes when the run stopped short of its budget. */
  bake: {
    payload: { part: PartKey; layers: Layer[]; weights: Float32Array[]; options: Omit<BakeOptions, 'onProgress'>; title: string }
    result: { stl: Uint8Array | null; triangles: number; report: BakeReport }
  }
  /** The preview: the height each vertex would be moved by, mm, NaN where
   *  no layer goes. */
  heights: { payload: { part: PartKey; layers: Layer[]; weights: Float32Array[] }; result: { heights: Float32Array; low: number; high: number; spacing: number; tooFine: string[] } }
  /** The Capture half's lift: the relief of the marked region off its base
   *  surface, as a height field. */
  capture: {
    payload: { region?: Uint32Array; box?: WorldBox; base: BaseChoice; cell?: number }
    result: { field: HeightField; base: BaseSurface; warnings: CaptureWarning[]; noise: number; depth: number; emptyShare: number; edge: number }
  }
  /** The repeat of a relief, after the recipe. */
  period: { payload: { field: HeightField; recipe: CleanStep[] }; result: PeriodFound }
  /** Crop, clean and tile: the texture's field and readouts. */
  finish: { payload: { field: HeightField; options: FinishOptions }; result: Finished }
  /** The smart tool: the part's handles, knobs, levers and faces, and what
   *  to keep clear, each with its vertices and the mapping that suits it
   *  for a tile `tileWidth` mm wide. */
  smart: { payload: { part: PartKey; tileWidth: number; up?: Vec3; front?: Vec3 }; result: SmartPart[] }
}

export type TextureOp = keyof TextureOps
