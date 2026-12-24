// SPDX-License-Identifier: AGPL-3.0-only
// How the active layer's texture is laid onto the part: triplanar, or square
// onto a plane, round an axis or unrolled onto a cylinder or cone fitted to
// the area it covers, or over that area whatever its shape. A round mapping
// takes a whole number of repeats round, so the texture closes on itself
// with no seam.

import type { RefObject } from 'react'
import type { MeshWorkerClient } from '../../../src/core/workerClient'
import { boundLength } from '../../../src/app/useUnits'
import { wordsOf } from '../../../src/i18n'
import { usePrefs } from '../../../src/state/prefsStore'
import { useStore } from '../../../src/state/store'
import { TEXTURE, type TextureOps } from '../core/protocol'
import type { FittedKind } from '../core/fitMapping'
import type { Mapping } from '../core/types'
import { activeLayer, maskVertices, useApply, type LayerState } from '../state/applyStore'
import { useTexture } from '../state/textureStore'
import { msg } from '../words'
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
 *  width round a cylinder of `radius`; any other mapping as it is. */
export function withRepeats(mapping: Mapping, radius: number | undefined, layer: LayerState): Mapping {
  if (mapping.kind !== 'cylindrical' || radius === undefined) return mapping
  const width = tileWidthOf(layer)
  if (!width || !(width > 0)) return mapping
  return { ...mapping, repeats: Math.max(1, Math.round((2 * Math.PI * radius) / width)) }
}

/** A mapping in a sentence, for the status line and the panel. */
export function mappingWords(m: Mapping) {
  const len = boundLength(usePrefs.getState().units)
  switch (m.kind) {
    case 'triplanar':
      return msg('texture.lay.on.triplanar')
    case 'planar':
      return msg('texture.lay.on.planar')
    case 'cylindrical':
      return m.repeats ? msg('texture.lay.on.repeats', { n: m.repeats }) : msg('texture.lay.on.cylindrical')
    case 'wrapped':
      return msg('texture.lay.on.wrapped', { n: m.repeats })
    case 'unrolled':
      return m.halfAngle > 0 ? msg('texture.lay.on.cone', { angle: m.halfAngle.toFixed(1) }) : msg('texture.lay.on.cylinder', { d: len.fmt(2 * m.radius, 2) })
    case 'flattened':
    case 'uv':
      return msg('texture.lay.on.flattened')
  }
}

export type Fitted = Exclude<TextureOps['fitMapping']['result'], { error: unknown }>

/** Fit the active layer's mapping to the area it covers. Says on the status
 *  line what it did or why it could not; answers what was fitted, or null. */
export async function fitLayerMapping(kind: FittedKind, client: RefObject<MeshWorkerClient | null>): Promise<Fitted | null> {
  const layer = activeLayer()
  const worker = client.current
  const store = useStore.getState()
  if (!layer || !worker || useTexture.getState().running) return null
  const { name } = layer
  const vertices = maskVertices(layer.mask)
  if (vertices.length < 6) {
    store.setStatus(msg('texture.lay.paintFirst', { name }))
    return null
  }
  useTexture.getState().setRunning('fitting') // i18n-ok: read by an agent's busy guard, in English
  try {
    const r = await worker.pluginCall<TextureOps['fitMapping']['result']>(TEXTURE, 'fitMapping', { part: await holdPart(worker), vertices, kind } satisfies TextureOps['fitMapping']['payload'])
    if ('error' in r) {
      store.setStatus(msg('texture.lay.status.failed', { name, why: r.error }))
      return null
    }
    const mapping = withRepeats(r.mapping, r.radius, layer)
    useApply.getState().updateLayer(layer.id, { mapping })
    const how = mappingWords(mapping)
    store.setStatus(
      r.follow
        ? msg('texture.lay.status.stretch', { name, how, mean: r.follow.stretch.mean.toFixed(1), max: r.follow.stretch.max.toFixed(1) })
        : r.sigma !== undefined
          ? msg('texture.lay.status.off', { name, how, sigma: boundLength(usePrefs.getState().units).fmt(r.sigma, 3) })
          : msg('texture.lay.status', { name, how }),
    )
    return { ...r, mapping }
  } catch (e) {
    store.setStatus(msg('texture.lay.status.failed', { name, why: wordsOf(e) }))
    return null
  } finally {
    useTexture.getState().setRunning(null)
  }
}
