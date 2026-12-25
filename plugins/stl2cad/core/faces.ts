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

import { dihedralAngles, triangleAdjacency, triangleNormals } from '../../../src/core/geometry/triangleAdjacency'
import { wholeFreeform } from './freeform'
import type { Helicoid } from './helicoid'
import { covering, fitHelicoid, refitHelicoid } from './helicoid'
import { SURFACE_KINDS, surfaceNormal, fitAxial, fitPlane, fitSphere, fitTorusPatch, maxDistance, sameSurface, surfaceDistance, type Surface, type SurfaceKind } from './surfaces'

export interface FindFacesOptions {
  /** How far a vertex may lie off its face's surface, in mm. By default a
   *  fifty-thousandth of the mesh's size, which an STL written in single
   *  precision keeps well inside. */
  tolerance?: number
  /** The sharpest edge, in degrees, still taken as running smoothly from one
   *  facet of a round to the next. A round cut more coarsely than this comes
   *  out as flat faces. */
  smoothDeg?: number
}

export const DEFAULT_SMOOTH_DEG = 40
/** The tolerance as a share of the mesh's diagonal. */
export const TOLERANCE_SHARE = 2e-5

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
/** How far a facet of a thread's flank may turn from the flank's own normal
 *  at its middle, as a cosine: a strip's facets turn with it. */
const FLANK_COS = 0.95
/** How much closer to a small round than to the larger face that has it a
 *  group must lie to go over to the small one: a cylinder's exact vertices
 *  against a torus that only passes near enough. */
const MUCH_CLOSER = 20
/** How many times further than a cylinder's or a cone's the chords of a ball
 *  through the same vertices may stand off it. */
const COARSER = 10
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
  const tol = opts.tolerance ?? Math.max(diag * TOLERANCE_SHARE, 1e-6)
  const smoothDeg = opts.smoothDeg ?? DEFAULT_SMOOTH_DEG
  const smoothRad = (smoothDeg * Math.PI) / 180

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

  // 1. Flat groups.
  const group = new Int32Array(triangleCount).fill(-1)
  const groups: number[][] = []
  const stack: number[] = []
  for (let seed = 0; seed < triangleCount; seed++) {
    if (!good[seed] || group[seed] >= 0) continue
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
        if (nx * normals[3 * u] + ny * normals[3 * u + 1] + nz * normals[3 * u + 2] < FLAT_COS) continue
        let on = true
        for (let c = 0; c < 3 && on; c++) {
          const q = 3 * indices[3 * u + c]
          on = Math.abs(nx * positions[q] + ny * positions[q + 1] + nz * positions[q + 2] - d) <= tol
        }
        if (!on) continue
        group[u] = id
        members.push(u)
        stack.push(u)
      }
    }
  }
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
    if (Math.abs(dihedral[s]) < smoothRad) smoothNbrs[g].add(h)
    else roughEdge[g] = 1
  }

  const verticesOf = (gs: Iterable<number>): Uint32Array => {
    const seen = new Set<number>()
    for (const g of gs) for (const t of groups[g]) for (let c = 0; c < 3; c++) seen.add(indices[3 * t + c])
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
   * Whether a group lies on a surface: its vertices within the tolerance,
   * and its facets as the surface's own facets lie. A big flat face carries
   * vertices only round its edge, and a surface far from flat can pass
   * through every one of them; it cannot also face the way the flat does. A
   * facet of a cylinder runs along its axis and one of a cone along a line
   * through its apex, so each faces square to the axis or at the cone's
   * angle to it. (A torus flat enough to pass a flat face's rim is no
   * fillet's: see roundsThrough.)
   */
  const groupOn = (s: Surface, g: number): boolean => {
    if (s.kind === 'cylinder' || s.kind === 'cone') {
      const [ax, ay, az] = s.kind === 'cylinder' ? [s.cylinder.ax, s.cylinder.ay, s.cylinder.az] : s.cone.axis
      const want = s.kind === 'cylinder' ? 0 : Math.sin(s.cone.half)
      const slack = groups[g].length <= 2 ? LEAN_SLACK : FACET_SLACK
      for (const t of groups[g]) {
        const along = Math.abs(normals[3 * t] * ax + normals[3 * t + 1] * ay + normals[3 * t + 2] * az)
        if (Math.abs(along - want) > slack) return false
      }
    }
    if (maxDistance(s, positions, verticesOf([g])) > tol) return false
    if (s.kind !== 'helix') return true
    for (const t of groups[g]) {
      const mid = [0, 1, 2].map((k) => (positions[3 * indices[3 * t] + k] + positions[3 * indices[3 * t + 1] + k] + positions[3 * indices[3 * t + 2] + k]) / 3)
      const n = surfaceNormal(s, mid[0], mid[1], mid[2])!
      if (Math.abs(n[0] * normals[3 * t] + n[1] * normals[3 * t + 1] + n[2] * normals[3 * t + 2]) < FLANK_COS) return false
    }
    return true
  }

  const middleOf = (t: number): [number, number, number] => {
    const [a, b, c] = [3 * indices[3 * t], 3 * indices[3 * t + 1], 3 * indices[3 * t + 2]]
    return [(positions[a] + positions[b] + positions[c]) / 3, (positions[a + 1] + positions[b + 1] + positions[c + 1]) / 3, (positions[a + 2] + positions[b + 2] + positions[c + 2]) / 3]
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
    for (let i = 0; verts.length < MIN_SAMPLE_VERTICES && i < gs.length; i++) {
      for (const h of smoothNbrs[gs[i]]) {
        if (gs.includes(h) || !free(h) || groupArea[h] > 2 * big || groupArea[h] < small / 4) continue
        gs.push(h)
        verts = verticesOf(gs)
        if (verts.length >= MIN_SAMPLE_VERTICES) break
      }
    }
    const n = verts.length
    const tris = trianglesOf(gs)
    const out: Surface[] = []
    const axial = n >= 8 ? fitAxial(positions, indices, normals, tris, verts, tol) : null
    const holds = (s: Surface) => gs.every((g) => groupOn(s, g))
    if (axial && (axial.kind === 'cylinder' || n >= 10) && holds(axial)) out.push(axial)
    const sphere = n >= 7 ? fitSphere(positions, verts) : null
    if (sphere && sphere.r < 50 * diag) {
      const s: Surface = { kind: 'sphere', sphere }
      // A thin bore has its vertices on two circles, and so on a ball too,
      // from which its facets stand off by far more than from the cylinder:
      // no export cuts one face so much coarser than it needs.
      const bulge = (r: Surface) => tris.reduce((most, t) => Math.max(most, surfaceDistance(r, ...middleOf(t))), 0)
      if (holds(s) && !(out.length > 0 && bulge(s) > COARSER * Math.max(bulge(out[0]), tol))) out.push(s)
    }
    // A torus is sought only on a sample of a round's size: on a flat face's
    // many vertices the search costs much and finds nothing.
    if (n < 12 || n > MAX_TORUS_VERTICES) return out
    const torus = fitTorusPatch(positions, vertexNormals, verts)
    // A fillet's or a round's torus: its tube smaller than the part and than
    // its spine. A torus fatter than that, nearly flat underneath, passes a
    // flat face's few rim vertices as well as it passes the fillet's.
    if (torus && torus.kind === 'torus' && torus.torus.r < torus.torus.R && torus.torus.r < diag && holds(torus)) out.push(torus)
    // A thread's flank, on its narrow strip of facets: seven figures, so
    // sought last, and kept only where it runs on (LEAST_FLANK).
    // Its strip has an edge of its own, which spares every sample inside a
    // freeform face the search.
    const helix = n >= MIN_SAMPLE_VERTICES && gs.some((g) => roughEdge[g]) ? fitHelicoid(positions, indices, normals, tris, verts) : null
    if (helix && isFlank(helix) && holds({ kind: 'helix', helix })) out.push({ kind: 'helix', helix })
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
    } else if (s.kind === 'helix') next = { kind: 'helix', helix: refitHelicoid(positions, verts, s.helix) }
    return next && maxDistance(next, positions, verts) <= tol ? next : s
  }

  // 2. Rounds, from the biggest group down.
  const faceSurfaces: Surface[] = []
  const faceGroups: number[][] = []
  const order = Array.from({ length: groupCount }, (_, g) => g).sort((a, b) => groupArea[b] - groupArea[a])
  for (const g of order) {
    if (!free(g)) continue
    const nbrs = [...smoothNbrs[g]].filter(free)
    let best: { surface: Surface; members: number[]; area: number } | null = null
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
        if (tried.has(key)) continue
        tried.add(key)
        if (best && sample.every((h) => best!.members.includes(h))) continue
        // Each round that holds the sample is grown over smooth edges to every
        // free group whose vertices lie on it; the one that grows furthest is
        // the face — a patch of a torus fits a cylinder too, but only the
        // torus runs on round the fillet. A simpler surface goes first and
        // keeps a tie.
        for (const surface of roundsThrough(sample)) {
          let s = surface
          const members = [...sample]
          const inside = new Set(members)
          let queue = [...members]
          let nextRefit = members.length * 2
          let grownTo = members.length
          for (;;) {
            if (queue.length === 0) {
              // A flank fitted on a few facets drifts off along the turns:
              // it is fitted again on what it took and goes on from there.
              if (s.kind !== 'helix' || members.length === grownTo) break
              grownTo = members.length
              s = refit(s, members)
              queue = [...members]
            }
            const h = queue.shift()!
            for (const k of smoothNbrs[h]) {
              if (inside.has(k) || !free(k)) continue
              if (!groupOn(s, k)) continue
              inside.add(k)
              members.push(k)
              queue.push(k)
              if (members.length >= nextRefit) {
                s = refit(s, members)
                nextRefit = members.length * 2
              }
            }
          }
          if (s.kind === 'helix') {
            const helix = covering(s.helix, positions, verticesOf(members))
            if (helix.t1 - helix.t0 < LEAST_FLANK || !isFlank(helix)) continue
            s = { kind: 'helix', helix }
          }
          let a = 0
          for (const h of members) a += groupArea[h]
          if (!best || a > best.area * (1 + 1e-9)) best = { surface: s, members, area: a }
        }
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
        if (from === f || !groupOn(s, h) || !goesOver(h, from)) continue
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

  // What is left beside a round of a facet or two, every corner on it, is a
  // sliver of it whose own normal says nothing — over a sharp edge too,
  // where it is next to nothing beside the round.
  for (let f = 0; f < faceSurfaces.length; f++) {
    if (faceGroups[f].length !== 1 || groups[faceGroups[f][0]].length > 2) continue
    const g = faceGroups[f][0]
    const verts = verticesOf([g])
    const beside = new Set<number>()
    for (const t of groups[g]) for (let k = 0; k < 3; k++) if (across[3 * t + k] >= 0) beside.add(group[Math.floor(across[3 * t + k] / 3)])
    for (const h of beside) {
      if (h < 0 || h === g) continue
      const to = assigned[h]
      const least = smoothNbrs[g].has(h) ? 20 : 500
      if (faceSurfaces[to].kind === 'plane' || faceSurfaces[to].kind === 'freeform' || size[to] < least * size[f] || maxDistance(faceSurfaces[to], positions, verts) > tol) continue
      faceGroups[to].push(g)
      faceGroups[f] = []
      assigned[g] = to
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
  const facet = (f: number) => faceGroups[f].length === 1 && faceSurfaces[f].kind === 'plane' && !roughEdge[faceGroups[f][0]]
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
  const faces: FoundFace[] = drafts.map((d, id) => {
    const tris = Uint32Array.from(trianglesOf(d.gs)).sort()
    for (const t of tris) faceOf[t] = id
    const verts = verticesOf(d.gs)
    const surface: Surface = d.surface.kind === 'helix' ? { kind: 'helix', helix: covering(d.surface.helix, positions, verts) } : d.surface
    const error = surface.kind === 'freeform' ? 0 : maxDistance(surface, positions, verts)
    return { id, surface, triangles: tris, area: d.area, error }
  })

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
