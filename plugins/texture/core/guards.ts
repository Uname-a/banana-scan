// SPDX-License-Identifier: AGPL-3.0-only
// What could go wrong with a texture on this part, read off the app's own
// maps of it. Before baking: a texture sunk into a wall deeper than the wall
// can spare (the wall thickness, core/thickness), and a texture standing out
// of a concave round higher than the round's radius — offset a concave
// surface of radius R by more than R and it passes through itself, so the
// texture folds (the principal curvatures, core/geometry/principalCurvature).
// After: triangles turned over, and whether the part is as closed as it was
// (core/geometry/closedShells, openEdges).
//
// Each finding is plain data — a code, how many points, the worst figure and
// where it is — for the panel to word.

import type { Vec3 } from '../../../src/core/types'
import { buildSolidIndex, computeThickness } from '../../../src/core/thickness/thickness'
import { CurvatureFitter, meshSpacing, defaultCurvatureRadius } from '../../../src/core/geometry/principalCurvature'
import { computeVertexNormals } from '../../../src/core/geometry/normals'
import { closedShells } from '../../../src/core/geometry/closedShells'
import { meshGaps } from '../../../src/core/geometry/openEdges'

export type FindingCode = 'thin-wall' | 'tight-round' | 'flipped' | 'opened'

/**
 * One finding. `worst`: for `thin-wall` the least wall left, mm (under zero
 * where the texture would go through); for `tight-round` the radius of the
 * tightest round against its texture, mm; for `flipped` the triangles still
 * turned; for `opened` the open edges added. `at` is where the worst is;
 * `depth`, the texture's depth there, mm, where it bears.
 */
export interface Finding {
  code: FindingCode
  count: number
  worst: number
  at: Vec3
  depth?: number
}

/** The most points a check before baking reads: an even share of the
 *  textured ones past this, as a wall or a round changes slowly over the
 *  part. */
export const GUARD_SAMPLES = 20_000

/** The textured vertices to read, an even share when there are many. */
function sampleOf(amount: Float32Array, most: number): Uint32Array {
  const hot: number[] = []
  for (let v = 0; v < amount.length; v++) if (amount[v] > 0) hot.push(v)
  if (hot.length <= most) return Uint32Array.from(hot)
  const out = new Uint32Array(most)
  const step = hot.length / most
  for (let i = 0; i < most; i++) out[i] = hot[Math.floor(i * step)]
  return out
}

const at = (p: Float32Array, v: number): Vec3 => [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]]

/**
 * Inward depth against the wall: each textured vertex's wall thickness (a
 * ray along the inward normal to the far side) against how deep the
 * texture may sink there (`inward`, mm per vertex). Raised where the depth
 * is `share` of the wall or more (half by default): the texture would leave
 * less than the rest of the wall standing.
 */
export function wallFinding(
  positions: Float32Array, indices: Uint32Array, inward: Float32Array,
  options: { share?: number; samples?: number; normals?: Float32Array } = {},
): Finding | null {
  const share = options.share ?? 0.5
  const picked = sampleOf(inward, options.samples ?? GUARD_SAMPLES)
  if (picked.length === 0) return null
  const normals = options.normals ?? computeVertexNormals(positions, indices)
  let deepest = 0
  const pts = new Float32Array(picked.length * 3)
  const nrm = new Float32Array(picked.length * 3)
  for (let i = 0; i < picked.length; i++) {
    const v = picked[i]
    for (let k = 0; k < 3; k++) {
      pts[i * 3 + k] = positions[v * 3 + k]
      nrm[i * 3 + k] = normals[v * 3 + k]
    }
    deepest = Math.max(deepest, inward[v])
  }
  // Nothing past the thickness that could matter is measured: a wall
  // thicker than the deepest texture over the share cannot raise it.
  const reach = (deepest / share) * 1.05
  const bvh = buildSolidIndex(positions, indices.slice())
  const thickness = computeThickness(bvh, pts, nrm, {
    method: 'ray', coneRays: 0, coneAngle: 0, maxNormalDeviation: Math.PI / 3, maxThickness: reach, epsilon: reach * 1e-4,
  })
  let count = 0, worst = Infinity, worstAt = -1
  for (let i = 0; i < picked.length; i++) {
    const t = thickness[i]
    const d = inward[picked[i]]
    if (!Number.isFinite(t) || d < share * t) continue
    count++
    if (t - d < worst) {
      worst = t - d
      worstAt = picked[i]
    }
  }
  if (count === 0) return null
  return { code: 'thin-wall', count, worst, at: at(positions, worstAt), depth: inward[worstAt] }
}

/**
 * Outward height against the concave rounds: at each vertex the texture
 * raises (`outward`, mm), the tighter principal curvature read over a ball
 * of `radius` mm (the app's default for the mesh when not given); a concave
 * one of radius R (curvature −1/R) is raised against when the height is
 * `share` of R or more (all of it by default).
 */
export function roundFinding(
  positions: Float32Array, indices: Uint32Array, outward: Float32Array,
  options: { share?: number; samples?: number; radius?: number; normals?: Float32Array } = {},
): Finding | null {
  const share = options.share ?? 1
  const picked = sampleOf(outward, options.samples ?? GUARD_SAMPLES)
  if (picked.length === 0) return null
  const normals = options.normals ?? computeVertexNormals(positions, indices)
  const vertexCount = positions.length / 3
  const spacing = meshSpacing(positions, indices)
  const radius = options.radius && options.radius > 0 ? options.radius : defaultCurvatureRadius(spacing, 0)
  const fitter = new CurvatureFitter({ positions, normals, indices, vertexCount }, radius, spacing)
  const k1 = new Float32Array(vertexCount), k2 = new Float32Array(vertexCount)
  let count = 0, worstRatio = 0, worstAt = -1, worstR = Infinity
  for (const v of picked) {
    fitter.fitInto(v, k1, k2)
    const k = k2[v]
    if (!(k < 0)) continue
    const r = -1 / k
    const h = outward[v]
    if (h < share * r) continue
    count++
    if (h / r > worstRatio) {
      worstRatio = h / r
      worstAt = v
      worstR = r
    }
  }
  if (count === 0) return null
  return { code: 'tight-round', count, worst: worstR, at: at(positions, worstAt), depth: outward[worstAt] }
}

/** The triangles that face against the way they faced before the bake —
 *  the same triangles over `before` and `after` positions. */
export function flipFinding(before: Float32Array, after: Float32Array, indices: Uint32Array): Finding | null {
  let count = 0, first = -1
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3
    const n0 = normalOf(before, a, b, c)
    if (n0[0] === 0 && n0[1] === 0 && n0[2] === 0) continue
    const n1 = normalOf(after, a, b, c)
    if (n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2] > 0) continue
    count++
    if (first < 0) first = t / 3
  }
  if (count === 0) return null
  const i = indices[first * 3]
  return { code: 'flipped', count, worst: count, at: at(after, i) }
}

function normalOf(p: Float32Array, a: number, b: number, c: number): Vec3 {
  const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2]
  const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2]
  return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
}

/** Open edges of a mesh, counted. */
function openEdges(indices: Uint32Array, vertexCount: number): number {
  const seen = new Map<number, number>()
  for (let t = 0; t < indices.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = indices[t + k], b = indices[t + ((k + 1) % 3)]
      const e = a < b ? a * vertexCount + b : b * vertexCount + a
      seen.set(e, (seen.get(e) ?? 0) + 1)
    }
  }
  let open = 0
  for (const c of seen.values()) if (c === 1) open++
  return open
}

/**
 * Whether the baked mesh is as closed as the one it was baked from: its
 * share of triangles in closed shells no less, and no more open edges.
 * Raised with the open edges added and where the largest gap is.
 */
export function closedFinding(
  before: { positions: Float32Array; indices: Uint32Array }, after: { positions: Float32Array; indices: Uint32Array },
): Finding | null {
  const shareOf = (m: { positions: Float32Array; indices: Uint32Array }) => {
    const t = m.indices.length / 3
    return t > 0 ? closedShells(m.positions, m.indices).count / t : 1
  }
  let bad = false
  for (let i = 0; i < after.positions.length; i++) if (!Number.isFinite(after.positions[i])) bad = true
  const openBefore = openEdges(before.indices, before.positions.length / 3)
  const openAfter = openEdges(after.indices, after.positions.length / 3)
  const added = openAfter - openBefore
  if (!bad && added <= 0 && shareOf(after) >= shareOf(before) - 1e-9) return null
  const gaps = meshGaps(after.positions, after.indices, 1)
  return { code: 'opened', count: Math.max(added, 0), worst: Math.max(added, 0), at: gaps[0]?.at ?? [0, 0, 0] }
}
