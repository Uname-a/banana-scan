// SPDX-License-Identifier: AGPL-3.0-only
// What the main thread asks of the Texture workspace's part of the mesh
// worker (worker.ts), by op: each request's payload and its answer. The
// heavy work — lifting heights off the scan, filtering grids, refining and
// displacing a part — runs there, off the page's thread; the ops are added
// as each half is built.

import type { BakeOptions, BakeReport } from './bake'
import type { BucketFound } from './bucket'
import type { FittedKind } from './fitMapping'
import type { BaseChoice, BaseSurface } from './baseSurface'
import type { FinishOptions, Finished } from './finish'
import type { PeriodFound } from './period'
import type { WorldBox } from './extract'
import type { CaptureWarning } from './signal'
import type { CleanStep, HeightField, SmartPart } from './types'
import type { Vec3 } from '../../../src/core/types'
import type { Layer, Mapping } from './types'

/** The plugin's id, which the worker routes its requests by. */
export const TEXTURE = 'texture'

/** Every op: its payload and its result. */
export interface TextureOps {
  /** Whether the worker's part is there: answers its op list. */
  ping: { payload: null; result: { ops: string[] } }
  /** The bucket by angle: from a vertex, across the surface while the
   *  normal turns less than `angleDeg` from one vertex to the next. */
  flood: { payload: { seed: number; angleDeg: number }; result: { vertices: Uint32Array } }
  /** The bucket by surface: the whole fitted plane, cylinder, cone or
   *  sphere under a vertex, however it is faceted. */
  fillSurface: { payload: { seed: number }; result: BucketFound | null }
  /** A plane or a cylinder fitted to a layer's painted vertices, as the
   *  mapping that lays a texture square onto it; `error` in the fit's own
   *  words when the area is not that shape. */
  fitMapping: {
    payload: { vertices: Uint32Array; kind: FittedKind }
    result: { mapping: Mapping; radius?: number } | { error: string }
  }
  /** The layers baked into the part the worker holds: each with its
   *  weight per vertex (0 out, 1 in). Answers the baked part as a binary
   *  STL, or no bytes when the run stopped short of its budget. */
  bake: {
    payload: { layers: Layer[]; weights: Float32Array[]; options: Omit<BakeOptions, 'onProgress'>; title: string }
    result: { stl: Uint8Array | null; triangles: number; report: BakeReport }
  }
  /** The preview: the height each vertex would be moved by, mm, NaN where
   *  no layer goes. */
  heights: { payload: { layers: Layer[]; weights: Float32Array[] }; result: { heights: Float32Array; low: number; high: number; spacing: number; tooFine: string[] } }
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
  smart: { payload: { tileWidth: number; up?: Vec3; front?: Vec3 }; result: SmartPart[] }
}

export type TextureOp = keyof TextureOps
