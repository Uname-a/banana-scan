// SPDX-License-Identifier: AGPL-3.0-only
// The way the faces beside a loft's end section run on past it: at a point
// of its outline the faces of the bodies that end there, but the flat one
// the section is drawn on, and the way out of the section along them — along
// the edge two of them share, at a corner — for the skin to leave the same
// way.

import type { Vec3 } from '../../../src/core/types'
import { addScaled, cross, dot, normalize, scale } from '../../../src/core/vec'
import type { ReKernel } from './kernel'
import { mmWords } from './kernelSew'
import type { Shape } from './kernelTypes'

/** The outline lies on the faces beside it within this, mm. */
const ON_MM = 0.02
/** Two faces are one there when their normals agree within this. */
const SAME_COS = Math.cos((0.5 * Math.PI) / 180)
/** A face that rises less than this from the section's plane does not leave
 *  it. */
const RISE_LEAST = 0.05

const r3 = (x: number) => Math.round(x * 1000) / 1000 || 0

/** The faces' way at points of the outline of `name`, a section facing
 *  `normal`: as far along `normal` as 1, or a sentence. */
export function facesBeside(k: ReKernel, bodies: readonly { shape: Shape }[], normal: Vec3, name: string): (p: Vec3) => Vec3 | string {
  return (p) => {
    const at = `(${p.map(r3).join(', ')})`
    const normals: Vec3[] = []
    let flat = false
    for (const b of bodies)
      for (const f of k.normalsAt(b.shape, p, ON_MM)) {
        if (Math.abs(dot(f.normal, normal)) > SAME_COS) flat = true
        else if (!normals.some((n) => Math.abs(dot(n, f.normal)) > SAME_COS)) normals.push(f.normal)
      }
    if (normals.length === 0 && flat) return `At ${at} only the face ${name} is drawn on lies beside it: its outline runs inside that face. A loft goes on from the faces round it where the outline is the face’s own edge — or square to it (way: "square").`
    // units-ok: build message, also the agent's answer
    if (normals.length === 0) return `No face of a body lies at ${name}’s outline at ${at}, within ${mmWords(ON_MM)} mm: there is nothing there for the loft to go on from.`
    const way = normals.length === 1 ? normalize(addScaled(normal, normals[0], -dot(normal, normals[0]))) : normalize(cross(normals[0], normals[1]))
    const rise = way ? dot(way, normal) : 0
    if (!way || Math.abs(rise) < RISE_LEAST) return `The faces beside ${name} at ${at} lie along its plane: a loft cannot go on from them.`
    return scale(way, 1 / rise)
  }
}
