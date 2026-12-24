// SPDX-License-Identifier: AGPL-3.0-only
// The furthest a scan reaches along a direction: the top of a dome, the end
// of a casting. Both ends are read at once, so that turning the direction
// round asks nothing again. It is the one vertex that lies furthest: on a
// flat end the highest grain of the scan's noise, on a scan with a stray
// spike the spike — a surface marked by hand keeps the search to it.
import type { Vec3 } from '../types'

export interface Furthest {
  /** The point furthest the way the direction points. */
  front: Vec3
  /** The point furthest the other way. */
  back: Vec3
}

/** Over the vertices `of` numbers — a mesh's triangle corners, a marking's
 *  vertices — so that a vertex no triangle holds never counts. Null where
 *  there are none, or the direction has no length. */
export function furthestAlong(positions: Float32Array, of: Uint32Array, dir: Vec3): Furthest | null {
  if (of.length === 0 || !(Math.hypot(...dir) > 0)) return null
  let front = -1
  let back = -1
  let most = -Infinity
  let least = Infinity
  for (let i = 0; i < of.length; i++) {
    const p = of[i] * 3
    const d = positions[p] * dir[0] + positions[p + 1] * dir[1] + positions[p + 2] * dir[2]
    if (d > most) [most, front] = [d, p]
    if (d < least) [least, back] = [d, p]
  }
  if (front < 0 || back < 0) return null
  const at = (p: number): Vec3 => [positions[p], positions[p + 1], positions[p + 2]]
  return { front: at(front), back: at(back) }
}
