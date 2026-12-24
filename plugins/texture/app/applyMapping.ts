// SPDX-License-Identifier: AGPL-3.0-only
// i18n-ok-file: English from before the workspace had a word list (../words), to be moved there.
// How the active layer's texture is laid onto the part: triplanar, or square
// onto a plane or round an axis fitted to the area it covers. A round
// mapping takes a whole number of repeats round, so the texture closes on
// itself with no seam.

import type { RefObject } from 'react'
import type { MeshWorkerClient } from '../../../src/core/workerClient'
import { useStore } from '../../../src/state/store'
import { TEXTURE, type TextureOps } from '../core/protocol'
import type { FittedKind } from '../core/fitMapping'
import type { Mapping } from '../core/types'
import { activeLayer, maskVertices, useApply, type LayerState } from '../state/applyStore'
import { useTexture } from '../state/textureStore'
import { holdPart } from './workingPart'
import { cachedTexture } from './libraryActions'

/** The tile's width on the part, mm: the texture's own times the layer's
 *  scale across. */
function tileWidthOf(layer: LayerState): number | null {
  const t = cachedTexture(layer.textureId)
  if (!t) return null
  return t.field.cols * t.field.cell * layer.placement.scale[0]
}

/** A round mapping given the whole number of repeats nearest the tile's
 *  width round a cylinder of \`radius\`; any other mapping as it is. */
export function withRepeats(mapping: Mapping, radius: number | undefined, layer: LayerState): Mapping {
  if (mapping.kind !== 'cylindrical' || radius === undefined) return mapping
  const width = tileWidthOf(layer)
  if (!width || !(width > 0)) return mapping
  return { ...mapping, repeats: Math.max(1, Math.round((2 * Math.PI * radius) / width)) }
}

/** The words for a mapping, for the status line and the panel. */
export function mappingWords(m: Mapping): string {
  switch (m.kind) {
    case 'triplanar':
      return 'triplanar'
    case 'planar':
      return 'flat onto the plane'
    case 'cylindrical':
      return m.repeats ? `round the axis, ${m.repeats} times` : 'round the axis'
    case 'wrapped':
      return `wrapped round the part, ${m.repeats} times`
    case 'uv':
      return 'unrolled'
  }
}

/** Fit the active layer's mapping to the area it covers: a plane or a
 *  cylinder through exactly its vertices. Says on the status line what it
 *  did or why it could not. */
export async function fitLayerMapping(kind: FittedKind, client: RefObject<MeshWorkerClient | null>): Promise<boolean> {
  const layer = activeLayer()
  const worker = client.current
  const store = useStore.getState()
  if (!layer || !worker || useTexture.getState().running) return false
  const vertices = maskVertices(layer.mask)
  if (vertices.length < 6) {
    store.setStatus(`Paint where ${layer.name} goes first: the ${kind === 'planar' ? 'plane' : 'cylinder'} is fitted to it.`)
    return false
  }
  useTexture.getState().setRunning('fitting')
  try {
    const r = await worker.pluginCall<TextureOps['fitMapping']['result']>(TEXTURE, 'fitMapping', { part: await holdPart(worker), vertices, kind } satisfies TextureOps['fitMapping']['payload'])
    if ('error' in r) {
      store.setStatus(`${layer.name}: ${r.error}`)
      return false
    }
    const mapping = withRepeats(r.mapping, r.radius, layer)
    useApply.getState().updateLayer(layer.id, { mapping })
    store.setStatus(`${layer.name} is laid ${mappingWords(mapping)}.`)
    return true
  } catch (e) {
    store.setStatus(e instanceof Error ? e.message : String(e))
    return false
  } finally {
    useTexture.getState().setRunning(null)
  }
}
