// SPDX-License-Identifier: AGPL-3.0-only
// The Place tool (T45): the active layer's texture taken hold of on the
// part, turned and slid there. The worker reads how the texture runs at the
// place; every move of the handle is the layer's placement set, one step of
// the undo history from press to release.

import type { RefObject } from 'react'
import { create } from 'zustand'
import type { MeshWorkerClient } from '../../../src/core/workerClient'
import type { Vec3 } from '../../../src/core/types'
import type { SceneManager } from '../../../src/viewer/SceneManager'
import type { TileSize } from '../core/mapping'
import { turnedAbout, uvAt, type PlaceFrame } from '../core/place'
import { TEXTURE, type TextureOps } from '../core/protocol'
import { activeLayer, maskCount, useApply, type LayerState } from '../state/applyStore'
import { placeHandleOf } from '../viewer/placeHandle'
import { textureOf } from './libraryActions'
import { holdPart } from './workingPart'

interface PlaceState {
  /** Where the active layer is held, and the layer it is of. */
  held: { layer: number; frame: PlaceFrame; tile: TileSize } | null
}
export const usePlace = create<PlaceState>(() => ({ held: null }))

/** A layer's frame, read in the worker: at the painted place nearest
 *  \`near\`, or in the middle of what is painted. */
export async function readFrame(worker: MeshWorkerClient, layer: LayerState, near?: Vec3): Promise<{ frame: PlaceFrame; tile: TileSize } | null> {
  if (maskCount(layer.mask) === 0) return null
  const { field } = await textureOf(layer.textureId)
  const tile = { width: field.cols * field.cell, height: field.rows * field.cell }
  const part = await holdPart(worker)
  const frame = await worker.pluginCall<TextureOps['place']['result']>(TEXTURE, 'place', { part, mapping: layer.mapping, mask: layer.mask, tile, near } satisfies TextureOps['place']['payload'])
  return frame && { frame, tile }
}

let asked = 0
/** The slide under way: the point of the texture held, as the way from it
 *  to the place's (u, v), and where the pointer has it now. */
let sliding: { grab: [number, number]; to: Vec3; asking: boolean } | null = null

/** Take hold of the active layer, for the handle to stand on. */
export async function holdLayer(client: RefObject<MeshWorkerClient | null>, near?: Vec3): Promise<void> {
  const mine = ++asked
  const layer = activeLayer()
  const got = layer && client.current ? await readFrame(client.current, layer, near) : null
  const now = activeLayer()
  // Only for the layer as it was asked about: painted or laid otherwise
  // since, it is asked about again.
  if (mine !== asked || now?.id !== layer?.id || now?.mask !== layer?.mask || now?.mapping !== layer?.mapping) return
  usePlace.setState({ held: got && layer ? { layer: layer.id, ...got } : null })
}

export function letGo(): void {
  asked++
  sliding = null
  if (usePlace.getState().held) usePlace.setState({ held: null })
}

/** The held place moved to `to` and the texture with it. */
function slideTo(frame: PlaceFrame, to: Vec3): void {
  const l = activeLayer()
  const { held } = usePlace.getState()
  if (!l || !held || !sliding) return
  const uv = uvAt(frame, to)
  usePlace.setState({ held: { ...held, frame: { ...frame, at: to, uv } } })
  useApply.getState().updateLayer(l.id, { placement: { ...l.placement, offset: [uv[0] - sliding.grab[0], uv[1] - sliding.grab[1]] } })
}

/** Round a curve the surface runs another way than where the slide began:
 *  the frame is read again where the pointer is, one reading at a time. */
async function reread(worker: MeshWorkerClient, slide: NonNullable<typeof sliding>): Promise<void> {
  const layer = activeLayer()
  if (slide.asking || !layer) return
  slide.asking = true
  try {
    const got = await readFrame(worker, layer, slide.to)
    if (got && sliding === slide) slideTo(got.frame, slide.to)
  } catch {
    // The slide goes on by the frame it has.
  } finally {
    slide.asking = false
  }
}

/** Draw the handle for the active layer, and have it turn and slide it. */
export function drawHandle(client: RefObject<MeshWorkerClient | null>, scene: SceneManager | null, on: boolean): void {
  if (!scene) return
  const handle = placeHandleOf(scene)
  const { held } = usePlace.getState()
  const layer = activeLayer()
  if (!on || !held || !layer || layer.id !== held.layer) return handle.set(null)
  handle.set({ frame: held.frame, placement: layer.placement, tile: held.tile, color: layer.color })
  handle.onTurn = (deg) => {
    const l = activeLayer()
    const h = usePlace.getState().held
    if (l && h) useApply.getState().updateLayer(l.id, { placement: turnedAbout(l.placement, h.frame.uv, deg) })
  }
  handle.onSlide = (to) => {
    const l = activeLayer()
    const h = usePlace.getState().held
    if (!l || !h) return
    sliding ??= { grab: [h.frame.uv[0] - l.placement.offset[0], h.frame.uv[1] - l.placement.offset[1]], to, asking: false }
    sliding.to = to
    slideTo(h.frame, to)
    if (client.current) void reread(client.current, sliding)
  }
  handle.onDone = () => {
    const slid = sliding !== null
    sliding = null
    if (slid) void holdLayer(client, usePlace.getState().held?.frame.at).catch(letGo)
  }
}
