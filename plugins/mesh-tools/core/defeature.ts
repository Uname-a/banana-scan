// SPDX-License-Identifier: AGPL-3.0-only
// Defeature: a boss, lettering, a marker dot's scar taken off the mesh and
// the surface round it carried across the place — a deletion and a tangent
// fill in one step.
//
// The region's triangles go, and with them what they shut in: a boss marked
// round its foot leaves its top standing alone. Each rim that leaves is
// closed by Fill holes' tangent patch (core/fillHoles), laid on the ball,
// bore, cone or plane the scan round it lies on. The mesh round the region
// does not move. Refused where the region reaches the mesh's own open rim,
// which has no surface on its far side to carry across, and where it cuts
// the part in two.
// i18n-ok-file: an agent's command reaches this — its refusals are English.

import type { Words } from '../../../src/i18n'
import { edgeKey } from '../../../src/core/geometry/openEdges'
import { buildAdjacency } from '../../../src/core/geometry/adjacency'
import { vertexComponents } from '../../../src/core/geometry/unionFind'
import { emptyHit, NominalSurface } from '../../../src/core/deviation/surface'
import { boundaryLoops } from './boundary'
import { composeVertexMaps, markedTriangles, namedTriangles, type EditedMesh } from './edit'
import { fillHoles } from './fillHoles'
import { withoutTriangles } from './pieces'

export interface DefeatureReport {
  /** Triangles taken off — `shutIn` of them not marked, but cut off by
   *  those that were — and the patches laid in their place. */
  removed: number
  shutIn: number
  patches: number
  triangles: number
  /** The furthest anything taken off stood from the surface laid there, mm:
   *  a boss's height, a scar's depth. */
  stood: number
}

export function defeatureMesh(
  positions: Float32Array,
  indices: Uint32Array,
  vertexCount: number,
  settings: { vertices: Uint32Array; triangles?: Uint32Array; margin?: number },
  progress?: (text: Words) => void,
): EditedMesh & { report: DefeatureReport; changed: Uint32Array } {
  const { mask } = settings.triangles && !settings.margin
    ? namedTriangles(indices, settings.triangles, vertexCount)
    : markedTriangles(indices, settings.margin ? grown(positions, indices, vertexCount, settings.vertices, settings.margin) : settings.vertices, vertexCount)
  let removed = mask.reduce((n, m) => n + m, 0)
  if (removed === 0) throw new Error('No triangle has all three corners in the region — take more of the surface round the feature.')
  if (removed === mask.length) throw new Error('The region is the whole mesh.')

  // ---- what the region shuts in goes with it ---------------------------------------
  const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
  const kept: number[] = []
  for (let t = 0; t < mask.length; t++) {
    for (let c = 0; c < 3; c++) {
      const v = indices[t * 3 + c]
      if (!mask[t]) kept.push(v)
      else for (let k = 0; k < 3; k++) {
        box[k] = Math.min(box[k], positions[v * 3 + k])
        box[k + 3] = Math.max(box[k + 3], positions[v * 3 + k])
      }
    }
  }
  const before = vertexComponents(indices, vertexCount)
  const after = vertexComponents(Uint32Array.from(kept), vertexCount)
  const pieces = new Map<number, { of: number; triangles: number; inside: boolean }>()
  for (let t = 0; t < mask.length; t++) {
    if (mask[t]) continue
    const root = after.find(indices[t * 3])
    let piece = pieces.get(root)
    if (!piece) pieces.set(root, (piece = { of: before.find(indices[t * 3]), triangles: 0, inside: true }))
    piece.triangles++
    for (let c = 0; c < 3 && piece.inside; c++) {
      const v = indices[t * 3 + c]
      for (let k = 0; k < 3; k++) if (positions[v * 3 + k] < box[k] || positions[v * 3 + k] > box[k + 3]) piece.inside = false
    }
  }
  const main = new Map<number, number>()
  for (const [root, p] of pieces) {
    const best = main.get(p.of)
    if (best === undefined || p.triangles > pieces.get(best)!.triangles) main.set(p.of, root)
  }
  let shutIn = 0
  for (const [root, p] of pieces) {
    if (main.get(p.of) === root) continue
    // Marked round its foot, a feature's own middle lies above the marking,
    // not in its box: it is told by its size, well under what stays.
    if (!p.inside && p.triangles > 0.25 * pieces.get(main.get(p.of)!)!.triangles) {
      throw new Error('The region goes right round the part and cuts it in two — mark the feature alone, or use mesh.cut or mesh.split.')
    }
    for (let t = 0; t < mask.length; t++) {
      if (mask[t] || after.find(indices[t * 3]) !== root) continue
      mask[t] = 1
      shutIn++
    }
  }
  removed += shutIn

  // ---- the rims it leaves, closed ---------------------------------------------------
  const rest = withoutTriangles(positions, indices, vertexCount, mask)
  const restCount = rest.positions.length / 3
  const key = edgeKey(restCount)
  const wasOpen = new Set<number>()
  for (const l of boundaryLoops(indices, vertexCount).loops) {
    l.vertices.forEach((v, i) => {
      const a = rest.vertexMap[v]
      const b = rest.vertexMap[l.vertices[(i + 1) % l.vertices.length]]
      if (a >= 0 && b >= 0) wasOpen.add(key(a, b))
    })
  }
  const rims: number[] = []
  boundaryLoops(rest.indices, restCount).loops.forEach((l, i) => {
    const old = l.vertices.reduce((n, v, k) => n + (wasOpen.has(key(v, l.vertices[(k + 1) % l.vertices.length])) ? 1 : 0), 0)
    if (old === l.vertices.length) return
    if (old > 0) throw new Error('The region reaches the open rim of the mesh, where there is no surface on the far side to carry across — keep it clear of the rim, or put the rim right with mesh.edit_rim.')
    rims.push(i + 1)
  })
  if (rims.length === 0) throw new Error('Taking the region off leaves no hole to close: it is a piece of its own — mesh.delete_marked takes it off.')
  const filled = fillHoles(rest.positions, rest.indices, restCount, 1, 'tangent', progress, undefined, rims)
  if (filled.report.failed > 0) throw new Error('A hole the region leaves could not be closed — mark a little more or a little less round the feature.')

  const from = rest.indices.length / 3
  const changed = Uint32Array.from({ length: filled.indices.length / 3 - from }, (_, i) => from + i)
  // How far what went stood off what is there now.
  const patch = new NominalSurface(filled.positions, filled.indices.slice(from * 3))
  const hit = emptyHit()
  let stood = 0
  const seen = new Uint8Array(vertexCount)
  for (let t = 0; t < mask.length; t++) {
    if (!mask[t]) continue
    for (let c = 0; c < 3; c++) {
      const v = indices[t * 3 + c]
      if (seen[v]) continue
      seen[v] = 1
      patch.closest(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2], hit)
      stood = Math.max(stood, hit.distance)
    }
  }
  return {
    positions: filled.positions,
    indices: filled.indices,
    vertexMap: composeVertexMaps(rest.vertexMap, filled.vertexMap),
    report: { removed, shutIn, patches: filled.report.filled, triangles: changed.length, stood },
    changed,
  }
}

/** The vertices within `margin` of the region, reached over the mesh, and
 *  the region itself. */
function grown(positions: Float32Array, indices: Uint32Array, vertexCount: number, vertices: Uint32Array, margin: number): Uint32Array {
  const { offsets, list } = buildAdjacency(indices, vertexCount)
  const way = new Float64Array(vertexCount).fill(Infinity)
  // The vertex of the region each was reached from.
  const from = new Int32Array(vertexCount)
  let front = [...vertices].filter((v) => v < vertexCount)
  for (const v of front) (way[v] = 0), (from[v] = v)
  while (front.length > 0) {
    const next: number[] = []
    for (const v of front) {
      for (let i = offsets[v]; i < offsets[v + 1]; i++) {
        const w = list[i]
        const s = from[v]
        const d = Math.hypot(positions[s * 3] - positions[w * 3], positions[s * 3 + 1] - positions[w * 3 + 1], positions[s * 3 + 2] - positions[w * 3 + 2])
        if (d > margin || d >= way[w]) continue
        way[w] = d
        from[w] = s
        next.push(w)
      }
    }
    front = next
  }
  const out: number[] = []
  for (let v = 0; v < vertexCount; v++) if (way[v] <= margin) out.push(v)
  return Uint32Array.from(out)
}
