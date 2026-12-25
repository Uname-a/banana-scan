// SPDX-License-Identifier: AGPL-3.0-only
// The freeform faces found, made whole: a few facets of a curved face of no
// simple surface lie on some plane, cylinder or torus by chance, and those at
// its rim have a sharp edge like a flat face's. Left as faces of their own
// they would each be a face of the part that it never had.

import type { FoundFace } from './faces'

/** How much sharper than any fold inside a freeform face the edge may be
 *  over which more of it is taken. */
const FOLD_SLACK = 1.25
/** The share of a small face's border over which it must run on smoothly
 *  into the freeform one at the least: a facet with two sides on the rim
 *  still does. */
const LEAST_BORDER = 0.15
/** The share for a face of more than a facet, not counting where it meets
 *  another as small: a fillet along the freeform face's rim, with the next
 *  face of the part on its other side, stays under. */
const BORDER = 0.55
/** The most a facet may measure, in the freeform face's largest triangles;
 *  and anything larger, a flat and a round, as a share of the freeform face
 *  itself. */
const FACET_SIZE = 2.5
const FLAT_SIZE = 0.05
const ROUND_SIZE = 0.25

/**
 * The faces with each small one that is only a stretch of a freeform face
 * beside it taken into that, and freeform faces that run into each other as
 * one. `angles` has the fold at each of the triangles' sides, in radians.
 * Largest first, as they came; `faceOf` is brought up to date. The same list
 * where there is nothing to take.
 */
export function wholeFreeform(positions: Float32Array, indices: Uint32Array, across: Int32Array, angles: ArrayLike<number>, faceOf: Int32Array, faces: FoundFace[]): FoundFace[] {
  const free = faces.map((f) => f.surface.kind === 'freeform')
  if (!free.some(Boolean)) return faces
  const at = (v: number, k: number) => positions[3 * v + k]
  const side = (t: number, k: number) => {
    const a = indices[3 * t + k], b = indices[3 * t + ((k + 1) % 3)]
    return Math.hypot(at(a, 0) - at(b, 0), at(a, 1) - at(b, 1), at(a, 2) - at(b, 2))
  }
  const areaOf = (t: number) => {
    const [a, b, c] = [indices[3 * t], indices[3 * t + 1], indices[3 * t + 2]]
    const u = [0, 1, 2].map((k) => at(b, k) - at(a, k)), v = [0, 1, 2].map((k) => at(c, k) - at(a, k))
    return Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2
  }
  const tris = faces.map((f) => [...f.triangles])
  const area = faces.map((f) => f.area)
  // How each freeform face folds inside, and its largest triangle.
  const fold = faces.map((f, i) => {
    if (!free[i]) return 0
    let most = 0
    for (const t of f.triangles) for (let k = 0; k < 3; k++) if (across[3 * t + k] >= 0 && faceOf[Math.floor(across[3 * t + k] / 3)] === i) most = Math.max(most, Math.abs(angles[3 * t + k]) || 0)
    return FOLD_SLACK * most
  })
  const facet = faces.map((f, i) => (free[i] ? f.triangles.reduce((most, t) => Math.max(most, areaOf(t)), 0) : 0))

  let changed = false
  const take = (f: number, to: number) => {
    for (const t of tris[f]) faceOf[t] = to
    for (const t of tris[f]) tris[to].push(t)
    area[to] += area[f]
    fold[to] = Math.max(fold[to], fold[f])
    facet[to] = Math.max(facet[to], facet[f])
    tris[f] = []
    changed = true
  }
  for (let more = true; more; ) {
    more = false
    for (let f = 0; f < faces.length; f++) {
      if (tris[f].length === 0) continue
      const flat = faces[f].surface.kind === 'plane'
      // All of its border, and what of it is on a face as small.
      let border = 0, small = 0
      const beside: { e: number; l: number }[] = []
      const into = new Map<number, number>()
      for (const t of tris[f]) {
        for (let k = 0; k < 3; k++) {
          const o = across[3 * t + k]
          const e = o < 0 ? -1 : faceOf[Math.floor(o / 3)]
          if (e === f) continue
          const l = side(t, k)
          border += l
          if (e >= 0 && !free[e]) beside.push({ e, l })
          if (e >= 0 && free[e] && Math.abs(angles[3 * t + k]) <= Math.max(fold[e], fold[f])) into.set(e, (into.get(e) ?? 0) + l)
        }
      }
      let to = -1
      for (const [e, l] of into) if (to < 0 || l > into.get(to)!) to = e
      if (to < 0) continue
      const most = (e: number) => (faces[e].surface.kind === 'plane' ? FLAT_SIZE : ROUND_SIZE) * area[to]
      for (const { e, l } of beside) if (area[e] <= most(e)) small += l
      const smooth = [...into.values()].reduce((a, b) => a + b, 0)
      const goes = free[f]
        ? area[f] <= area[to]
        : smooth >= LEAST_BORDER * border && ((flat && area[f] <= FACET_SIZE * facet[to]) || (smooth >= BORDER * (border - small) && area[f] <= most(f)))
      if (!goes) continue
      take(f, to)
      more = true
    }
  }
  if (!changed) return faces
  const kept = faces
    .map((face, f) => ({ ...face, triangles: Uint32Array.from(tris[f]).sort(), area: area[f] }))
    .filter((f) => f.triangles.length > 0)
    .sort((a, b) => b.area - a.area)
  kept.forEach((f, id) => {
    f.id = id
    for (const t of f.triangles) faceOf[t] = id
  })
  return kept
}
