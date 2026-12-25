// SPDX-License-Identifier: AGPL-3.0-only
// How far the mesh and the solid built from it lie apart, both ways round:
// at every vertex of the mesh the distance to the solid, and at points spread
// over the solid the distance to the mesh. The first says whether each point
// the file gives is on the solid; the second is the one that sees what lies
// between them — a round the export cut into a few flats
// stands off its chords, and a face put on the wrong surface bulges where
// the mesh has no vertex. Positive is always the mesh outside the solid, so
// the two maps are read alike.
//
// The distances, their figures, the points spread over the solid and the
// patches past the tolerance are the Deviation workspace's
// (src/core/deviation); what is here is the solid as triangles fine enough to
// be measured against, and which way round is asked.

import { MAX_AUTO_RANGE, computeDeviation, deviationStats, type DeviationStats } from '../../../src/core/deviation/deviation'
import { hotspots } from '../../../src/core/deviation/hotspots'
import { meshArea, meshLongEdges, sampleSpacing, subdivideForMap } from '../../../src/core/deviation/onReference'
import { identityRigid } from '../../../src/core/deviation/rigid'
import { NominalSurface } from '../../../src/core/deviation/surface'
import { fieldPercentiles, niceCeil } from '../../../src/core/field/stats'
import { weldTriangleSoup } from '../../../src/core/geometry/weld'
import type { Vec3 } from '../../../src/core/types'
import type { SolidKernel } from './solid'

/** Whose surface a map is painted on. */
export type MapSide = 'mesh' | 'solid'

/** The solid as triangles to measure against. */
export interface SolidFacets extends Triangles {
  /** The most the triangles may stand off the solid's surfaces, mm. */
  within: number
  /** The same as the kernel gives them, each face's by its own vertices with
   *  their normals: what the points spread over the solid are cut from. */
  faces: Triangles & { normals: Float32Array }
}

interface Triangles {
  positions: Float32Array
  indices: Uint32Array
}

/** The most a map's triangles may stand off the solid, as a share of the
 *  part's size: a tenth of what its picture on screen may, 0.002 mm on a
 *  part a hand's width across — well under what a print or a mill holds. */
const FACETS_WITHIN = 2e-5
/** A solid whose picture has more triangles than this is read more coarsely:
 *  a round's triangles grow tenfold with a tenth of the deflection. */
const MANY = 250_000

/** The solid's triangles for the maps. `drawn`: how many its picture has. */
export function solidFacets(k: SolidKernel, shape: number, size: number, drawn: number): SolidFacets {
  const within = Math.max(size * FACETS_WITHIN * Math.max(1, drawn / MANY), 1e-5)
  const m = k.meshShape(shape, { linearDeflection: within, angularDeflection: 0.1 })
  const soup = new Float32Array(m.indices.length * 3)
  for (let i = 0; i < m.indices.length; i++) soup.set(m.positions.subarray(3 * m.indices[i], 3 * m.indices[i] + 3), 3 * i)
  // The kernel's arrays are its own memory, and go with its next call.
  return { ...weldTriangleSoup(soup), within, faces: { positions: m.positions.slice(), indices: Uint32Array.from(m.indices), normals: m.normals.slice() } }
}

/** How far apart the points on the solid lie, as a share of its size: about
 *  the width of a line on screen, twice over. */
const APART = 1 / 150

/** Points spread over the solid, one a vertex of its triangles cut finer. A
 *  flat face has vertices only at its rim, and one that stands off the mesh
 *  there alone would be painted so all the way across. */
export function solidPoints(facets: SolidFacets, size: number): Triangles & { normals: Float32Array } {
  const { positions, indices, normals } = facets.faces
  const spacing = sampleSpacing(meshArea(positions, indices), size * APART, meshLongEdges(positions, indices))
  return subdivideForMap(positions, indices, normals, spacing)
}

/** The map on one side: a value for each point `on` it, by the surface of the
 *  other; positive where the mesh lies outside the solid. */
export function deviationOn(side: MapSide, on: Pick<Triangles, 'positions'>, against: Triangles): Float32Array {
  const values = computeDeviation(new NominalSurface(against.positions, against.indices), on.positions, identityRigid())
  // The solid outside the mesh is the mesh inside the solid. (+0: no −0 to
  // be written as one.)
  if (side === 'solid') for (let i = 0; i < values.length; i++) values[i] = 0 - values[i]
  return values
}

/** The tolerance a map opens with: a ten-thousandth of the part's size, or
 *  what the solid's triangles hold where that is more. */
export const defaultMapTolerance = (size: number, within: number): number => niceCeil(Math.max(size * 1e-4, 2 * within))

export function mapFigures(values: Float32Array, tolerance: number): DeviationStats {
  return deviationStats(values, Infinity, tolerance)
}

/** Half the colour scale's width when nobody has set it: what all but a
 *  twentieth of the points lie within, but never less than the tolerance, so
 *  that a solid on its mesh is one colour and not its last digits' noise. */
export function mapRange(values: Float32Array, tolerance: number): number {
  const [most] = fieldPercentiles(values, -Infinity, Infinity, [0.95], true)
  return Math.max(tolerance, most > 0 ? Math.min(MAX_AUTO_RANGE, niceCeil(most)) : 0)
}

/** A place on the map to look at. */
export interface MapPlace {
  at: Vec3
  value: number
  /** The way the surface faces there. */
  normal: Vec3
  /** The points of the patch past the tolerance it is the farthest of; 0
   *  for the farthest point of a map all within it. */
  count: number
  min: Vec3
  max: Vec3
}

/** The worst places: the patches past the tolerance, the largest and
 *  farthest first, each at its farthest point — or, with none, the farthest
 *  point there is. */
export function mapPlaces(on: Triangles, values: Float32Array, tolerance: number, limit = 8): { places: MapPlace[]; found: number } {
  const point = (v: number): Vec3 => [on.positions[3 * v], on.positions[3 * v + 1], on.positions[3 * v + 2]]
  // A CAD mesh has vertices only where it bends: one alone can be a face.
  const report = hotspots(on.positions, values, tolerance, { limit, minCount: 1 })
  const at = report.patches.map((p) => ({ index: p.index, value: p.extreme, count: p.count, min: p.min, max: p.max }))
  if (at.length === 0) {
    let index = -1
    for (let i = 0; i < values.length; i++) if (index < 0 || Math.abs(values[i]) > Math.abs(values[index])) index = i
    if (index < 0) return { places: [], found: 0 }
    at.push({ index, value: values[index], count: 0, min: point(index), max: point(index) })
  }
  const normals = new Map(at.map((p) => [p.index, [0, 0, 0] as Vec3]))
  const { indices } = on
  for (let t = 0; t + 2 < indices.length; t += 3) {
    for (let c = 0; c < 3; c++) {
      const n = normals.get(indices[t + c])
      if (!n) continue
      const [p, q, r] = [point(indices[t]), point(indices[t + 1]), point(indices[t + 2])]
      const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], w = [r[0] - p[0], r[1] - p[1], r[2] - p[2]]
      n[0] += u[1] * w[2] - u[2] * w[1]
      n[1] += u[2] * w[0] - u[0] * w[2]
      n[2] += u[0] * w[1] - u[1] * w[0]
    }
  }
  return {
    found: report.found,
    places: at.map(({ index, ...p }) => {
      const n = normals.get(index)!
      const l = Math.hypot(n[0], n[1], n[2]) || 1
      return { at: point(index), ...p, normal: [n[0] / l, n[1] / l, n[2] / l] }
    }),
  }
}
