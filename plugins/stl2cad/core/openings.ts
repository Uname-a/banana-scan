// SPDX-License-Identifier: AGPL-3.0-only
// The openings of a mesh closed before its faces are found: a solid needs a
// mesh that closes, and an exported one now and then lacks a facet, a strip
// of a round, or a whole flat face.
//
// Only what the mesh itself says plainly is closed. An opening whose rim lies
// in one plane was a flat face there, whatever its size; rims in the same
// plane are closed together, so that the end of a tube is a ring and not a
// lid. A small one that does not is closed by the patch that bends least —
// across a strip missing from a cylinder that is the strip. A large opening
// that is not flat could have been anything, and is left and told of.
//
// No vertex is added and none moved: a patch's triangles run between the
// rim's own vertices, which lie on the CAD part's surfaces as they are. What
// closes the rims is Mesh Tools' (src/core/fill); its smoothing of a patch in
// a scan has no place here.

import { Vector2 } from 'three'
import { rigidApply, type Rigid } from '../../../src/core/deviation/rigid'
import { buildAdjacency } from '../../../src/core/geometry/adjacency'
import { boundaryLoops, loopSize, type BoundaryLoop } from '../../../src/core/develop/boundary'
import { fillPlanarLoops, selfCrossing } from '../../../src/core/fill/planar'
import { SEARCH_LIMIT, joinedAcross, searchTriangulation } from '../../../src/core/fill/rim'
import { orthoBasis } from '../../../src/core/fit/linalg'
import type { Vec3 } from '../../../src/core/types'
import { TOLERANCE_SHARE } from './faces'

export interface Opening {
  /** The longest way across it, mm, and its rim's edges. */
  across: number
  edges: number
  centre: Vec3
  /** The way a patch over it faces, out of the part: zero for a slit. */
  facing: Vec3
  /** Its rim lies in one plane. */
  flat: boolean
}

export interface ClosingOptions {
  /** The largest opening closed that is not flat, across, in mm. */
  size?: number
  /** How far a rim's vertices may lie off their plane for it to be flat, mm:
   *  by default what the faces are found within. */
  tolerance?: number
}

export interface Closing {
  /** The patches' triangles, by the mesh's own vertices. */
  patches: Uint32Array
  closed: Opening[]
  /** Openings left: too large and not flat, or with no way across that keeps
   *  clear of the mesh. */
  left: Opening[]
  /** Open edges that run round no opening: triangles that do not agree which
   *  way they turn. */
  stray: number
  size: number
}

/** The largest opening closed that is not flat, as a share of the part. */
const SMALL_SHARE = 0.05

function planeOf(positions: Float32Array, loop: Uint32Array): { n: Vec3; d: number; off: number } | null {
  // Newell's normal, about the first vertex: the sums stay small far out.
  const o = 3 * loop[0]
  const at = (i: number): Vec3 => {
    const v = 3 * loop[i % loop.length]
    return [positions[v] - positions[o], positions[v + 1] - positions[o + 1], positions[v + 2] - positions[o + 2]]
  }
  let nx = 0, ny = 0, nz = 0, round = 0
  const mean: Vec3 = [0, 0, 0]
  for (let i = 0; i < loop.length; i++) {
    const p = at(i), q = at(i + 1)
    nx += p[1] * q[2] - p[2] * q[1]
    ny += p[2] * q[0] - p[0] * q[2]
    nz += p[0] * q[1] - p[1] * q[0]
    round += Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2])
    for (let k = 0; k < 3; k++) mean[k] += p[k] / loop.length
  }
  const l = Math.hypot(nx, ny, nz)
  // A slit has no plane of its own.
  if (!(l > 1e-6 * round * round)) return null
  const n: Vec3 = [nx / l, ny / l, nz / l]
  let off = 0
  for (let i = 0; i < loop.length; i++) {
    const p = at(i)
    off = Math.max(off, Math.abs((p[0] - mean[0]) * n[0] + (p[1] - mean[1]) * n[1] + (p[2] - mean[2]) * n[2]))
  }
  return { n, d: n[0] * (mean[0] + positions[o]) + n[1] * (mean[1] + positions[o + 1]) + n[2] * (mean[2] + positions[o + 2]), off }
}

/** How the mesh's openings would be closed. Nothing of the mesh is changed. */
export function closeOpenings(positions: Float32Array, indices: Uint32Array, options: ClosingOptions = {}): Closing {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < positions.length; i++) {
    const c = i % 3
    if (positions[i] < lo[c]) lo[c] = positions[i]
    if (positions[i] > hi[c]) hi[c] = positions[i]
  }
  const part = positions.length ? Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) : 0
  const size = options.size ?? Number((SMALL_SHARE * part).toPrecision(2))
  const tolerance = options.tolerance ?? TOLERANCE_SHARE * part
  const nVerts = positions.length / 3
  const { loops, stray } = boundaryLoops(indices, nVerts)
  const rims = loops.map((loop) => {
    const plane = planeOf(positions, loop.vertices)
    const flat = plane !== null && plane.off <= tolerance
    const centre: Vec3 = [0, 0, 0]
    for (const v of loop.vertices) for (let k = 0; k < 3; k++) centre[k] += positions[3 * v + k] / loop.vertices.length
    // The rim runs as the mesh's own triangles do, the patch the other way.
    const facing: Vec3 = plane ? [0 - plane.n[0], 0 - plane.n[1], 0 - plane.n[2]] : [0, 0, 0]
    return { loop, plane, opening: { across: loopSize(positions, loop.vertices), edges: loop.vertices.length, centre, facing, flat } }
  })

  const adjacency = buildAdjacency(indices, nVerts)
  // The edges the patches make, so that no later one makes them again.
  const laid = new Map<number, number[]>()
  const patches: number[] = []
  const closed: Opening[] = []
  const left: Opening[] = []

  /** Lay a patch across these rims, if every edge of it is new or a rim's. */
  const lay = (triangles: readonly number[], over: readonly BoundaryLoop[]): boolean => {
    if (triangles.length === 0) return false
    const open = new Set<string>()
    for (const { vertices } of over) for (let i = 0; i < vertices.length; i++) open.add(`${vertices[(i + 1) % vertices.length]} ${vertices[i]}`)
    const walked = new Set<string>()
    for (let i = 0; i < triangles.length; i++) {
      const a = triangles[i], b = triangles[i % 3 === 2 ? i - 2 : i + 1]
      const way = `${a} ${b}`
      if (walked.has(way)) return false
      walked.add(way)
    }
    for (const way of open) if (!walked.has(way)) return false
    const chords: [number, number][] = []
    for (const way of walked) {
      if (open.has(way)) continue
      const [a, b] = way.split(' ').map(Number)
      if (!walked.has(`${b} ${a}`) || laid.get(a)?.includes(b)) return false
      for (let k = adjacency.offsets[a]; k < adjacency.offsets[a + 1]; k++) if (adjacency.list[k] === b) return false
      chords.push([a, b])
    }
    for (const [a, b] of chords) laid.set(a, [...(laid.get(a) ?? []), b])
    for (const v of triangles) patches.push(v)
    return true
  }

  const layFlat = (group: typeof rims): boolean => {
    const [u, v] = orthoBasis(group[0].plane!.n)
    for (const { loop } of group) {
      const seen = Array.from(loop.vertices, (p) => {
        const [x, y, z] = [positions[3 * p], positions[3 * p + 1], positions[3 * p + 2]]
        return new Vector2(x * u[0] + y * u[1] + z * u[2], x * v[0] + y * v[1] + z * v[2])
      })
      if (selfCrossing(seen)) return false
    }
    return lay(fillPlanarLoops(positions, group.map((r) => r.loop.vertices), u, v).triangles, group.map((r) => r.loop))
  }

  /** The patch that bends least, for a rim short enough to search. */
  const layBent = ({ loop }: (typeof rims)[number]): boolean => {
    const v = loop.vertices
    if (v.length > SEARCH_LIMIT) return false
    const pos = Array.from({ length: 3 * v.length }, (_, i) => positions[3 * v[Math.floor(i / 3)] + (i % 3)])
    const local = v.length === 3 ? [0, 2, 1] : searchTriangulation(pos, positions, loop, joinedAcross(v, adjacency, laid))
    return lay(local.map((i) => v[i]), [loop])
  }

  const waiting = new Set(rims.filter((r) => r.opening.flat).sort((a, b) => b.opening.across - a.opening.across))
  for (const first of waiting) {
    waiting.delete(first)
    const { n, d } = first.plane!
    const group = [first]
    for (const other of waiting) {
      const p = other.plane!
      const turn = n[0] * p.n[0] + n[1] * p.n[1] + n[2] * p.n[2]
      // A little rim's own normal is loose: its vertices are what is held
      // to the plane.
      if (Math.abs(turn) > 0.99 && other.loop.vertices.every((v) => Math.abs(n[0] * positions[3 * v] + n[1] * positions[3 * v + 1] + n[2] * positions[3 * v + 2] - d) <= 2 * tolerance)) group.push(other)
    }
    for (const r of group) waiting.delete(r)
    if (layFlat(group)) closed.push(...group.map((r) => r.opening))
    else for (const r of group) (layFlat([r]) || (r.opening.across < size && layBent(r)) ? closed : left).push(r.opening)
  }
  for (const r of rims) if (!r.opening.flat) (r.opening.across < size && layBent(r) ? closed : left).push(r.opening)

  const worst = (a: Opening, b: Opening) => b.across - a.across
  return { patches: Uint32Array.from(patches), closed: closed.sort(worst), left: left.sort(worst), stray, size }
}

/** The same with the mesh moved: the patches are by its vertices, and only
 *  where each opening was, and the way it faces, move. */
export function movedClosing(closing: Closing, by: Rigid): Closing {
  const to = new Float64Array(3), ahead = new Float64Array(3)
  const moved = (o: Opening): Opening => {
    rigidApply(by, ...o.centre, to)
    rigidApply(by, o.centre[0] + o.facing[0], o.centre[1] + o.facing[1], o.centre[2] + o.facing[2], ahead)
    return { ...o, centre: [to[0], to[1], to[2]], facing: [ahead[0] - to[0], ahead[1] - to[1], ahead[2] - to[2]] }
  }
  return { ...closing, closed: closing.closed.map(moved), left: closing.left.map(moved) }
}
