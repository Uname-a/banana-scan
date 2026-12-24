// SPDX-License-Identifier: AGPL-3.0-only
// The far side of a wall, or of a gap: the first surface along a ray that
// faces it squarely enough to be one. The wall thickness asks it at every
// vertex (core/thickness) and the virtual caliper at one spot (core/caliper),
// so both take the same surface for the far side.

import * as THREE from 'three'
import type { MeshBVH } from 'three-mesh-bvh'

/** How many surfaces a ray may pass through before giving up on finding one
 *  that faces it. A couple is plenty: past that the ray is travelling through
 *  the part rather than across a wall. */
const FACING_ATTEMPTS = 4

/** Which way round the surface has to be: `away` is met from behind — the ray
 *  leaves the material there — and `back` from in front. */
export type FacingSense = 'away' | 'back'

/** What a ray met. */
export interface FacingHit {
  distance: number
  point: THREE.Vector3
  face?: { normal: THREE.Vector3 } | null
}

/**
 * The first surface ahead that faces the ray, between `near` and `far`.
 *
 * A surface nearly edge-on to the ray is not the other side of a wall — it is
 * a rib the ray is running alongside, or the rim of an open scan — so it is
 * stepped over and the search goes on behind it. `facing` is the least |cos|
 * between the ray and the surface's normal; below 0 whatever is met first is
 * taken. With `sense`, a surface the wrong way round is stepped over as well.
 */
export function facingHit(
  bvh: MeshBVH,
  ray: THREE.Ray,
  near: number,
  far: number,
  facing: number,
  sense?: FacingSense,
): FacingHit | null {
  let start = near
  for (let attempt = 0; attempt < FACING_ATTEMPTS; attempt++) {
    const hit = bvh.raycastFirst(ray, THREE.DoubleSide, start, far) as FacingHit | null
    if (!hit) return null
    if (facing < 0 && !sense) return hit
    const n = hit.face!.normal
    const along = n.x * ray.direction.x + n.y * ray.direction.y + n.z * ray.direction.z
    if (Math.abs(along) >= facing && (!sense || (sense === 'away' ? along > 0 : along < 0))) return hit
    start = hit.distance + near
  }
  return null
}
