// SPDX-License-Identifier: AGPL-3.0-only
// The scan as the virtual caliper asks for it (core/caliper): what lies under
// a jaw and the far side of a wall, off a bounds tree over the mesh — the
// viewport's own, so nothing is built for a reading.

import * as THREE from 'three'
import type { MeshBVH } from 'three-mesh-bvh'
import { JAW_FACING, type CaliperSurface } from '../caliper'
import type { Vec3 } from '../types'
import { facingHit } from './facingHit'

/** `positions` and `normals` per vertex and `index` three to a triangle, as
 *  the tree was built over them. */
export function caliperSurface(
  bvh: MeshBVH,
  positions: ArrayLike<number>,
  normals: ArrayLike<number>,
  index: ArrayLike<number>,
): CaliperSurface {
  const box = bvh.getBoundingBox(new THREE.Box3())
  const reach = box.min.distanceTo(box.max)
  const ray = new THREE.Ray()
  const line = new THREE.Line3()
  const c = new THREE.Vector3()
  const foot = new THREE.Vector3()
  return {
    reach,
    trianglesNear(from, to, radius) {
      line.start.set(...from)
      line.end.set(...to)
      const found: number[] = []
      bvh.shapecast({
        // A ball round the box against a ball swept along the segment: takes
        // in a little too much, and never leaves a triangle out.
        intersectsBounds: (b: THREE.Box3) => {
          b.getCenter(c)
          line.closestPointToPoint(c, true, foot)
          return foot.distanceTo(c) <= radius + b.min.distanceTo(b.max) / 2
        },
        intersectsTriangle: (_: unknown, t: number) => {
          found.push(t)
          return false
        },
      })
      const p = new Float64Array(found.length * 9)
      const n = new Float64Array(found.length * 9)
      const vertices = new Uint32Array(found.length * 3)
      found.forEach((t, i) => {
        for (let k = 0; k < 3; k++) {
          const v = index[t * 3 + k]
          vertices[i * 3 + k] = v
          for (let q = 0; q < 3; q++) {
            p[i * 9 + k * 3 + q] = positions[v * 3 + q]
            n[i * 9 + k * 3 + q] = normals[v * 3 + q]
          }
        }
      })
      return { positions: p, normals: n, vertices }
    },
    farSide(origin, dir, facing, maxDistance) {
      ray.origin.set(...origin)
      ray.direction.set(...dir)
      // Clear of the triangle the ray starts on, at the scale of the part.
      const hit = facingHit(bvh, ray, reach * 1e-5, maxDistance, JAW_FACING, facing)
      if (!hit) return null
      const n = hit.face!.normal
      return { point: hit.point.toArray() as Vec3, normal: [n.x, n.y, n.z] }
    },
  }
}
