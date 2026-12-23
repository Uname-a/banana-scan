// SPDX-License-Identifier: AGPL-3.0-only
// The bucket's second way of filling: the whole surface under the click, as
// the 3D Measure workspace fits it — a plane, a cylinder, a cone or a sphere
// grown from the seed within the scan's noise — so a round grip fills in one
// click however coarsely it is faceted, where a fill by angle stops at the
// first facet edge steeper than its limit.

import { floodByNormal } from '../../../src/core/fit/regionGrow'
import { fitConeFromSeed } from '../../../src/core/fit/fitConeFromSeed'
import { fitCylinderFromSeed } from '../../../src/core/fit/fitCylinderFromSeed'
import { fitPlaneFromSeed } from '../../../src/core/fit/fitPlaneFromSeed'
import { fitSphereFromSeed } from '../../../src/core/fit/fitSphereFromSeed'
import type { FitSettings, MeshGraph, Vec3 } from '../../../src/core/types'
import type { Mapping } from './types'

export type BucketKind = 'plane' | 'cylinder' | 'cone' | 'sphere' | 'face'

const SETTINGS: FitSettings = { method: 'gaussian', sigma: 2 }

/** Of fits whose regions are about the same size, the simpler shape wins:
 *  a plane is a cylinder of no curvature and would otherwise lose to one
 *  fitted to the same face with a vast radius. */
const SAME_SIZE = 0.9
const ORDER: readonly BucketKind[] = ['plane', 'cylinder', 'cone', 'sphere']

/** A face of a CAD part cut as a fan — a cap round one middle point — is
 *  too few points for a fit to take hold of, but it is flat to the last
 *  digit: a flood that lets the normal turn no more than this finds it. */
const FLAT_DEG = 1

/** How many rows of the rim the region is grown back over at most. */
const RIM_ROWS = 3

type Fit =
  | { kind: 'plane'; center: Vec3; normal: Vec3; basisU?: Vec3 }
  | { kind: 'cylinder'; center: Vec3; axis: Vec3; radius: number }
  | { kind: 'cone'; center: Vec3; axis: Vec3; radius: number; halfAngle: number }
  | { kind: 'sphere'; center: Vec3; radius: number }

/** How far a point lies off the fitted surface, mm. */
function offSurface(f: Fit, x: number, y: number, z: number): number {
  const dx = x - f.center[0]
  const dy = y - f.center[1]
  const dz = z - f.center[2]
  if (f.kind === 'plane') return Math.abs(dx * f.normal[0] + dy * f.normal[1] + dz * f.normal[2])
  if (f.kind === 'sphere') return Math.abs(Math.hypot(dx, dy, dz) - f.radius)
  const t = dx * f.axis[0] + dy * f.axis[1] + dz * f.axis[2]
  const across = Math.hypot(dx - t * f.axis[0], dy - t * f.axis[1], dz - t * f.axis[2])
  if (f.kind === 'cylinder') return Math.abs(across - f.radius)
  const a = (f.halfAngle * Math.PI) / 180
  return Math.abs((across - (f.radius + t * Math.tan(a))) * Math.cos(a))
}

/**
 * The fit's region grown back over the rim it left. A fit peels off the
 * rows where the surface turns into the next one, since a scan's rounded
 * edge belongs to neither; but on a part's sharp edge the last row lies on
 * the surface exactly, and the marking — which shows a triangle only when
 * its three corners are marked — would leave a bare band along the edge.
 * So a neighbour joins while it lies on the fitted surface within the band.
 */
function growOnSurface(g: MeshGraph, region: Uint32Array, fit: Fit, band: number): Uint32Array {
  const inside = new Uint8Array(g.vertexCount)
  for (const v of region) inside[v] = 1
  let front = Array.from(region)
  const out = Array.from(region)
  const p = g.positions
  for (let row = 0; row < RIM_ROWS && front.length > 0; row++) {
    const next: number[] = []
    for (const v of front) {
      for (let k = g.adjOffsets[v]; k < g.adjOffsets[v + 1]; k++) {
        const w = g.adjList[k]
        if (inside[w]) continue
        if (offSurface(fit, p[w * 3], p[w * 3 + 1], p[w * 3 + 2]) > band) continue
        inside[w] = 1
        next.push(w)
        out.push(w)
      }
    }
    front = next
  }
  return Uint32Array.from(out)
}

/** What the bucket found: the vertices, the kind of surface, the fit's
 *  roughness, and the mapping that lays a texture square onto it — flat onto
 *  a plane, round a cylinder's axis with its radius, for the app to fit a
 *  whole number of repeats round — or none for a cone or a sphere, whose
 *  unrolling stretches (triplanar suits them). */
export interface BucketFound {
  vertices: Uint32Array
  kind: BucketKind
  sigma: number
  mapping?: Mapping
  radius?: number
}

function mappingOf(f: Fit): { mapping?: Mapping; radius?: number } {
  if (f.kind === 'plane') return { mapping: { kind: 'planar', origin: f.center, normal: f.normal, ...(f.basisU ? { u: f.basisU } : {}) } }
  if (f.kind === 'cylinder') return { mapping: { kind: 'cylindrical', origin: f.center, axis: f.axis }, radius: f.radius }
  return {}
}

/** The largest well-fitting surface grown from `seed`; a flat face of a
 *  CAD part too coarse to fit, as a face; or null when nothing fits round
 *  it (a freeform patch: the bucket by angle is the tool there). */
export function bucketSurface(g: MeshGraph, seed: number): BucketFound | null {
  if (seed < 0 || seed >= g.vertexCount) return null
  const tries: { fit: Fit; region: Uint32Array; sigma: number }[] = []
  const attempt = (fit: () => Fit & { region: Uint32Array; sigma: number }) => {
    try {
      const r = fit()
      if (r.region.length > 0 && Number.isFinite(r.sigma)) tries.push({ fit: r, region: r.region, sigma: r.sigma })
    } catch {
      // A shape that does not fit here throws: it is simply not on offer.
    }
  }
  attempt(() => fitPlaneFromSeed(g, [seed], SETTINGS))
  attempt(() => fitCylinderFromSeed(g, [seed], SETTINGS))
  attempt(() => fitConeFromSeed(g, [seed], SETTINGS))
  attempt(() => fitSphereFromSeed(g, [seed], SETTINGS))
  const floor = 1e-5 * g.bboxDiag
  if (tries.length > 0) {
    // A fit far rougher than the best is a shape that does not belong here,
    // however much surface it swallowed.
    const best = Math.min(...tries.map((t) => t.sigma))
    const fair = tries.filter((t) => t.sigma <= Math.max(3 * best, 10 * floor))
    const largest = Math.max(...fair.map((t) => t.region.length))
    const pick = ORDER.map((k) => fair.find((t) => t.fit.kind === k)).find((t) => t !== undefined && t.region.length >= SAME_SIZE * largest)!
    const band = Math.max(4 * pick.sigma, floor)
    return { vertices: growOnSurface(g, pick.region, pick.fit, band), kind: pick.fit.kind, sigma: pick.sigma, ...mappingOf(pick.fit) }
  }
  // The face's own normal is the seed's: inside a flat face every normal
  // is the face's, and its rim — whose normals lean towards the next face —
  // is grown back over by position, as a fit's is.
  const flat = floodByNormal(g, seed, FLAT_DEG)
  const n = g.normals
  const plane: Fit = { kind: 'plane', center: [g.positions[seed * 3], g.positions[seed * 3 + 1], g.positions[seed * 3 + 2]], normal: [n[seed * 3], n[seed * 3 + 1], n[seed * 3 + 2]] }
  const face = growOnSurface(g, flat, plane, floor)
  return face.length >= 3 ? { vertices: face, kind: 'face', sigma: 0, ...mappingOf(plane) } : null
}
