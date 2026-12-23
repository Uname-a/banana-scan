// SPDX-License-Identifier: AGPL-3.0-only
// The mapping a layer's painted area asks for: a plane or a cylinder fitted
// to exactly the vertices it covers, as the 3D Measure workspace fits a
// marked selection, turned into a planar mapping square onto the plane (u
// along its longer side) or a cylindrical one round the axis.

import { fitCylinderOnSelection } from '../../../src/core/fit/fitCylinderFromSeed'
import { fitPlaneOnSelection } from '../../../src/core/fit/fitPlaneFromSeed'
import type { FitSettings, MeshGraph } from '../../../src/core/types'
import type { Mapping } from './types'

const SETTINGS: FitSettings = { method: 'gaussian', sigma: 2 }

export type FittedKind = 'planar' | 'cylindrical'

/** The mapping fitted to `vertices`, with a cylinder's radius, mm. Throws
 *  the fit's own words when the area is not that shape. */
export function mappingForRegion(g: MeshGraph, vertices: Uint32Array, kind: FittedKind): { mapping: Mapping; radius?: number } {
  if (kind === 'planar') {
    const f = fitPlaneOnSelection(g, vertices, SETTINGS)
    const u = f.extentU >= f.extentV ? f.basisU : f.basisV
    return { mapping: { kind: 'planar', origin: f.center, normal: f.normal, u } }
  }
  const f = fitCylinderOnSelection(g, vertices, SETTINGS)
  return { mapping: { kind: 'cylindrical', origin: f.center, axis: f.axis }, radius: f.radius }
}
