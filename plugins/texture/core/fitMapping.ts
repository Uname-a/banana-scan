// SPDX-License-Identifier: AGPL-3.0-only
// The mapping a layer's painted area asks for: a plane, a cylinder or a cone
// fitted to exactly the vertices it covers, as the 3D Measure workspace fits
// a marked selection, turned into a planar mapping square onto the plane (u
// along its longer side), a cylindrical one round the axis, or the surface
// unrolled true to size; or, on any shape, where a flattened layout of the
// area is held.

import { fitConeOnSelection } from '../../../src/core/fit/fitConeFromSeed'
import { fitCylinderOnSelection } from '../../../src/core/fit/fitCylinderFromSeed'
import { fitPlaneOnSelection } from '../../../src/core/fit/fitPlaneFromSeed'
import type { FitSettings, MeshGraph, Vec3 } from '../../../src/core/types'
import { holdOf } from './follow'
import { squareTo } from './mapping'
import type { Mapping } from './types'

const SETTINGS: FitSettings = { method: 'gaussian', sigma: 2 }

export type FittedKind = 'planar' | 'cylindrical' | 'unrolled' | 'flattened'

/** Under this half-angle a cone is laid out as the cylinder it all but is. */
const CONE_LEAST_DEG = 0.25

/** The middle of the way round an axis that vertices take up: opposite the
 *  widest gap between them, where the seam is best put. */
function frontOf(g: MeshGraph, vertices: Uint32Array, origin: Vec3, axis: Vec3): Vec3 {
  const e1 = squareTo(axis)
  const e2: Vec3 = [axis[1] * e1[2] - axis[2] * e1[1], axis[2] * e1[0] - axis[0] * e1[2], axis[0] * e1[1] - axis[1] * e1[0]]
  const angles = Float64Array.from(vertices, (v) => {
    const d = [0, 1, 2].map((k) => g.positions[v * 3 + k] - origin[k])
    return Math.atan2(d[0] * e2[0] + d[1] * e2[1] + d[2] * e2[2], d[0] * e1[0] + d[1] * e1[1] + d[2] * e1[2])
  }).sort()
  let gap = angles[0] + 2 * Math.PI - angles[angles.length - 1]
  let seam = angles[angles.length - 1] + gap / 2
  for (let i = 1; i < angles.length; i++) {
    if (angles[i] - angles[i - 1] <= gap) continue
    gap = angles[i] - angles[i - 1]
    seam = angles[i - 1] + gap / 2
  }
  return [0, 1, 2].map((k) => -Math.cos(seam) * e1[k] - Math.sin(seam) * e2[k]) as Vec3
}

/** The mapping fitted to `vertices`, with a cylinder's or cone's radius and
 *  how far the area lies off it, mm. Throws the fit's own words when the
 *  area is not that shape. */
export function mappingForRegion(g: MeshGraph, vertices: Uint32Array, kind: FittedKind): { mapping: Mapping; radius?: number; sigma?: number } {
  if (kind === 'flattened') return { mapping: { kind: 'flattened', ...holdOf(g, vertices) } }
  if (kind === 'planar') {
    const f = fitPlaneOnSelection(g, vertices, SETTINGS)
    const u = f.extentU >= f.extentV ? f.basisU : f.basisV
    return { mapping: { kind: 'planar', origin: f.center, normal: f.normal, u } }
  }
  if (kind === 'cylindrical') {
    const f = fitCylinderOnSelection(g, vertices, SETTINGS)
    return { mapping: { kind: 'cylindrical', origin: f.center, axis: f.axis }, radius: f.radius }
  }
  // Whichever of the two the area lies closer to, the cylinder where the
  // cone it makes is none.
  let first: unknown
  const attempt = <T>(fit: () => T): T | null => {
    try {
      return fit()
    } catch (e) {
      first ??= e
      return null
    }
  }
  const round = attempt(() => fitCylinderOnSelection(g, vertices, SETTINGS))
  const cone = attempt(() => fitConeOnSelection(g, vertices, SETTINGS))
  if (!round && !cone) throw first
  const taper = cone && Math.abs(cone.halfAngle) >= CONE_LEAST_DEG && (!round || cone.sigma < 0.8 * round.sigma) ? cone : null
  if (taper) {
    return {
      mapping: { kind: 'unrolled', origin: taper.center, axis: taper.axis, radius: taper.radius, halfAngle: taper.halfAngle, front: frontOf(g, vertices, taper.center, taper.axis) },
      radius: taper.radius,
      sigma: taper.sigma,
    }
  }
  if (!round) throw first ?? new Error('No cylinder or cone fits there.')
  return {
    mapping: { kind: 'unrolled', origin: round.center, axis: round.axis, radius: round.radius, halfAngle: 0, front: frontOf(g, vertices, round.center, round.axis) },
    radius: round.radius,
    sigma: round.sigma,
  }
}
