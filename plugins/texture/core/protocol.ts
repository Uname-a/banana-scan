// SPDX-License-Identifier: AGPL-3.0-only
// What the main thread asks of the Texture workspace's part of the mesh
// worker (worker.ts), by op: each request's payload and its answer. The
// heavy work — lifting heights off the scan, filtering grids, refining and
// displacing a part — runs there, off the page's thread; the ops are added
// as each half is built.

import type { BucketKind } from './bucket'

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
  fillSurface: { payload: { seed: number }; result: { vertices: Uint32Array; kind: BucketKind; sigma: number } | null }
}

export type TextureOp = keyof TextureOps
