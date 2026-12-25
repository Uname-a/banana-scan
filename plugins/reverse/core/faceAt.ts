// SPDX-License-Identifier: AGPL-3.0-only
// The faces of a body a point lies on, read off the mesh it is drawn with —
// what a query's `through` asks of the page, which has no kernel at hand.

import { closestOnTriangle } from '../../../src/core/deviation/surface'
import type { Vec3 } from '../../../src/core/types'
import { type FaceInfo, meshDeflection, surfaceMeshDeflection } from './buildTypes'

/** Which faces, by index, lie within `within` mm of a point — of those a
 *  curved one is drawn a chord off, the nearest, and any as near as it. */
export function facesOnMesh(
  mesh: { positions: ArrayLike<number>; indices: ArrayLike<number>; faceHash: ArrayLike<number> },
  diagonal: number,
  faces: readonly FaceInfo[],
  at: Vec3,
  within: number,
): Set<number> {
  const { positions: p, indices } = mesh
  const off = new Map<number, number>()
  const out = new Float64Array(4)
  for (let t = 0; t < indices.length / 3; t++) {
    const [a, b, c] = [indices[t * 3] * 3, indices[t * 3 + 1] * 3, indices[t * 3 + 2] * 3]
    closestOnTriangle(at[0], at[1], at[2], p[a], p[a + 1], p[a + 2], p[b], p[b + 1], p[b + 2], p[c], p[c + 1], p[c + 2], out)
    const d = Math.hypot(out[0] - at[0], out[1] - at[1], out[2] - at[2])
    if (d < (off.get(mesh.faceHash[t]) ?? Infinity)) off.set(mesh.faceHash[t], d)
  }
  const chord = (kind: string) => (kind === 'plane' ? 0 : kind === 'other' ? surfaceMeshDeflection(diagonal) : meshDeflection(diagonal))
  const near = faces.flatMap((f, i) => {
    const d = off.get(f.hash) ?? Infinity
    return d <= within + chord(f.fingerprint.kind) ? [{ i, d }] : []
  })
  const least = Math.min(...near.map((x) => x.d))
  return new Set(near.filter((x) => x.d <= least + within).map((x) => x.i))
}
