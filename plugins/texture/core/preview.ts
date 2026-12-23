// SPDX-License-Identifier: AGPL-3.0-only
// The Apply half's preview: the height each vertex of the part would be
// moved by, the layers taken in order — a later layer covering an earlier
// one where it is painted, or adding to it with blend 'add' — and NaN where
// no layer goes. The viewport colours the part by it, so a texture's look
// and reach are seen before anything is baked; the bake itself refines the
// mesh first, so this reads the texture as coarsely as the part is cut.
//
// It reads each vertex blurred over twice its mean edge, not at its
// shortest edge as the bake does: a scan's mesh is uneven, and detail finer
// than the points lie apart — a knurl's narrow grooves — read unblurred
// lands on the points at random and speckles. Blurred over two spacings,
// the sampling theorem's bound, it fades out and what the points can carry
// is left.

import { layerHeights, prepareLayer } from './mapping'
import type { Layer } from './types'

export function previewHeights(positions: Float32Array, indices: Uint32Array, normals: Float32Array, layers: Layer[], weights: Float32Array[]): Float32Array {
  return previewRead(positions, indices, normals, layers, weights).heights
}

/** How many of its mean edges a vertex is read blurred over. */
const BLUR_EDGES = 2

/** Each vertex's mean edge, mm. */
function meanEdges(positions: Float32Array, indices: Uint32Array): Float32Array {
  const n = positions.length / 3
  const sum = new Float64Array(n)
  const count = new Uint32Array(n)
  for (let t = 0; t < indices.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = indices[t + k]
      const b = indices[t + ((k + 1) % 3)]
      const d = Math.hypot(positions[a * 3] - positions[b * 3], positions[a * 3 + 1] - positions[b * 3 + 1], positions[a * 3 + 2] - positions[b * 3 + 2])
      // Each edge is met twice, once from each face: the mean is the same.
      sum[a] += d
      sum[b] += d
      count[a]++
      count[b]++
    }
  }
  const out = new Float32Array(n)
  for (let v = 0; v < n; v++) out[v] = count[v] > 0 ? sum[v] / count[v] : 0
  return out
}

/** A layer is too fine to show when the blur of reading it at the points'
 *  spacing leaves less than this share of the spread its heights have read
 *  unblurred. Measured, not foretold from the texture's narrowest feature:
 *  so it holds whatever the sampler's levels do. */
const SHOWS_ABOVE = 0.5

/** The range of the middle 80 % of `h` over the vertices `w` weighs
 *  in: the few denser vertices along a scan's edges, read sharper than the
 *  rest, fall outside it and do not hide a face that has blurred; and a
 *  knurl's narrow grooves, which a median deviation would miss beside its
 *  plateaus, fall inside it. */
function spread(h: Float32Array, w: Float32Array): number {
  const xs: number[] = []
  for (let v = 0; v < h.length; v++) if (w[v] > 0 && !Number.isNaN(h[v])) xs.push(h[v])
  if (xs.length < 2) return 0
  xs.sort((p, q) => p - q)
  return xs[Math.floor(0.9 * (xs.length - 1))] - xs[Math.floor(0.1 * (xs.length - 1))]
}

/** The preview's heights, how far apart the painted vertices lie (the
 *  median of their mean edges, mm), and the names of the layers too fine
 *  for that spacing: those blur to their average in the colours, since a
 *  vertex cannot show what lies between it and the next — the bake refines
 *  first and is not touched by it. */
export function previewRead(
  positions: Float32Array,
  indices: Uint32Array,
  normals: Float32Array,
  layers: Layer[],
  weights: Float32Array[],
): { heights: Float32Array; spacing: number; tooFine: string[] } {
  const n = positions.length / 3
  const out = new Float32Array(n).fill(NaN)
  const edges = meanEdges(positions, indices)
  const footprints = edges.map((e) => e * BLUR_EDGES)
  const tooFine: string[] = []
  const painted: number[] = []
  layers.forEach((layer, i) => {
    const w = weights[i]
    if (!layer.visible || !w) return
    for (let v = 0; v < n; v++) if (w[v] > 0) painted.push(edges[v])
    const field = prepareLayer(layer, positions)
    const h = layerHeights(field, positions, normals, footprints)
    const sharp = spread(layerHeights(field, positions, normals, 0), w)
    if (sharp > 0 && spread(h, w) < SHOWS_ABOVE * sharp) tooFine.push(layer.name)
    for (let v = 0; v < n; v++) {
      const k = w[v]
      if (!(k > 0)) continue
      const was = Number.isNaN(out[v]) ? 0 : out[v]
      out[v] = layer.blend === 'add' ? was + k * h[v] : was * (1 - k) + k * h[v]
    }
  })
  return { heights: out, spacing: painted.length > 0 ? median(painted) : 0, tooFine }
}

function median(xs: number[]): number {
  const s = xs.slice().sort((a, b) => a - b)
  return s[s.length >> 1]
}
