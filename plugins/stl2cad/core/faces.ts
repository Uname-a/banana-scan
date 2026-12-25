// SPDX-License-Identifier: AGPL-3.0-only
// Find faces: an STL exported from CAD split back into the faces of the part
// it was made from, each named by the surface it lies on.
//
// It goes in three passes.
//
// 1. Flat groups. Triangles are gathered into groups that lie in one plane:
//    grown from a triangle over every edge to a neighbour whose corners stay
//    on the first triangle's plane and whose normal hardly turns. A flat face
//    of the part is one group; so is each strip of a round, between two of
//    the straight lines the round was cut along.
//
// 2. Rounds. The groups meet each other over smooth edges (a strip to the
//    next strip of the same round, or to the flat it runs into tangentially)
//    or over sharp ones. From the biggest group down, each is tried as part
//    of a round: three groups in a row over smooth edges are fitted with a
//    cylinder or a cone, a sphere, a torus, and a fit that holds every one
//    of their vertices is grown over the smooth edges to every group that
//    lies on it too. Three groups because two strips of a round always fit
//    some cylinder — two of its straight lines and a third through the far
//    edge — and a flat face beside one strip would be taken into it. A group
//    no round holds is a flat face.
//
// 3. Freeform. Flat faces that are no more than facets of a surface none of
//    those holds — every edge of them smooth, and joined smoothly to more
//    such facets — are gathered into freeform faces, and what little of such
//    a face lies on some simple surface by chance goes with it.
//
// A face of the part that runs on both sides of a gap (a flat cut through by
// a slot) comes out as two faces on the same surface; the solid's builder
// takes them as one.

import type { Vec3 } from '../../../src/core/types'
import { MessageError } from '../../../src/i18n'
import { msg } from '../words'
import { dihedralAngles, triangleAdjacency, triangleNormals } from '../../../src/core/geometry/triangleAdjacency'
import { refineTorusGeometric } from '../../../src/core/fit/torus'
import { piecesOf } from './edit'
import { wholeFreeform } from './freeform'
import type { Helicoid } from './helicoid'
import { covering, fitHelicoid, refitHelicoid } from './helicoid'
import { measuredTolerance, roundedOff, roundings } from './precision'
import { SURFACE_KINDS, surfaceNormal, fitAxial, fitPlane, fitSphere, fitTorusPatch, maxDistance, sameSurface, surfaceDistance, type Surface, type SurfaceKind } from './surfaces'

export interface FindFacesOptions {
  /** How far a vertex may lie off its face's surface, in mm. By default as
   *  far as the file's rounding put them, measured (see precision.ts). */
  tolerance?: number
  /** The sharpest edge, in degrees, still taken as running smoothly from one
   *  facet of a round to the next. A round cut more coarsely than this comes
   *  out as flat faces. */
  smoothDeg?: number
}

export const DEFAULT_SMOOTH_DEG = 40
/** The most triangles the faces are sought on. A CAD part exported finely has
 *  some ten thousands; a mesh of more is a scan, which would be read for an
 *  hour and have no exact face. */
export const MOST_TRIANGLES = 500_000
/** The most tolerance the flat faces are gathered within to measure it, and
 *  the coarsest step a file's coordinates are taken to be rounded to, as
 *  shares of the mesh's diagonal. */
export const TOLERANCE_SHARE = 2e-5
const COARSEST_STEP = 2e-4

export interface FoundFace {
  id: number
  surface: Surface
  /** The face's triangles, ascending. */
  triangles: Uint32Array
  area: number
  /** How far its farthest vertex lies off the surface, in mm (0 for freeform). */
  error: number
}

export interface FaceFinding {
  /** Each triangle's face, or −1 for a degenerate triangle no face took. */
  faceOf: Int32Array
  /** Largest first; a face's id is its place in the list. */
  faces: FoundFace[]
  tolerance: number
  smoothDeg: number
  triangleCount: number
}

/** How many faces, and triangles, of each kind. */
export function faceCounts(f: FaceFinding): Record<SurfaceKind, { faces: number; triangles: number }> {
  const out = {} as Record<SurfaceKind, { faces: number; triangles: number }>
  for (const k of SURFACE_KINDS) out[k] = { faces: 0, triangles: 0 }
  for (const face of f.faces) {
    out[face.surface.kind].faces++
    out[face.surface.kind].triangles += face.triangles.length
  }
  return out
}

/** The diagonal of the box round the mesh's triangles. */
function diagonalOf(positions: Float32Array, indices: Uint32Array): number {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity
  for (let i = 0; i < indices.length; i++) {
    const v = 3 * indices[i]
    const x = positions[v], y = positions[v + 1], z = positions[v + 2]
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
    if (z < z0) z0 = z
    if (z > z1) z1 = z
  }
  return Number.isFinite(x0) ? Math.hypot(x1 - x0, y1 - y0, z1 - z0) : 0
}

/** The cosine a flat group's normals may turn by: half a degree. A round cut
 *  finer than that is flat to within any tolerance in use. */
const FLAT_COS = Math.cos((0.5 * Math.PI) / 180)
/** Chains of three groups tried as a round per seed group, at most. */
const MAX_SAMPLES = 16
/** The vertices a sample of a round is widened to, where it can be: twice a
 *  torus's seven degrees of freedom. */
const MIN_SAMPLE_VERTICES = 14
/** How far a facet of a cylinder or a cone may turn from the way the
 *  surface's facets face, as a sine: about a degree, which a cut of the
 *  surface keeps well inside and a flat face off it does not. */
const FACET_SLACK = 0.02
/** The same for a group of a triangle or two. A strip that winds round a
 *  cylinder — a thread's crest, its root — is cut between two helices, not
 *  along straight lines, and its facets lean by a chord's bulge over the
 *  strip's width. A group so small carries no flat face's rim. */
const LEAN_SLACK = 0.5
/** How many times larger than the middling one beside it a flat group is no
 *  facet of a freeform face. */
const FLAT_BESIDE = 100
/** How far a facet of a thread's flank may turn from the flank's own normal
 *  at its middle, as a cosine: a strip's facets turn with it. */
const FLANK_COS = 0.95
/** How much closer to a small round than to the larger face that has it a
 *  group must lie to go over to the small one: a cylinder's exact vertices
 *  against a torus that only passes near enough. */
const MUCH_CLOSER = 20
/** How far a round's own way of facing at a facet's corners may turn from the
 *  facet's, in smooth edges: half of one along each of the two ways a ball is
 *  cut, and a little for the corners between them. */
const MOST_TURN = 0.75
/** How many times wider than the rest a facet of one round may be. An arc is
 *  cut in equal steps, as many as it needs: two arcs of one round differ by
 *  less than twice. */
const COARSER = 2.1
/** The same for how far the round stands off a facet's middle, which goes by
 *  the square of its width. */
const OFF_MIDDLE = COARSER ** 2
/** How many tolerances one piece of a round may lie off the surface of another
 *  for one through both to be sought. */
const NEAR_ENOUGH = 50
/** The flattest cone, radians short of a right angle: flatter, it is a plane
 *  its vertices are rounded off. */
const FLATTEST_CONE = (0.5 * Math.PI) / 180
/** How much more of the mesh a ball, a torus or a flank must hold than a
 *  cylinder or a cone does to go before it. */
const MUCH_MORE = 1.15
/** The turn, as a cosine, within which a round runs on into the facet beside
 *  it without a crease: half a degree, against the facet's own chord. */
const TANGENT_COS = Math.cos((0.5 * Math.PI) / 180)
/** The least of a turn a thread's flank runs, radians, to be found by itself:
 *  shorter stretches of a freeform face fit one here and there. */
const LEAST_FLANK = 1.5 * Math.PI
/** The steepest a flank stands to the plane square to its axis, as a
 *  tangent: 60°, where a thread's are seldom over 45°. */
const STEEPEST_FLANK = 1.74
/** The most vertices a torus is sought on. */
const MAX_TORUS_VERTICES = 200

/** Split a welded mesh into the faces of the CAD part it was exported from. */
export function findFaces(positions: Float32Array, indices: Uint32Array, opts: FindFacesOptions = {}): FaceFinding {
  const triangleCount = Math.floor(indices.length / 3)
  const diag = diagonalOf(positions, indices)
  if (indices.some((v) => !Number.isFinite(positions[3 * v] + positions[3 * v + 1] + positions[3 * v + 2]))) throw new MessageError(msg('stl2cad.error.broken'))
  const smoothDeg = opts.smoothDeg ?? DEFAULT_SMOOTH_DEG
  const smoothRad = (smoothDeg * Math.PI) / 180
  const smoothCos = Math.cos(smoothRad)
  const turnCos = Math.cos(MOST_TURN * smoothRad)

  const normals = triangleNormals(positions, indices)
  const { across } = triangleAdjacency(positions, indices)
  const dihedral = dihedralAngles(positions, indices, across)
  const area = new Float64Array(triangleCount)
  const good = new Uint8Array(triangleCount)
  for (let t = 0; t < triangleCount; t++) {
    const a = 3 * indices[3 * t], b = 3 * indices[3 * t + 1], c = 3 * indices[3 * t + 2]
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2]
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2]
    area[t] = 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx)
    const n = normals[3 * t] ** 2 + normals[3 * t + 1] ** 2 + normals[3 * t + 2] ** 2
    good[t] = n > 0.5 && area[t] > 0 ? 1 : 0
  }

  // 1. Flat groups, from the largest triangles down: a sliver's own normal
  //    says little.
  const bySize = Array.from({ length: triangleCount }, (_, t) => t).filter((t) => good[t]).sort((a, b) => area[b] - area[a])
  const rounding = roundings(positions)
  const flatGroups = (within: number): { group: Int32Array; groups: number[][] } => {
    const group = new Int32Array(triangleCount).fill(-1)
    const groups: number[][] = []
    const stack: number[] = []
    for (const seed of bySize) {
      if (group[seed] >= 0) continue
      const id = groups.length
      const members = [seed]
      groups.push(members)
      group[seed] = id
      const nx = normals[3 * seed], ny = normals[3 * seed + 1], nz = normals[3 * seed + 2]
      const p = 3 * indices[3 * seed]
      const d = nx * positions[p] + ny * positions[p + 1] + nz * positions[p + 2]
      stack.push(seed)
      while (stack.length > 0) {
        const t = stack.pop()!
        for (let k = 0; k < 3; k++) {
          const o = across[3 * t + k]
          if (o < 0) continue
          const u = Math.floor(o / 3)
          if (!good[u] || group[u] >= 0) continue
          const turn = nx * normals[3 * u] + ny * normals[3 * u + 1] + nz * normals[3 * u + 2]
          // A sliver faces anyhow within what its corners are rounded to.
          if (turn < FLAT_COS && !(turn > 0 && Math.sqrt(1 - turn * turn) * heightOf(u) <= 2 * rounding)) continue
          let on = true
          for (let c = 0; c < 3 && on; c++) {
            const q = 3 * indices[3 * u + c]
            on = Math.abs(nx * positions[q] + ny * positions[q + 1] + nz * positions[q + 2] - d) <= within
          }
          if (!on) continue
          group[u] = id
          members.push(u)
          stack.push(u)
        }
      }
    }
    return { group, groups }
  }
  /** A triangle's height over its longest side. */
  const heightOf = (t: number): number => {
    let longest = 0
    for (let c = 0; c < 3; c++) {
      const a = 3 * indices[3 * t + c], b = 3 * indices[3 * t + ((c + 1) % 3)]
      longest = Math.max(longest, Math.hypot(positions[a] - positions[b], positions[a + 1] - positions[b + 1], positions[a + 2] - positions[b + 2]))
    }
    return (2 * area[t]) / longest
  }
  const whole = area.reduce((a, b) => a + b, 0)
  const tol =
    opts.tolerance ??
    Math.max(
      roundedOff(positions, rounding, diag * COARSEST_STEP),
      measuredTolerance(rounding, Math.max(diag * TOLERANCE_SHARE, rounding), (within) => flatGroups(within).groups.reduce((sum, g) => sum + g.reduce((a, t) => a + area[t], 0) ** 2, 0) / whole),
    )
  const { group, groups } = flatGroups(tol)
  const groupCount = groups.length
  const groupArea = new Float64Array(groupCount)
  for (let g = 0; g < groupCount; g++) for (const t of groups[g]) groupArea[g] += area[t]

  // Each group's neighbours over smooth edges, and whether any edge of it is
  // sharp or open.
  const smoothNbrs: Set<number>[] = Array.from({ length: groupCount }, () => new Set<number>())
  const roughEdge = new Uint8Array(groupCount)
  for (let s = 0; s < across.length; s++) {
    const t = Math.floor(s / 3)
    const g = group[t]
    if (g < 0) continue
    const o = across[s]
    if (o < 0) {
      roughEdge[g] = 1
      continue
    }
    const h = group[Math.floor(o / 3)]
    if (h < 0 || h === g) continue
    // Each group's own way of facing, its largest triangle's: a sliver
    // along the edge may face any way.
    const a = 3 * groups[g][0], b = 3 * groups[h][0]
    if (normals[a] * normals[b] + normals[a + 1] * normals[b + 1] + normals[a + 2] * normals[b + 2] > smoothCos) smoothNbrs[g].add(h)
    else roughEdge[g] = 1
  }

  const own: (Uint32Array | undefined)[] = []
  /** A group's vertices, each once. */
  const cornersOf = (g: number): Uint32Array => {
    const had = own[g]
    if (had) return had
    const seen = new Set<number>()
    for (const t of groups[g]) for (let c = 0; c < 3; c++) seen.add(indices[3 * t + c])
    return (own[g] = Uint32Array.from(seen))
  }
  const verticesOf = (gs: Iterable<number>): Uint32Array => {
    const seen = new Set<number>()
    for (const g of gs) for (const v of cornersOf(g)) seen.add(v)
    return Uint32Array.from(seen)
  }
  const trianglesOf = (gs: Iterable<number>): number[] => {
    const out: number[] = []
    for (const g of gs) for (const t of groups[g]) out.push(t)
    return out
  }
  /** Each vertex's normal over all its triangles, area-weighted: across a
   *  smooth edge as good as within a face, which is where a torus is sought. */
  const vertexNormals = new Float32Array(positions.length)
  for (let t = 0; t < triangleCount; t++) {
    if (!good[t]) continue
    for (let c = 0; c < 3; c++) {
      const v = 3 * indices[3 * t + c]
      vertexNormals[v] += normals[3 * t] * area[t]
      vertexNormals[v + 1] += normals[3 * t + 1] * area[t]
      vertexNormals[v + 2] += normals[3 * t + 2] * area[t]
    }
  }
  for (let v = 0; v < vertexNormals.length; v += 3) {
    const l = Math.hypot(vertexNormals[v], vertexNormals[v + 1], vertexNormals[v + 2])
    if (l > 0) {
      vertexNormals[v] /= l
      vertexNormals[v + 1] /= l
      vertexNormals[v + 2] /= l
    }
  }

  /**
   * Which side of a surface a group is a facet of, 1 or −1, or 0 where it
   * does not lie on it: its vertices within the tolerance, and its facet as
   * the surface's own facets lie. A big flat face carries vertices only round
   * its edge, and a surface far from flat can pass through every one of them;
   * it cannot also face the way the flat does. At each corner of a facet the
   * surface has turned from it by half the step the round was cut in, no
   * more, and always to the same side. A facet of a cylinder runs along its
   * axis besides, and one of a cone along a line through its apex, so each
   * faces square to the axis or at the cone's angle to it.
   */
  const sideOn = (s: Surface, g: number): number => {
    const t = 3 * groups[g][0]
    const nx = normals[t], ny = normals[t + 1], nz = normals[t + 2]
    if (s.kind === 'cylinder' || s.kind === 'cone') {
      const [ax, ay, az] = s.kind === 'cylinder' ? [s.cylinder.ax, s.cylinder.ay, s.cylinder.az] : s.cone.axis
      const want = s.kind === 'cylinder' ? 0 : Math.sin(s.cone.half)
      if (Math.abs(Math.abs(nx * ax + ny * ay + nz * az) - want) > (groups[g].length <= 2 ? LEAN_SLACK : FACET_SLACK)) return 0
    }
    const verts = cornersOf(g)
    for (let i = 0; i < verts.length; i++) {
      const v = 3 * verts[i]
      if (!(surfaceDistance(s, positions[v], positions[v + 1], positions[v + 2]) <= tol)) return 0
    }
    let side = 0
    if (s.kind === 'helix') {
      for (const u of groups[g]) {
        const n = surfaceNormal(s, ...middleOf(u))!
        const turn = n[0] * normals[3 * u] + n[1] * normals[3 * u + 1] + n[2] * normals[3 * u + 2]
        if (Math.abs(turn) < FLANK_COS) return 0
        side = turn > 0 ? 1 : -1
      }
      return side
    }
    for (let i = 0; i < verts.length; i++) {
      const v = 3 * verts[i]
      const n = surfaceNormal(s, positions[v], positions[v + 1], positions[v + 2])
      // A cone's apex faces no way of its own.
      if (!n) continue
      const turn = n[0] * nx + n[1] * ny + n[2] * nz
      if (Math.abs(turn) < turnCos || turn * side < 0) return 0
      side = turn > 0 ? 1 : -1
    }
    return side
  }
  /** The most a round turns from a facet of it at the facet's corners, as a
   *  sine: next to half the step it was cut in. */
  const stepOf = (s: Surface, g: number): number => {
    const t = 3 * groups[g][0]
    let most = 0
    for (const v of cornersOf(g)) {
      const n = surfaceNormal(s, positions[3 * v], positions[3 * v + 1], positions[3 * v + 2])
      if (n) most = Math.max(most, Math.hypot(n[1] * normals[t + 2] - n[2] * normals[t + 1], n[2] * normals[t] - n[0] * normals[t + 2], n[0] * normals[t + 1] - n[1] * normals[t]))
    }
    return most
  }
  /** The widest step a facet of the round may have, by those it was fitted
   *  on: a round is cut in steps of one size, and a flat face that lies
   *  across it from line to line is wider. */
  const widestStep = (s: Surface, gs: readonly number[]): number => (s.kind === 'helix' ? Infinity : COARSER * gs.map((g) => stepOf(s, g)).sort((a, b) => a - b)[gs.length >> 1])
  /** Whether every group is a facet of one side of the surface, and all of
   *  about one step. */
  const holds = (s: Surface, gs: readonly number[]): boolean => {
    const side = sideOn(s, gs[0])
    if (side === 0 || !gs.every((g) => sideOn(s, g) === side)) return false
    const widest = widestStep(s, gs)
    return gs.every((g) => stepOf(s, g) <= widest)
  }

  /** The most a round has turned from a triangle at its corners, as a sine,
   *  and between them, and how far off it the farthest corner lies. */
  const turnOf = (s: Surface, t: number): { most: number; spread: number; off: number } => {
    let most = 0, off = 0, spread = 0
    const at: Vec3[] = []
    for (let c = 0; c < 3; c++) {
      const v = 3 * indices[3 * t + c]
      off = Math.max(off, surfaceDistance(s, positions[v], positions[v + 1], positions[v + 2]))
      const n = surfaceNormal(s, positions[v], positions[v + 1], positions[v + 2])
      if (!n) continue
      const [x, y, z] = [normals[3 * t], normals[3 * t + 1], normals[3 * t + 2]]
      most = Math.max(most, Math.hypot(n[1] * z - n[2] * y, n[2] * x - n[0] * z, n[0] * y - n[1] * x))
      for (const m of at) spread = Math.max(spread, Math.hypot(n[0] - m[0], n[1] - m[1], n[2] - m[2]))
      at.push(n)
    }
    return { most, spread, off }
  }

  /** The most a triangle of a round may turn, by its other triangles. */
  const stepOver = (s: Surface, tris: ArrayLike<number>): number =>
    s.kind === 'plane' || s.kind === 'freeform' || s.kind === 'helix' ? 0 : Math.min(COARSER * Array.from(tris, (t) => turnOf(s, t).most).sort((a, b) => a - b)[tris.length >> 1], Math.sin(MOST_TURN * smoothRad))
  /** Whether a triangle left in a flat is a facet of the round beside it: all
   *  three corners on it, which turns over it — a flat's own triangle has two
   *  on the line the round leaves it by, where it faces all one way. */
  const isOver = (s: Surface, step: number, t: number): boolean => {
    if (!(step > 0)) return false
    const { most, spread, off } = turnOf(s, t)
    return off <= 2 * tol && most <= step && spread >= Math.max(most, 1e-3)
  }

  /** How far a face's surface stands off the middles of its facets, at the
   *  middling one. */
  const offMiddle = (f: number): number => {
    const s = faceSurfaces[f]
    const off = faceGroups[f].map((g) => surfaceDistance(s, ...middleOf(groups[g][0]))).sort((a, b) => a - b)
    return off[off.length >> 1]
  }
  const middleOf = (t: number): [number, number, number] => {
    const [a, b, c] = [3 * indices[3 * t], 3 * indices[3 * t + 1], 3 * indices[3 * t + 2]]
    return [(positions[a] + positions[b] + positions[c]) / 3, (positions[a + 1] + positions[b + 1] + positions[c + 1]) / 3, (positions[a + 2] + positions[b + 2] + positions[c + 2]) / 3]
  }

  /**
   * Whether the groups show a torus, not only lie on one. Any three circles
   * round one axis do, so a chamfer beside a cylinder does: it takes a fourth,
   * or that the torus runs on without a crease into what is beside it, as a
   * fillet does.
   */
  const showsTorus = (s: Extract<Surface, { kind: 'torus' }>, gs: readonly number[]): boolean => {
    const { cx, cy, cz, ax, ay, az, R, r } = s.torus
    const verts = verticesOf(gs)
    const round: number[] = []
    for (const v of verts) {
      const x = positions[3 * v] - cx, y = positions[3 * v + 1] - cy, z = positions[3 * v + 2] - cz
      const h = x * ax + y * ay + z * az
      round.push(Math.atan2(h, Math.hypot(x - h * ax, y - h * ay, z - h * az) - R))
    }
    round.sort((a, b) => a - b)
    const apart = Math.max((10 * tol) / r, 1e-3)
    let circles = 1
    for (let i = 1; i < round.length; i++) if (round[i] - round[i - 1] > apart) circles++
    if (circles > 1 && round[0] + 2 * Math.PI - round[round.length - 1] <= apart) circles--
    return circles >= 4 || (circles === 3 && runsOn(s, gs))
  }
  /** Whether a surface runs on into a group beside those on it with no crease:
   *  over the middle of their edge it faces as that group does. */
  const runsOn = (s: Surface, gs: readonly number[]): boolean => {
    const inside = new Set(gs)
    for (const g of gs) {
      for (const t of groups[g]) {
        for (let k = 0; k < 3; k++) {
          const o = across[3 * t + k]
          const h = o < 0 ? -1 : group[Math.floor(o / 3)]
          if (h < 0 || inside.has(h)) continue
          const a = 3 * indices[3 * t + k], b = 3 * indices[3 * t + ((k + 1) % 3)]
          const n = surfaceNormal(s, (positions[a] + positions[b]) / 2, (positions[a + 1] + positions[b + 1]) / 2, (positions[a + 2] + positions[b + 2]) / 2)
          const m = 3 * groups[h][0]
          if (n && Math.abs(n[0] * normals[m] + n[1] * normals[m + 1] + n[2] * normals[m + 2]) > TANGENT_COS) return true
        }
      }
    }
    return false
  }

  const assigned = new Int32Array(groupCount).fill(-1)
  const free = (g: number) => assigned[g] < 0

  /** The rounds through these groups that hold every vertex of them. A
   *  surface is fitted only on more vertices than it has degrees of freedom
   *  and then some — a cone's six fit any eight points of a cylinder within
   *  a hair — so a sample short of them is first widened over smooth edges,
   *  by groups of about its own size: a strip of a round by the next strips,
   *  not by the flat face it runs into or the small facets of a corner. */
  const roundsThrough = (sample: number[]): Surface[] => {
    const gs = [...sample]
    let verts = verticesOf(gs)
    let small = Infinity, big = 0
    for (const g of gs) {
      small = Math.min(small, groupArea[g])
      big = Math.max(big, groupArea[g])
    }
    // The nearest in size first: the strips beside a strip, before the largest
    // facets of the ball it ends at.
    const like = Math.log(small * big) / 2
    const beside = new Set<number>()
    const look = (g: number) => {
      for (const h of smoothNbrs[g]) if (!gs.includes(h) && free(h) && groupArea[h] <= 2 * big && groupArea[h] >= small / 4) beside.add(h)
    }
    gs.forEach(look)
    while (verts.length < MIN_SAMPLE_VERTICES && beside.size > 0) {
      let next = -1, far = Infinity
      for (const h of beside) {
        const off = Math.abs(Math.log(groupArea[h]) - like)
        if (off < far - 1e-6) [next, far] = [h, off]
      }
      beside.delete(next)
      gs.push(next)
      look(next)
      verts = verticesOf(gs)
    }
    const n = verts.length
    const tris = trianglesOf(gs)
    const out: Surface[] = []
    const axial = n >= 8 ? fitAxial(positions, indices, normals, tris, verts, tol) : null
    if (axial && (axial.kind === 'cylinder' || (n >= 10 && axial.kind === 'cone' && axial.cone.half < Math.PI / 2 - FLATTEST_CONE)) && holds(axial, gs)) out.push(axial)
    const sphere = n >= 7 ? fitSphere(positions, verts) : null
    if (sphere && sphere.r < 50 * diag) {
      const s: Surface = { kind: 'sphere', sphere }
      if (holds(s, gs)) out.push(s)
    }
    // A torus is sought only on a sample of a round's size: on a flat face's
    // many vertices the search costs much and finds nothing.
    if (n < 12 || n > MAX_TORUS_VERTICES) return out
    const torus = fitTorusPatch(positions, vertexNormals, verts)
    // A fillet's or a round's torus: its tube smaller than the part and than
    // its spine. A torus fatter than that, nearly flat underneath, passes a
    // flat face's few rim vertices as well as it passes the fillet's.
    if (torus && torus.kind === 'torus' && torus.torus.r < torus.torus.R && torus.torus.r < diag && holds(torus, gs)) out.push(torus)
    // A thread's flank, on its narrow strip of facets: seven figures, so
    // sought last, and kept only where it runs on (LEAST_FLANK).
    // Its strip has an edge of its own, which spares every sample inside a
    // freeform face the search.
    const helix = n >= MIN_SAMPLE_VERTICES && gs.some((g) => roughEdge[g]) ? fitHelicoid(positions, indices, normals, tris, verts) : null
    if (helix && isFlank(helix) && holds({ kind: 'helix', helix }, gs)) out.push({ kind: 'helix', helix })
    return out
  }

  /** Whether a fitted flank is one: some way off the axis, of some width —
   *  a narrow strip of a cylinder fits one at any angle — and rising by more
   *  a turn than it is high, or its turns would run into each other. */
  const isFlank = (h: Helicoid) => Math.abs(h.slope) < STEEPEST_FLANK && h.r0 > 0.05 * h.r1 && h.r1 < diag && h.r1 - h.r0 > Math.max(20 * tol, 0.01 * h.r1) && Math.abs(h.lead) < diag && Math.abs(h.lead) > 0.005 * h.r1 && Math.abs(h.slope) * (h.r1 - h.r0) < Math.abs(h.lead)

  /** Refit a surface of the same kind on more vertices, keeping it only while
   *  it still holds all of them. */
  const refit = (s: Surface, gs: number[]): Surface => {
    const verts = verticesOf(gs)
    let next: Surface | null = null
    if (s.kind === 'cylinder' || s.kind === 'cone') {
      const got = fitAxial(positions, indices, normals, trianglesOf(gs), verts, tol)
      next = got && got.kind === s.kind ? got : null
    } else if (s.kind === 'sphere') {
      const sp = fitSphere(positions, verts)
      next = sp ? { kind: 'sphere', sphere: sp } : null
    } else if (s.kind === 'torus') {
      const every = Math.ceil(verts.length / MAX_TORUS_VERTICES)
      next = { kind: 'torus', torus: refineTorusGeometric(positions, every === 1 ? verts : verts.filter((_, i) => i % every === 0), s.torus) }
    } else if (s.kind === 'helix') next = { kind: 'helix', helix: refitHelicoid(positions, verts, s.helix) }
    return next && maxDistance(next, positions, verts) <= tol ? next : s
  }

  /** A surface grown over smooth edges from the groups it was fitted on to
   *  every free one it holds, fitted again on what it took. */
  const grown = (from: Surface, sample: readonly number[]): { s: Surface; members: number[] } => {
    let s = from
    const members = [...sample]
    const inside = new Set(members)
    const side = sideOn(s, members[0])
    const widest = widestStep(s, sample)
    let queue = [...members]
    let nextRefit = members.length * 2
    let grownTo = 0
    for (;;) {
      if (queue.length === 0) {
        // A surface fitted on a few facets drifts off along the round: it is
        // fitted again on what it took and goes on from there.
        if (members.length === grownTo) break
        grownTo = members.length
        s = refit(s, members)
        queue = [...members]
      }
      const h = queue.shift()!
      for (const k of smoothNbrs[h]) {
        if (inside.has(k) || !free(k) || sideOn(s, k) !== side || stepOf(s, k) > widest) continue
        inside.add(k)
        members.push(k)
        queue.push(k)
        if (members.length >= nextRefit) {
          s = refit(s, members)
          nextRefit = members.length * 2
        }
      }
    }
    return { s, members }
  }

  // 2. Rounds, from the biggest group down.
  const faceSurfaces: Surface[] = []
  const faceGroups: number[][] = []
  const order = Array.from({ length: groupCount }, (_, g) => g).sort((a, b) => groupArea[b] - groupArea[a])
  /** The samples no round was found through: each comes up again from every
   *  group in it, and inside a freeform face nearly all are such. */
  const none = new Set<string>()
  for (const g of order) {
    if (!free(g)) continue
    const nbrs = [...smoothNbrs[g]].filter(free)
    let best: { surface: Surface; members: number[]; area: number; plain: boolean } | null = null
    if (nbrs.length > 0) {
      const samples: number[][] = []
      for (let i = 0; i < nbrs.length && samples.length < MAX_SAMPLES; i++) {
        for (let j = i + 1; j < nbrs.length && samples.length < MAX_SAMPLES; j++) samples.push([nbrs[i], g, nbrs[j]])
        for (const b of smoothNbrs[nbrs[i]]) {
          if (samples.length >= MAX_SAMPLES) break
          if (b !== g && free(b) && !smoothNbrs[g].has(b)) samples.push([g, nbrs[i], b])
        }
      }
      const tried = new Set<string>()
      for (const sample of samples) {
        const key = [...sample].sort((a, b) => a - b).join(',')
        if (tried.has(key) || none.has(key)) continue
        tried.add(key)
        let any = false
        if (best && sample.every((h) => best!.members.includes(h))) continue
        // Each round that holds the sample is grown over smooth edges to every
        // free group whose vertices lie on it; the one that grows furthest is
        // the face — a patch of a torus fits a cylinder too, but only the
        // torus runs on round the fillet. A simpler surface goes first and
        // keeps a tie.
        for (const surface of roundsThrough(sample)) {
          let { s, members } = grown(surface, sample)
          // The simplest surface that holds it all is the face's: a
          // cylinder's two rims lie on a ball as well.
          if (s.kind === 'sphere' || s.kind === 'torus') {
            const simpler = fitAxial(positions, indices, normals, trianglesOf(members), verticesOf(members), tol)
            if (simpler && !(simpler.kind === 'cone' && simpler.cone.half > Math.PI / 2 - FLATTEST_CONE) && holds(simpler, members)) ({ s, members } = grown(simpler, members))
            else if (s.kind === 'torus' && !showsTorus(s, members)) continue
          }
          if (s.kind === 'helix') {
            const helix = covering(s.helix, positions, verticesOf(members))
            if (helix.t1 - helix.t0 < LEAST_FLANK || !isFlank(helix)) continue
            s = { kind: 'helix', helix }
          }
          any = true
          let a = 0
          for (const h of members) a += groupArea[h]
          const plain = s.kind === 'cylinder' || s.kind === 'cone'
          const beats = !best ? 0 : plain === best.plain ? best.area * (1 + 1e-9) : plain ? best.area / MUCH_MORE : best.area * MUCH_MORE
          if (a > beats) best = { surface: s, members, area: a, plain }
        }
        if (!any) none.add(key)
      }
    }
    const id = faceSurfaces.length
    if (best) {
      faceSurfaces.push(best.surface)
      faceGroups.push(best.members)
      for (const h of best.members) assigned[h] = id
    } else {
      const plane = fitPlane(positions, verticesOf([g]))
      faceSurfaces.push(plane ? { kind: 'plane', plane } : { kind: 'freeform' })
      faceGroups.push([g])
      assigned[g] = id
    }
  }

  // A few facets of a narrow strip — a thread's flank, its root — lie on a
  // cone or a torus too, and one seeded there first took them: each round,
  // the largest first, takes back what lies closer to it from the smaller
  // faces beside it, and from a larger one what lies much closer. A facet
  // left flat by itself goes over as it would have while it was free.
  const sizeOf = (f: number) => faceGroups[f].reduce((a, g) => a + groupArea[g], 0)
  const size = faceSurfaces.map((_, f) => sizeOf(f))
  const rounds = faceSurfaces.flatMap((s, f) => (s.kind === 'plane' || s.kind === 'freeform' ? [] : [f])).sort((a, b) => size[b] - size[a])
  for (const f of rounds) {
    if (faceGroups[f].length === 0) continue
    let s = faceSurfaces[f]
    const side = sideOn(s, faceGroups[f][0])
    const widest = widestStep(s, faceGroups[f])
    let queue = [...faceGroups[f]]
    let grownTo = queue.length, nextRefit = 2 * queue.length
    let own = maxDistance(s, positions, verticesOf(queue))
    const again = () => {
      s = refit(s, faceGroups[f])
      own = maxDistance(s, positions, verticesOf(faceGroups[f]))
    }
    const goesOver = (h: number, from: number) => {
      const smaller = size[from] <= size[f]
      if (faceSurfaces[from].kind === 'plane') return smaller && faceGroups[from].length === 1
      const verts = verticesOf([h])
      return (smaller ? 2 : MUCH_CLOSER) * Math.max(own, maxDistance(s, positions, verts)) < maxDistance(faceSurfaces[from], positions, verts)
    }
    for (let i = 0; ; i++) {
      if (i === queue.length) {
        // Fitted again on all it took, it may reach further.
        if (faceGroups[f].length === grownTo) break
        grownTo = faceGroups[f].length
        again()
        queue = [...faceGroups[f]]
        i = 0
      }
      for (const h of smoothNbrs[queue[i]]) {
        const from = assigned[h]
        if (from === f || sideOn(s, h) !== side || stepOf(s, h) > widest || !goesOver(h, from)) continue
        faceGroups[from].splice(faceGroups[from].indexOf(h), 1)
        size[from] -= groupArea[h]
        size[f] += groupArea[h]
        assigned[h] = f
        faceGroups[f].push(h)
        queue.push(h)
        if (faceGroups[f].length >= nextRefit) {
          again()
          nextRefit = 2 * faceGroups[f].length
        }
      }
    }
    faceSurfaces[f] = s
  }

  // What is left beside a larger face, every corner on it and next to
  // nothing to it, is a sliver of it whose own normal says nothing — over a
  // sharp edge too, where it is smaller still. A flat cut along a round has
  // its corners on it as well: the round stands off its middle. Not so one
  // triangle next to nothing: at the tip of a thread's crest the mesh steps
  // along the end's circle, wider than along the crest, a few such in a row.
  const small = faceSurfaces.map((_, f) => f).filter((f) => faceGroups[f].length === 1).sort((a, b) => size[a] - size[b])
  const queue = [...small]
  for (let i = 0; i < queue.length; i++) {
    const f = queue[i]
    if (faceGroups[f].length !== 1) continue
    const g = faceGroups[f][0]
    const verts = cornersOf(g)
    const beside = new Set<number>()
    for (const t of groups[g]) for (let k = 0; k < 3; k++) if (across[3 * t + k] >= 0) beside.add(group[Math.floor(across[3 * t + k] / 3)])
    for (const h of beside) {
      if (h < 0 || h === g) continue
      const to = assigned[h], s = faceSurfaces[to]
      if (to === f || s.kind === 'freeform' || size[to] < (smoothNbrs[g].has(h) ? 20 : 500) * size[f] || maxDistance(s, positions, verts) > 2 * tol) continue
      const lies = groups[g].every((t) => {
        if (heightOf(t) <= 4 * tol) return true
        const n = surfaceNormal(s, ...middleOf(t))
        const tip = groups[g].length === 1 && size[to] >= 500 * size[f] && s.kind !== 'plane'
        if (!n || (!tip && surfaceDistance(s, ...middleOf(t)) > Math.max(2 * tol, OFF_MIDDLE * offMiddle(to)))) return false
        if (tip && Math.abs(n[0] * normals[3 * t] + n[1] * normals[3 * t + 1] + n[2] * normals[3 * t + 2]) < smoothCos) return false
        const m = surfaceNormal(s, ...middleOf(groups[h][0]))
        const facing = n[0] * normals[3 * t] + n[1] * normals[3 * t + 1] + n[2] * normals[3 * t + 2]
        const theirs = m ? m[0] * normals[3 * groups[h][0]] + m[1] * normals[3 * groups[h][0] + 1] + m[2] * normals[3 * groups[h][0] + 2] : 0
        return facing * theirs > 0
      })
      if (!lies) continue
      faceGroups[to].push(g)
      faceGroups[f] = []
      size[to] += size[f]
      assigned[g] = to
      // Those beside it may meet the larger face now.
      for (const n of smoothNbrs[g]) if (faceGroups[assigned[n]].length === 1 && size[assigned[n]] <= size[to] / 20) queue.push(assigned[n])
      break
    }
  }

  for (let f = 0; f < faceSurfaces.length; f++) {
    const s = faceSurfaces[f]
    if (s.kind !== 'helix' || faceGroups[f].length === 0) continue
    const helix = covering(s.helix, positions, verticesOf(faceGroups[f]))
    if (helix.t1 - helix.t0 < LEAST_FLANK || !isFlank(helix)) faceSurfaces[f] = { kind: 'freeform' }
  }

  // 3. Freeform: single-group flats with no sharp edge, joined smoothly to
  //    others like them.
  //    A flat face between two blends has only smooth edges too, and is many
  //    times larger than what is beside it.
  const steps = new Map<number, number>()
  const stepAt = (f: number) => {
    if (!steps.has(f)) steps.set(f, stepOver(faceSurfaces[f], trianglesOf(faceGroups[f])))
    return steps.get(f)!
  }
  const facets = faceSurfaces.map((s, f) => {
    if (faceGroups[f].length !== 1 || s.kind !== 'plane' || roughEdge[faceGroups[f][0]]) return false
    // Nor is a strip of a round beside it, kept from it by a small facet of
    // something else in its plane (see facetsOver).
    const g = faceGroups[f][0]
    if ([...smoothNbrs[g]].some((h) => isOver(faceSurfaces[assigned[h]], stepAt(assigned[h]), groups[g][0]))) return false
    const beside = [...smoothNbrs[faceGroups[f][0]]].map((g) => groupArea[g]).sort((a, b) => a - b)
    return groupArea[faceGroups[f][0]] <= FLAT_BESIDE * (beside[beside.length >> 1] ?? 0)
  })
  const facet = (f: number) => facets[f] && faceGroups[f].length === 1
  const merged = new Int32Array(faceSurfaces.length).fill(-1)
  for (let f = 0; f < faceSurfaces.length; f++) {
    if (!facet(f) || merged[f] >= 0) continue
    const run = [f]
    merged[f] = f
    for (let i = 0; i < run.length; i++) {
      for (const h of smoothNbrs[faceGroups[run[i]][0]]) {
        const other = assigned[h]
        if (merged[other] < 0 && facet(other)) {
          merged[other] = f
          run.push(other)
        }
      }
    }
    if (run.length < 3) {
      for (const r of run) merged[r] = -1
      merged[f] = -2
      continue
    }
    faceSurfaces[f] = { kind: 'freeform' }
    for (const r of run) {
      if (r === f) continue
      faceGroups[f].push(...faceGroups[r])
      faceGroups[r] = []
    }
  }

  // A round found in pieces, each fitted on a few facets of its own, is one
  // where one surface of its kind holds two that meet — or where the larger
  // one's own holds all of the smaller, whatever that was read as: the last
  // ring of a fillet is a cone by itself.
  for (const f of rounds) {
    for (let i = 0; i < faceGroups[f].length; i++) {
      for (const h of smoothNbrs[faceGroups[f][i]]) {
        const e = assigned[h]
        const s = faceSurfaces[f]
        const kind = faceSurfaces[e].kind
        if (e === f || s.kind === 'helix' || kind === 'plane' || kind === 'freeform' || kind === 'helix' || faceGroups[e].length === 0) continue
        const both = [...faceGroups[f], ...faceGroups[e]]
        if (kind !== s.kind) {
          if (sizeOf(e) > sizeOf(f) || !holds(s, both)) continue
          for (const g of faceGroups[e]) assigned[g] = f
          faceGroups[f] = both
          faceGroups[e] = []
          continue
        }
        const verts = verticesOf(both)
        if (maxDistance(s, positions, verticesOf(faceGroups[e])) > NEAR_ENOUGH * tol) continue
        const joint = refit(s, both)
        if (maxDistance(joint, positions, verts) > tol || !holds(joint, both)) continue
        faceSurfaces[f] = joint
        for (const g of faceGroups[e]) assigned[g] = f
        faceGroups[f] = both
        faceGroups[e] = []
      }
    }
  }

  // Faces next to each other on the same surface are one face: a round the
  // fit was seeded on twice, from either side of a group a flat took.
  const faceOfGroup = new Int32Array(groupCount).fill(-1)
  faceGroups.forEach((gs, f) => gs.forEach((g) => (faceOfGroup[g] = f)))
  const parent = faceGroups.map((_, f) => f)
  const root = (f: number): number => (parent[f] === f ? f : (parent[f] = root(parent[f])))
  for (let g = 0; g < groupCount; g++) {
    const f = root(faceOfGroup[g])
    for (const h of smoothNbrs[g]) {
      const e = root(faceOfGroup[h])
      if (e === f || faceSurfaces[f].kind === 'freeform') continue
      if (sameSurface(faceSurfaces[f], faceSurfaces[e], tol, diag)) parent[e] = f
    }
  }

  /**
   * A flat group can hold facets of two rounds: where one bends one way and
   * the next the other, the last facet of the first and the first of the
   * second lie in one plane; and a strip of a cylinder with the first small
   * facet of the ball it ends at. Each triangle of a flat face goes to the
   * round beside it that it is a facet of.
   */
  const facetsOver = (): void => {
    const steps = faces.map((face) => stepOver(face.surface, face.triangles))
    const lists = faces.map((face) => new Set(face.triangles))
    const changed = new Set<number>()
    for (const face of faces) {
      if (face.surface.kind !== 'plane') continue
      const queue = [...face.triangles]
      for (let i = 0; i < queue.length; i++) {
        const t = queue[i]
        if (faceOf[t] !== face.id) continue
        for (let k = 0; k < 3; k++) {
          const o = across[3 * t + k]
          const to = o < 0 ? -1 : faceOf[Math.floor(o / 3)]
          if (to < 0 || !isOver(faces[to].surface, steps[to], t)) continue
          faceOf[t] = to
          lists[face.id].delete(t)
          lists[to].add(t)
          changed.add(face.id).add(to)
          for (let j = 0; j < 3; j++) if (across[3 * t + j] >= 0) queue.push(Math.floor(across[3 * t + j] / 3))
          break
        }
      }
    }
    if (changed.size === 0) return
    const after = faces.flatMap((face): FoundFace[] => {
      if (!changed.has(face.id)) return [face]
      return piecesOf(across, lists[face.id]).map((piece) => {
        const triangles = Uint32Array.from(piece).sort()
        return { ...face, triangles, area: piece.reduce((a, t) => a + area[t], 0), error: maxDistance(face.surface, positions, cornersIn(piece)) }
      })
    })
    renumbered(after)
  }
  /** The faces as they are now, largest first. */
  const renumbered = (after: FoundFace[]): void => {
    after.sort((a, b) => b.area - a.area)
    after.forEach((face, id) => {
      face.id = id
      for (const t of face.triangles) faceOf[t] = id
    })
    faces = after
  }
  /**
   * The pieces of a round such a flat lay between, now that they meet: one
   * face where the larger one's surface holds the smaller one too.
   */
  const joinedAgain = (): void => {
    const into = faces.map((_, f) => f)
    const root = (f: number): number => (into[f] === f ? f : (into[f] = root(into[f])))
    const isRound = (s: Surface) => s.kind !== 'plane' && s.kind !== 'freeform' && s.kind !== 'helix'
    for (const face of faces) {
      if (!isRound(face.surface)) continue
      const tried = new Set([face.id])
      const queue = [...face.triangles]
      for (let i = 0; i < queue.length; i++) {
        for (let k = 0; k < 3; k++) {
          const o = across[3 * queue[i] + k]
          const e = o < 0 ? -1 : faceOf[Math.floor(o / 3)]
          if (e < 0 || tried.has(e)) continue
          tried.add(e)
          const other = faces[e]
          if (e < face.id || root(e) !== e || other.surface.kind !== face.surface.kind) continue
          const turns = other.triangles.reduce((most, t) => Math.max(most, turnOf(face.surface, t).most), 0)
          if (turns > Math.sin(MOST_TURN * smoothRad) || maxDistance(face.surface, positions, cornersIn(other.triangles)) > 2 * tol) continue
          into[e] = root(face.id)
          for (const t of other.triangles) queue.push(t)
        }
      }
    }
    if (into.every((to, f) => to === f)) return
    const lists = faces.map(() => [] as number[])
    for (const face of faces) for (const t of face.triangles) lists[root(face.id)].push(t)
    renumbered(
      faces
        .filter((face) => root(face.id) === face.id)
        .map((face) => {
          const triangles = Uint32Array.from(lists[face.id]).sort()
          return { ...face, triangles, area: triangles.reduce((a, t) => a + area[t], 0), error: maxDistance(face.surface, positions, cornersIn(triangles)) }
        }),
    )
  }
  const cornersIn = (tris: ArrayLike<number>): number[] => Array.from(tris).flatMap((t) => [indices[3 * t], indices[3 * t + 1], indices[3 * t + 2]])
  // The faces, largest first.
  const byRoot = new Map<number, number[]>()
  for (let f = 0; f < faceGroups.length; f++) {
    if (faceGroups[f].length === 0) continue
    const r = root(f)
    const list = byRoot.get(r) ?? []
    list.push(...faceGroups[f])
    byRoot.set(r, list)
  }
  const drafts = [...byRoot.entries()].map(([r, gs]) => {
    let a = 0
    for (const g of gs) a += groupArea[g]
    return { surface: faceSurfaces[r], gs, area: a }
  })
  drafts.sort((a, b) => b.area - a.area)
  const faceOf = new Int32Array(triangleCount).fill(-1)
  let faces: FoundFace[] = drafts.map((d, id) => {
    const tris = Uint32Array.from(trianglesOf(d.gs)).sort()
    for (const t of tris) faceOf[t] = id
    const verts = verticesOf(d.gs)
    const surface: Surface = d.surface.kind === 'helix' ? { kind: 'helix', helix: covering(d.surface.helix, positions, verts) } : d.surface
    const error = surface.kind === 'freeform' ? 0 : maxDistance(surface, positions, verts)
    return { id, surface, triangles: tris, area: d.area, error }
  })

  facetsOver()
  joinedAgain()

  // A degenerate triangle goes to the face of a neighbour, where it has one.
  for (let pass = 0; pass < 3; pass++) {
    for (let t = 0; t < triangleCount; t++) {
      if (faceOf[t] >= 0) continue
      for (let k = 0; k < 3; k++) {
        const o = across[3 * t + k]
        if (o >= 0 && faceOf[Math.floor(o / 3)] >= 0) {
          faceOf[t] = faceOf[Math.floor(o / 3)]
          break
        }
      }
    }
  }

  return { faceOf, faces: wholeFreeform(positions, indices, across, dihedral, faceOf, faces), tolerance: tol, smoothDeg, triangleCount }
}
