// SPDX-License-Identifier: AGPL-3.0-only
// Baking textures into a part, in one call: the masks made final, the
// textured surface refined, the checks before, the heights put in, the
// checks after, and a reduction if asked for. Each step is its own module;
// this only runs them in order and gathers what they report.
//
// The masks are finished on the refined mesh, not the one painted: the off
// limits and the bed come off the weights before refining (they say where
// not to cut), but the edge guard and each layer's falloff are distances
// over the surface, and a coarse CAD face a few triangles across has no
// vertices at the distances they fade over until it is cut.

import type { Vec3 } from '../../../src/core/types'
import { computeVertexNormals } from '../../../src/core/geometry/normals'
import type { Layer, PlainMesh } from './types'
import { prepareLayer, type LayerField } from './mapping'
import { tileSampler } from './sample'
import { bedMask, edgeDistance, edgeGuardWeights, falloffWeights, surfaceGraph } from './masks'
import { refineWhere, suggestEdge, textured, type RefineReport, type RefineStopped, type VertexAttribute } from './refine'
import { composeHeights, displaceMesh, vertexSpacing, type DisplaceReport } from './displace'
import { closedFinding, flipFinding, roundFinding, wallFinding, type Finding } from './guards'
import { DEFAULT_TOLERANCE_SHARE, reduceBaked, type ReduceReport } from './reduce'

/** The most triangles a bake makes unless told otherwise. */
export const BAKE_BUDGET = 5_000_000

export type BakeStage = 'prepare' | 'refine' | 'masks' | 'check' | 'displace' | 'verify' | 'reduce'

export interface BakeOptions {
  /** The longest edge left on a textured triangle, mm; suggested from the
   *  layers when not given (refine's suggestEdge). */
  targetEdge?: number
  /** The most triangles the refinement may make. */
  budget?: number
  /** Rings of triangles refined round the textured ones. */
  ring?: number
  /** A weight per vertex no layer may enter (1 keeps every layer out). */
  offLimits?: Float32Array
  /** Keep every layer `distance` mm off sharp edges and (unless `rims` is
   *  false) open rims, rising to full over `ramp` mm. */
  edgeGuard?: { distance: number; ramp?: number; creaseAngleDeg?: number; rims?: boolean }
  /** Keep the bed flat: the lowest flat face facing `down` is kept out of
   *  every layer and nothing is moved past its plane. */
  bed?: { down?: Vec3; tolerance?: number }
  /** Whether each layer's own falloff is applied (yes by default). */
  falloff?: boolean
  /** The checks: `false` skips those before baking; shares as the guards
   *  take them. */
  checks?: false | { wallShare?: number; roundShare?: number; samples?: number; roundRadius?: number }
  /** Reduce after: within `tolerance` mm, or `toleranceShare` of the
   *  deepest layer, to no fewer than `targetTriangles`. */
  reduce?: { tolerance?: number; toleranceShare?: number; targetTriangles?: number }
  onProgress?: (stage: BakeStage, fraction: number) => void
}

export interface BakeReport {
  targetEdge: number
  /** Set when the refinement would pass the budget: nothing was baked. */
  stopped?: RefineStopped
  refine?: RefineReport
  displace?: DisplaceReport
  reduce?: ReduceReport
  findings: Finding[]
}

export interface BakeResult {
  /** The baked part; null when the run was stopped. */
  mesh: PlainMesh | null
  report: BakeReport
  /** Before a reduction: each vertex's number in the part given (−1 for an
   *  added one) and each triangle's. Null after one. */
  vertexMap: Int32Array | null
  triangleMap: Uint32Array | null
}

const clip01 = (w: Float32Array): Float32Array => {
  const out = new Float32Array(w.length)
  for (let v = 0; v < w.length; v++) out[v] = Math.min(1, Math.max(0, w[v] || 0))
  return out
}

/**
 * The part with its layers baked in. `weights` holds one mask per layer, a
 * weight per vertex of `mesh`, in the layers' order; hidden layers are left
 * out. Lengths in mm.
 */
export async function bakeTextures(mesh: PlainMesh, layers: Layer[], weights: Float32Array[], options: BakeOptions = {}): Promise<BakeResult> {
  const progress = options.onProgress ?? (() => {})
  const n = mesh.positions.length / 3
  if (weights.length !== layers.length) throw new Error('Give one mask per layer.')
  progress('prepare', 0)
  const live = layers.map((l, i) => ({ layer: l, i })).filter((x) => x.layer.visible)
  let w: Float32Array[] = live.map(({ i }) => {
    if (weights[i].length !== n) throw new Error('A mask needs one weight per vertex.')
    return clip01(weights[i])
  })
  // Off limits and the bed say where nothing goes: off before refining.
  const keepOut = new Float32Array(n)
  if (options.offLimits) for (let v = 0; v < n; v++) keepOut[v] = Math.min(1, Math.max(0, options.offLimits[v] || 0))
  let floor: { normal: Vec3; level: number } | undefined
  if (options.bed) {
    const bed = bedMask(mesh.positions, mesh.indices, options.bed.down, options.bed.tolerance)
    for (let v = 0; v < n; v++) keepOut[v] = Math.max(keepOut[v], bed.mask[v])
    floor = { normal: bed.normal, level: bed.level }
  }
  w = w.map((m) => {
    for (let v = 0; v < n; v++) m[v] *= 1 - keepOut[v]
    return m
  })
  const targetEdge = options.targetEdge ?? suggestEdge(live.map((x) => x.layer))
  const report: BakeReport = { targetEdge, findings: [] }
  if (live.length === 0 || !Number.isFinite(targetEdge)) {
    return { mesh: { positions: mesh.positions.slice(), indices: mesh.indices.slice() }, report, vertexMap: null, triangleMap: null }
  }

  // Refine, carrying the weights and any per-vertex (u, v).
  const attributes: VertexAttribute[] = w.map((data) => ({ data, size: 1 }))
  const uvSlot = live.map(({ layer }) => {
    if (layer.mapping.kind !== 'uv') return -1
    attributes.push({ data: layer.mapping.uv, size: 2 })
    return attributes.length - 1
  })
  const active = textured(mesh.indices, n, w, options.ring ?? 1)
  progress('refine', 0)
  const refined = refineWhere(mesh.positions, mesh.indices, active, targetEdge, {
    attributes, budget: options.budget ?? BAKE_BUDGET,
    progress: (made, estimate) => progress('refine', Math.min(1, made / Math.max(1, estimate))),
  })
  if ('code' in refined) {
    report.stopped = refined
    return { mesh: null, report, vertexMap: null, triangleMap: null }
  }
  report.refine = refined.report
  progress('refine', 1)
  const { positions, indices } = refined
  w = w.map((_, k) => refined.attributes[k])

  // The masks finished over the refined surface.
  progress('masks', 0)
  const graph = surfaceGraph(positions, indices)
  if (options.edgeGuard && options.edgeGuard.distance > 0) {
    const g = options.edgeGuard
    const dist = edgeDistance(graph, indices, { creaseAngleDeg: g.creaseAngleDeg, rims: g.rims, maxDistance: g.distance + (g.ramp ?? 0) })
    const guard = edgeGuardWeights(dist, g.distance, g.ramp ?? 0)
    w = w.map((m) => {
      for (let v = 0; v < m.length; v++) m[v] *= guard[v]
      return m
    })
  }
  if (options.falloff ?? true) {
    w = w.map((m, k) => {
      const f = live[k].layer.falloff
      return f && f.distance > 0 ? falloffWeights(graph, m, f.distance, f.curve) : m
    })
  }
  progress('masks', 1)

  const normals = computeVertexNormals(positions, indices)
  const fields: LayerField[] = live.map(({ layer }, k) => {
    const mapped = uvSlot[k] >= 0 ? { ...layer, mapping: { kind: 'uv' as const, uv: refined.attributes[uvSlot[k]] } } : layer
    return prepareLayer(mapped, positions, tileSampler(layer.texture))
  })

  // Before: how deep each vertex may go in and out.
  if (options.checks !== false) {
    progress('check', 0)
    const c = options.checks ?? {}
    const inward = new Float32Array(positions.length / 3)
    const outward = new Float32Array(positions.length / 3)
    for (let k = 0; k < fields.length; k++) {
      const m = w[k], f = fields[k]
      for (let v = 0; v < inward.length; v++) {
        inward[v] += m[v] * f.inward
        outward[v] += m[v] * f.outward
      }
    }
    const wall = wallFinding(positions, indices, inward, { share: c.wallShare, samples: c.samples, normals })
    if (wall) report.findings.push(wall)
    progress('check', 0.5)
    const round = roundFinding(positions, indices, outward, { share: c.roundShare, samples: c.samples, radius: c.roundRadius, normals })
    if (round) report.findings.push(round)
    progress('check', 1)
  }

  progress('displace', 0)
  const spacing = vertexSpacing(positions, indices)
  const heightAt = composeHeights(fields, live.map((x) => x.layer.blend), w, spacing)
  const perFace = live.some((x) => x.layer.mapping.kind === 'triplanar')
  const baked = displaceMesh(positions, indices, heightAt, { perFace, floor })
  report.displace = baked.report
  progress('displace', 1)

  progress('verify', 0)
  const flipped = flipFinding(positions, baked.positions, indices)
  if (flipped) report.findings.push(flipped)
  const opened = closedFinding({ positions, indices }, { positions: baked.positions, indices })
  if (opened) report.findings.push(opened)
  progress('verify', 1)

  if (!options.reduce) {
    return { mesh: { positions: baked.positions, indices }, report, vertexMap: refined.vertexMap, triangleMap: refined.triangleMap }
  }
  progress('reduce', 0)
  const deepest = fields.reduce((most, f) => Math.max(most, f.inward + f.outward), 0)
  const tolerance = options.reduce.tolerance ?? (options.reduce.toleranceShare ?? DEFAULT_TOLERANCE_SHARE) * deepest
  const locked = new Uint8Array(positions.length / 3)
  for (let v = 0; v < locked.length; v++) {
    let any = false
    for (const m of w) if (m[v] > 0) any = true
    locked[v] = any ? 0 : 1
  }
  if (!(tolerance > 0)) return { mesh: { positions: baked.positions, indices }, report, vertexMap: refined.vertexMap, triangleMap: refined.triangleMap }
  const reduced = await reduceBaked(baked.positions, indices, locked, { tolerance, targetTriangles: options.reduce.targetTriangles })
  report.reduce = reduced.report
  progress('reduce', 1)
  return { mesh: { positions: reduced.positions, indices: reduced.indices }, report, vertexMap: null, triangleMap: null }
}
