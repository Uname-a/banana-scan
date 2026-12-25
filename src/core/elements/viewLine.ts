// SPDX-License-Identifier: AGPL-3.0-only
// A line drawn across the view, as the plane seen edge on through it is made
// from: its two ends and the way looked, in the part's own frame. Drawn by
// hand it is seldom quite level, so one nearly along a coordinate axis as
// that is seen is laid along it — and says by how much it was turned.

import { acuteAngle, add, dot, len, normalize, scale, sub } from '../vec'
import type { Vec3 } from '../types'

/** How far off an axis a drawn line may run and still be meant along it. */
export const SNAP_DEG = 1.5
/** An axis seen shorter than this share of its length points at the viewer:
 *  which way it runs on the screen says nothing. */
const SEEN = 0.2

export interface ViewLine {
  params: number[]
  /** The axis it was laid along and how far off it was drawn, or null. */
  snapped: { axis: 'X' | 'Y' | 'Z'; deg: number } | null
}

/** Null where the two ends are one place, or stand behind each other. */
export function viewLine(a: Vec3, b: Vec3, view: Vec3): ViewLine | null {
  const way = normalize(view)
  const across = way && sub(sub(b, a), scale(way, dot(sub(b, a), way)))
  const run = across && normalize(across)
  if (!way || !run) return null
  const middle = scale(add(a, b), 0.5)
  const half = len(sub(b, a)) / 2
  let best: { axis: 'X' | 'Y' | 'Z'; deg: number; along: Vec3 } | null = null
  for (const [k, axis] of (['X', 'Y', 'Z'] as const).entries()) {
    const e: Vec3 = [k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0]
    const seen = sub(e, scale(way, way[k]))
    if (len(seen) < SEEN) continue
    const along = normalize(seen)!
    const deg = acuteAngle(along, run)
    if (deg <= SNAP_DEG && (!best || deg < best.deg)) best = { axis, deg, along: dot(along, run) < 0 ? scale(along, -1) : along }
  }
  if (!best) return { params: [...a, ...b, ...way], snapped: null }
  const reach = scale(best.along, half)
  return { params: [...sub(middle, reach), ...add(middle, reach), ...way], snapped: { axis: best.axis, deg: best.deg } }
}
