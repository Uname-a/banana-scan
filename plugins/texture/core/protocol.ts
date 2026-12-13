// SPDX-License-Identifier: AGPL-3.0-only
// What the main thread asks of the Texture workspace's part of the mesh
// worker (worker.ts), by op: each request's payload and its answer. The
// heavy work — lifting heights off the scan, filtering grids, refining and
// displacing a part — runs there, off the page's thread; the ops are added
// as each half is built.

/** The plugin's id, which the worker routes its requests by. */
export const TEXTURE = 'texture'

/** Every op: its payload and its result. */
export interface TextureOps {
  /** Whether the worker's part is there: answers its op list. */
  ping: { payload: null; result: { ops: string[] } }
}

export type TextureOp = keyof TextureOps
