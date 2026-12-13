// SPDX-License-Identifier: AGPL-3.0-only
// The Apply half's painting, between the viewport and the layers store: the
// active layer's mask shown in the marking, a brush stroke read back from
// it, and a bucket click filled in the worker and put into it.

import type { RefObject } from 'react'
import type { MeshWorkerClient } from '../../../src/core/workerClient'
import type { PickHit, SceneManager } from '../../../src/viewer/SceneManager'
import { useMark } from '../../../src/state/markStore'
import { useStore } from '../../../src/state/store'
import { TEXTURE, type TextureOps } from '../core/protocol'
import { activeLayer, maskCount, maskVertices, useApply } from '../state/applyStore'
import { useTexture } from '../state/textureStore'
import type { Mapping } from '../core/types'
import { mappingWords, withRepeats } from './applyMapping'

/** The vertex a click lands nearest: the corner of the hit triangle with
 *  the largest weight. */
export function seedOf(hit: PickHit): number {
  let best = 0
  for (let i = 1; i < hit.vertices.length; i++) if (hit.weights[i] > hit.weights[best]) best = i
  return hit.vertices[best]
}

/** Show the active layer's mask in the marking, or clear it with none. */
export function showActiveMask(scene: SceneManager | null): void {
  if (!scene) return
  const layer = activeLayer()
  if (layer) scene.setPaintedVertices(maskVertices(layer.mask), layer.color)
  else scene.clearPaint()
}

/** A brush stroke ended: the marking is the active layer's mask. */
export function brushChanged(scene: SceneManager | null): boolean {
  const s = useApply.getState()
  const layer = activeLayer(s)
  if (!scene || !layer || s.tool !== 'brush' || useTexture.getState().half !== 'apply') return false
  s.setMask(layer.id, scene.paintedVertices(), useStore.getState().vertexCount)
  return true
}

/** A click with the bucket: fill (or, with the marking's erase on, take
 *  away) the surface under it on the active layer. */
export async function bucketClick(hit: PickHit, client: RefObject<MeshWorkerClient | null>, scene: RefObject<SceneManager | null>): Promise<void> {
  if (useApply.getState().tool !== 'bucket') return
  // A failure is already on the status line.
  await bucketFill(seedOf(hit), client, scene).catch(() => null)
}

/** The bucket from a vertex, as the panel's settings say; answers the
 *  vertices filled (or taken away), or null when it did nothing. */
export async function bucketFill(seed: number, client: RefObject<MeshWorkerClient | null>, scene: RefObject<SceneManager | null>): Promise<{ vertices: number; kind: string; covers: number } | null> {
  const s = useApply.getState()
  const layer = activeLayer(s)
  const worker = client.current
  if (!layer || !worker) return null
  const tex = useTexture.getState()
  if (tex.running) return null
  const store = useStore.getState()
  tex.setRunning('filling')
  try {
    let vertices: Uint32Array
    let said: string
    let mapping: Mapping | undefined
    if (s.bucketMode === 'angle') {
      const r = await worker.pluginCall<TextureOps['flood']['result']>(TEXTURE, 'flood', { seed, angleDeg: s.bucketAngle } satisfies TextureOps['flood']['payload'])
      vertices = r.vertices
      said = `the surface within ${s.bucketAngle}° of turn`
    } else {
      const r = await worker.pluginCall<TextureOps['fillSurface']['result']>(TEXTURE, 'fillSurface', { seed } satisfies TextureOps['fillSurface']['payload'])
      if (!r) {
        store.setStatus('No plane, cylinder, cone or sphere fits there — use the bucket by angle, or the brush, on a freeform surface.')
        return null
      }
      vertices = r.vertices
      said = r.kind === 'face' ? 'the flat face' : `the ${r.kind}`
      if (r.mapping) mapping = withRepeats(r.mapping, r.radius, layer)
    }
    const erase = useMark.getState().erase
    // A layer's first fill lays it square onto the surface filled, unless
    // its mapping was already chosen: triplanar blurs a face that is not
    // square to the axes, and a round grip wants its repeats round it.
    const first = maskCount(layer.mask) === 0 && layer.mapping.kind === 'triplanar' && !erase
    useApply.getState().fill(layer.id, vertices, erase)
    if (first && mapping) useApply.getState().updateLayer(layer.id, { mapping })
    showActiveMask(scene.current)
    const after = activeLayer()
    const covers = maskCount(after?.mask ?? new Uint8Array())
    const laid = first && mapping ? `, laid ${mappingWords(mapping)}` : ''
    store.setStatus(`${erase ? 'Took' : 'Filled'} ${said} — ${vertices.length.toLocaleString('en-US')} vertices; ${after?.name ?? 'the layer'} covers ${covers.toLocaleString('en-US')}${laid}.`)
    return { vertices: vertices.length, kind: said, covers }
  } catch (e) {
    store.setStatus(e instanceof Error ? e.message : String(e))
    throw e
  } finally {
    useTexture.getState().setRunning(null)
  }
}
