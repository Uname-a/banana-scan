// SPDX-License-Identifier: AGPL-3.0-only
// The faces of a mesh kept beside it: whether faces found earlier — read out
// of a project, or before the mesh was put in place again — are this mesh's,
// and the faces moved with a mesh that an alignment moved.

import { rigidApply, rigidRotate, type Rigid } from '../../../src/core/deviation/rigid'
import type { Vec3 } from '../../../src/core/types'
import { surfaceDistance, type Surface } from './surfaces'

/** A face as it is kept: everything but the list of its triangles. */
export interface KeptFace {
  id: number
  surface: Surface
  triangles: number
  area: number
  error: number
}

export interface KeptFaces {
  /** Each triangle's face, −1 for none. */
  faceOf: Int32Array
  faces: KeptFace[]
  tolerance: number
}

/** A number the mesh's triangles give, whichever way it is turned: which
 *  vertices each has, in their order (FNV-1a over the indices). */
export function connectivity(indices: Uint32Array): number {
  let h = 0x811c9dc5
  for (let i = 0; i < indices.length; i++) h = Math.imul(h ^ indices[i], 0x01000193)
  return h >>> 0
}

/** The most a face's area may differ from what was kept, as a share. A mesh
 *  read again in its alignment has its vertices to a rounding; one a face of
 *  which was changed has not. */
const AREA_SHARE = 1e-3

/**
 * Whether the faces are this mesh's: as many triangles, every face as large
 * as it was, and every vertex as near its face's surface as it was then. No
 * part of the mesh can have moved, turned or grown without one of them
 * saying so but for a freeform face reshaped at the same area.
 */
export function facesFit(kept: KeptFaces, positions: Float32Array, indices: Uint32Array): boolean {
  const { faceOf, faces, tolerance } = kept
  if (faceOf.length !== Math.floor(indices.length / 3)) return false
  const area = new Float64Array(faces.length)
  const count = new Uint32Array(faces.length)
  const nVerts = positions.length / 3
  let largest = 0
  for (let i = 0; i < positions.length; i++) largest = Math.max(largest, Math.abs(positions[i]))
  // What a vertex loses to rounding on its way through an alignment.
  const slack = tolerance + 8 * largest * 2 ** -24
  for (let t = 0; t < faceOf.length; t++) {
    const f = faceOf[t]
    if (f < 0) continue
    if (f >= faces.length) return false
    const [a, b, c] = [3 * indices[3 * t], 3 * indices[3 * t + 1], 3 * indices[3 * t + 2]]
    if (a >= 3 * nVerts || b >= 3 * nVerts || c >= 3 * nVerts) return false
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2]
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2]
    area[f] += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2
    count[f]++
    const { surface, error } = faces[f]
    if (surface.kind === 'freeform') continue
    for (const v of [a, b, c]) if (!(surfaceDistance(surface, positions[v], positions[v + 1], positions[v + 2]) <= error + slack)) return false
  }
  const total = faces.reduce((n, f) => n + f.area, 0)
  return faces.every((f, i) => count[i] === f.triangles && Math.abs(area[i] - f.area) <= AREA_SHARE * f.area + 1e-6 * total)
}

/** A surface moved with the part it is on. */
export function movedSurface(s: Surface, by: Rigid): Surface {
  const out = new Float64Array(3)
  const point = (p: readonly number[]): Vec3 => {
    rigidApply(by, p[0], p[1], p[2], out)
    return [out[0], out[1], out[2]]
  }
  const way = (d: readonly number[]): Vec3 => {
    rigidRotate(by, d[0], d[1], d[2], out)
    return [out[0], out[1], out[2]]
  }
  switch (s.kind) {
    case 'plane': {
      const p = s.plane
      const n = way([p.nx, p.ny, p.nz])
      const on = point([p.nx * p.d, p.ny * p.d, p.nz * p.d])
      return { kind: 'plane', plane: { ...p, nx: n[0], ny: n[1], nz: n[2], d: n[0] * on[0] + n[1] * on[1] + n[2] * on[2] } }
    }
    case 'cylinder': {
      const c = s.cylinder
      const [p, a] = [point([c.px, c.py, c.pz]), way([c.ax, c.ay, c.az])]
      return { kind: 'cylinder', cylinder: { ...c, px: p[0], py: p[1], pz: p[2], ax: a[0], ay: a[1], az: a[2] } }
    }
    case 'cone':
      return { kind: 'cone', cone: { ...s.cone, apex: point(s.cone.apex), axis: way(s.cone.axis) } }
    case 'sphere': {
      const p = point([s.sphere.cx, s.sphere.cy, s.sphere.cz])
      return { kind: 'sphere', sphere: { ...s.sphere, cx: p[0], cy: p[1], cz: p[2] } }
    }
    case 'torus': {
      const c = s.torus
      const [p, a] = [point([c.cx, c.cy, c.cz]), way([c.ax, c.ay, c.az])]
      return { kind: 'torus', torus: { ...c, cx: p[0], cy: p[1], cz: p[2], ax: a[0], ay: a[1], az: a[2] } }
    }
    case 'helix':
      return { kind: 'helix', helix: { ...s.helix, origin: point(s.helix.origin), axis: way(s.helix.axis), start: way(s.helix.start) } }
    case 'freeform':
      return s
  }
}
