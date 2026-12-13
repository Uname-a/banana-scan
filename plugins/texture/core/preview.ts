// SPDX-License-Identifier: AGPL-3.0-only
// The Apply half's preview: the height each vertex of the part would be
// moved by, the layers taken in order — a later layer covering an earlier
// one where it is painted, or adding to it with blend 'add' — and NaN where
// no layer goes. The viewport colours the part by it, so a texture's look
// and reach are seen before anything is baked; the bake itself refines the
// mesh first, so this reads the texture as coarsely as the part is cut.

import { vertexSpacing } from './displace'
import { layerHeights, prepareLayer } from './mapping'
import type { Layer } from './types'

export function previewHeights(positions: Float32Array, indices: Uint32Array, normals: Float32Array, layers: Layer[], weights: Float32Array[]): Float32Array {
  const n = positions.length / 3
  const out = new Float32Array(n).fill(NaN)
  const footprints = vertexSpacing(positions, indices)
  layers.forEach((layer, i) => {
    const w = weights[i]
    if (!layer.visible || !w) return
    const h = layerHeights(prepareLayer(layer, positions), positions, normals, footprints)
    for (let v = 0; v < n; v++) {
      const k = w[v]
      if (!(k > 0)) continue
      const was = Number.isNaN(out[v]) ? 0 : out[v]
      out[v] = layer.blend === 'add' ? was + k * h[v] : was * (1 - k) + k * h[v]
    }
  })
  return out
}
