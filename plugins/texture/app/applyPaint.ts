// SPDX-License-Identifier: AGPL-3.0-only
// i18n-ok-file: English from before the workspace had a word list (../words), to be moved there.
// The Apply half's painting, between the viewport and the layers store: the
// active layer's mask shown in the marking, a brush stroke read back from
// it, and a bucket click filled in the worker and put into it.

import type { RefObject } from 'react'
import type { MeshWorkerClient } from '../../../src/core/workerClient'
import type { PickHit, SceneManager } from '../../../src/viewer/SceneManager'
import { useMark } from '../../../src/state/markStore'
import { useStore } from '../../../src/state/store'
import { historyAction } from '../../../src/state/historyStore'
import { TEXTURE, type Seed, type TextureOps } from '../core/protocol'
import { activeLayer, maskCount, maskVertices, useApply } from '../state/applyStore'
import { useTexture } from '../state/textureStore'
import type { Mapping } from '../core/types'
import { sentences } from '../../../src/i18n'
import { msg } from '../words'
import { mappingWords, withRepeats } from './applyMapping'
import { holdPart, partInView } from './workingPart'

/** The vertex a click lands nearest: the corner of the hit triangle with
 *  the largest weight. */
export function seedOf(hit: PickHit): number {
  let best = 0
  for (let i = 1; i < hit.vertices.length; i++) if (hit.weights[i] > hit.weights[best]) best = i
  return hit.vertices[best]
}

/** Show the active layer's mask in the marking, or clear it with none. */
export function showActiveMask(scene: SceneManager | null): void {
  // The masks number the mesh the layers are on: nothing is marked until it
  // is the one on screen.
  if (!scene || !partInView()) return
  const layer = activeLayer()
  if (layer) scene.setPaintedVertices(maskVertices(layer.mask), layer.color)
  else scene.clearPaint()
}

/** A brush stroke ended: the marking is the active layer's mask. */
export function brushChanged(scene: SceneManager | null): boolean {
  const s = useApply.getState()
  const layer = activeLayer(s)
  if (!scene || !layer || s.tool !== 'brush' || useTexture.getState().half !== 'apply') return false
  // What is marked now is another mesh's vertices while the part's finer
  // copy is put on screen or taken off.
  if (!partInView()) return true
  const vertices = scene.paintedVertices()
  // The marking is also told of when the layer was shown in it: no stroke.
  if (vertices.length === maskCount(layer.mask) && vertices.every((v) => layer.mask[v] === 1)) return true
  s.setMask(layer.id, vertices, s.vertexCount)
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
export async function bucketFill(seed: Seed, client: RefObject<MeshWorkerClient | null>, scene: RefObject<SceneManager | null>): Promise<{ vertices: number; kind: string; covers: number } | null> {
  const s = useApply.getState()
  const layer = activeLayer(s)
  const worker = client.current
  if (!layer || !worker) return null
  const tex = useTexture.getState()
  if (tex.running) return null
  const store = useStore.getState()
  tex.setRunning('filling')
  try {
    const part = await holdPart(worker)
    let vertices: Uint32Array
    let said: string
    let mapping: Mapping | undefined
    if (s.bucketMode === 'angle') {
      const r = await worker.pluginCall<TextureOps['flood']['result']>(TEXTURE, 'flood', { part, seed, angleDeg: s.bucketAngle } satisfies TextureOps['flood']['payload'])
      vertices = r.vertices
      said = `the surface within ${s.bucketAngle}° of turn`
    } else {
      const r = await worker.pluginCall<TextureOps['fillSurface']['result']>(TEXTURE, 'fillSurface', { part, seed } satisfies TextureOps['fillSurface']['payload'])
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
    historyAction(msg('texture.step.fill', { name: layer.name }), () => {
      useApply.getState().fill(layer.id, vertices, erase)
      if (first && mapping) useApply.getState().updateLayer(layer.id, { mapping })
    })
    showActiveMask(scene.current)
    const after = activeLayer()
    const covers = maskCount(after?.mask ?? new Uint8Array())
    const filled = `${erase ? 'Took' : 'Filled'} ${said} — ${vertices.length.toLocaleString('en-US')} vertices; ${after?.name ?? 'the layer'} covers ${covers.toLocaleString('en-US')}.`
    store.setStatus(first && mapping ? sentences([filled, mappingWords(mapping)]) : filled)
    return { vertices: vertices.length, kind: said, covers }
  } catch (e) {
    store.setStatus(e instanceof Error ? e.message : String(e))
    throw e
  } finally {
    useTexture.getState().setRunning(null)
  }
}
