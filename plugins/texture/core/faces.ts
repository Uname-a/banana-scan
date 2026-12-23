// SPDX-License-Identifier: AGPL-3.0-only
// T38: the part split into the faces a person would name — the flat top,
// the round of the handle, the bore — each with what surface it is and the
// numbers that surface is fitted with.
//
// Faces are bounded by creases first: the triangles are joined across every
// edge whose two sides turn less than the crease angle (the same 30° the
// viewer's sharp edges split at, geometry/crease), so a CAD part falls into
// its faces at once and a coarse cylinder's facets, a few degrees apart, stay
// one face. A patch is then fitted as a plane, a sphere, a cylinder and a
// cone (the app's own fits, core/fit) and takes the simplest that lies
// within the tolerance. A patch no surface holds is a scan's: faces running
// into each other over fillets with no crease between them. It is cut by
// the scan's planar regions and the curved runs their strips join into
// (fit/segment, segmentPlanes and its runs) — each run one round surface,
// each region alone a flat — and what neither claims, the fillets between,
// becomes freeform faces of its own.

import type { MeshGraph, Vec3 } from '../../../src/core/types'
import { triangleAdjacency } from '../../../src/core/geometry/triangleAdjacency'
import { findRoot } from '../../../src/core/geometry/unionFind'
import { localNoise } from '../../../src/core/geometry/scanQa'
import { axisFromNormals, fitCylinderOnAxis, refineCylinderGeometric, cylinderResidual } from '../../../src/core/fit/cylinder'
import { coneAxisFromNormals, fitConeOnAxis, fitConeClipped } from '../../../src/core/fit/cone'
import { fitSphereClipped } from '../../../src/core/fit/sphere'
import { fitPlaneTLS, planeResidual } from '../../../src/core/fit/plane'
import { rmsOver } from '../../../src/core/fit/linalg'
import { segmentPlanes, type Segmentation } from '../../../src/core/fit/segment'
import { CREASE_ANGLE_DEG } from '../../../src/core/geometry/crease'
import { edgeSpacing, sortedSet, triangleFrames, unit3 } from './smartMesh'

const DEG = Math.PI / 180

/** What surface a face is. */
export type FaceKind = 'plane' | 'cylinder' | 'cone' | 'sphere' | 'freeform'

/** A face's fitted surface. `inward`: the surface's normals point at its
 *  axis or centre — a bore, a dish — rather than away. */
export type FaceShape =
  | { kind: 'plane'; point: Vec3; normal: Vec3 }
  | { kind: 'cylinder'; point: Vec3; axis: Vec3; radius: number; inward: boolean; arcDeg: number }
  | { kind: 'cone'; point: Vec3; axis: Vec3; radius: number; halfAngleDeg: number; inward: boolean; arcDeg: number }
  | { kind: 'sphere'; center: Vec3; radius: number; inward: boolean }
  | { kind: 'freeform' }

export interface Face {
  id: number
  kind: FaceKind
  shape: FaceShape
  /** Its triangles, and their corners, sorted. A vertex on the crease
   *  between two faces is in both. */
  triangles: Uint32Array
  vertices: Uint32Array
  /** mm². */
  area: number
  /** RMS of its points off the fitted surface, mm; for a freeform face, off
   *  its best plane. */
  sigma: number
  centroid: Vec3
  /** Its triangles' normals, averaged by area: out of the part, and for a
   *  plane its normal. */
  normal: Vec3
  /** The faces across its edges: how many triangle edges they share, and
   *  whether the edge between is convex (an outside corner) or concave. */
  neighbours: { id: number; edges: number; convex: boolean }[]
}

export interface FaceSet {
  /** The largest first; face k has id k. */
  faces: Face[]
  /** Per triangle, its face. */
  faceOfTriangle: Int32Array
  /** Per vertex, the face of the largest triangle round it. */
  faceOfVertex: Int32Array
  /** The scan's scatter the fits were held to (geometry/scanQa localNoise),
   *  and its median edge, mm. */
  noise: number
  spacing: number
}

export interface FaceOptions {
  /** From what dihedral an edge bounds a face, degrees. */
  creaseDeg?: number
}

/** How far a face's points may lie off the surface it is taken for, RMS: at
 *  least this, mm — float rounding and a fine CAD facet's chord… */
const FIT_TOL = 0.05
/** …and at least this many times the scan's scatter… */
const FIT_NOISE = 3
/** …and on a round face, this share of its radius: a CAD export's facets
 *  stand off the true round by r·(1 − cos(π/segments)), 0.9 % of it at 24
 *  segments, and their RMS is a third of that; a scan meshed on a grid
 *  cuts a small bore's round in steps of a cell, 1 % of a 4 mm radius at a
 *  0.5 mm cell. */
const FIT_SHARE = 0.015
/** A cone nearly a cylinder is a cylinder: a taper under this, degrees, the
 *  cone has bought nothing. */
const CONE_LEAST_DEG = 0.5
/** And a cone is taken over a cylinder that also fits only when it lies
 *  this much nearer to the points. */
const CONE_OVER_CYLINDER = 0.5
/** A round face larger than this many times the part is a flat to anyone. */
const ROUND_MAX_OF_DIAG = 5
/** A round fit is the face's surface only when its plane lies this many
 *  times further from the points: a flat whose rim rounds over into the
 *  next face, as a scan's do, fits a wide shallow cylinder a little better
 *  than a plane, and is not a cylinder for it. */
const ROUND_OVER_FLAT = 3
/** A patch of fewer triangles than this is a scan's spike or a sliver, and
 *  goes into the face it shares most edges with. */
const PATCH_LEAST = 4
/** A patch no surface holds is cut by the scan's regions only from this
 *  size on, as a share of the part's diagonal squared: below it, it is a
 *  fillet or a facet already. */
const CUT_LEAST = 0.03
/** Neighbouring faces are tried as one round surface this many times at
 *  most, so a part of thousands of facets costs a bounded time. */
const JOIN_TRIES = 200
/** A flat this large a share of the part is a face of its own, never a
 *  strip of a round one. */
const JOIN_FLAT_SHARE = 0.03
/** Points a fit is made from, at most: an even share of the face's; fewer
 *  when two faces are only being tried as one. */
const FIT_SAMPLE = 3000
const QUICK_SAMPLE = 600
/** Steps round the axis a round face's reach is read in. */
const ARC_BINS = 36

/** The part's faces — see the top of the file. */
export function findFaces(g: MeshGraph, options: FaceOptions = {}): FaceSet {
  const creaseCos = Math.cos((options.creaseDeg ?? CREASE_ANGLE_DEG) * DEG)
  const tn = g.triangleCount
  const { normals: tN, areas: tA } = triangleFrames(g)
  const adj = triangleAdjacency(g.positions, g.indices)
  const noise = localNoise(g, 2000).median
  const spacing = edgeSpacing(g)

  // Patches: triangles joined across every edge that is not a crease.
  const parent = new Int32Array(tn)
  for (let t = 0; t < tn; t++) parent[t] = t
  for (let s = 0; s < adj.across.length; s++) {
    const o = adj.across[s]
    if (o < s) continue
    const a = (s / 3) | 0, b = (o / 3) | 0
    if (tN[a * 3] * tN[b * 3] + tN[a * 3 + 1] * tN[b * 3 + 1] + tN[a * 3 + 2] * tN[b * 3 + 2] < creaseCos) continue
    const ra = findRoot(parent, a), rb = findRoot(parent, b)
    if (ra !== rb) parent[ra] = rb
  }
  let label = labelsOf(parent)
  label = mergeSmall(label, adj.across, tA, PATCH_LEAST)

  // Each patch fitted; those no surface holds cut by the scan's regions.
  const groups = groupsOf(label)
  const fitter = new Fitter(g, tN, tA, noise)
  let seg: { s: Segmentation; group: Int32Array } | null = null
  const out: { tris: Uint32Array; fit: Fitted }[] = []
  for (const tris of groups) {
    const fit = fitter.fit(tris)
    if (fit.shape.kind !== 'freeform') {
      out.push({ tris, fit })
      continue
    }
    if (fit.area < (CUT_LEAST * g.bboxDiag) ** 2) {
      out.push({ tris, fit })
      continue
    }
    seg ??= segmentation(g, noise)
    const parts = cutBySegments(g, tris, seg.group, adj.across, tA)
    if (parts.length <= 1) out.push({ tris, fit })
    else for (const p of parts) out.push({ tris: p, fit: fitter.fit(p) })
  }
  joinRounds(out, fitter, adj.across, tn)

  out.sort((a, b) => b.fit.area - a.fit.area)
  const faceOfTriangle = new Int32Array(tn).fill(-1)
  out.forEach((f, k) => {
    for (const t of f.tris) faceOfTriangle[t] = k
  })
  const faceOfVertex = new Int32Array(g.vertexCount).fill(-1)
  const best = new Float32Array(g.vertexCount)
  for (let t = 0; t < tn; t++)
    for (let c = 0; c < 3; c++) {
      const v = g.indices[t * 3 + c]
      if (tA[t] > best[v] || faceOfVertex[v] < 0) {
        best[v] = tA[t]
        faceOfVertex[v] = faceOfTriangle[t]
      }
    }

  // Neighbours across the edges, and whether each edge is an outside
  // corner: the far triangle's free corner lies behind the near one's plane.
  const meets = new Map<number, { edges: number; convex: number }>()
  const nf = out.length
  for (let s = 0; s < adj.across.length; s++) {
    const o = adj.across[s]
    if (o < 0) continue
    const a = (s / 3) | 0, b = (o / 3) | 0
    const fa = faceOfTriangle[a], fb = faceOfTriangle[b]
    if (fa === fb) continue
    const free = g.indices[b * 3 + ((o % 3) + 2) % 3]
    const e = g.indices[s] * 3, q = free * 3, p = g.positions
    const side = tN[a * 3] * (p[q] - p[e]) + tN[a * 3 + 1] * (p[q + 1] - p[e + 1]) + tN[a * 3 + 2] * (p[q + 2] - p[e + 2])
    const key = fa * nf + fb
    const m = meets.get(key) ?? { edges: 0, convex: 0 }
    m.edges++
    if (side < 0) m.convex++
    meets.set(key, m)
  }
  const faces: Face[] = out.map((f, k) => {
    const vs: number[] = []
    for (const t of f.tris) vs.push(g.indices[t * 3], g.indices[t * 3 + 1], g.indices[t * 3 + 2])
    return {
      id: k,
      kind: f.fit.shape.kind,
      shape: f.fit.shape,
      triangles: f.tris,
      vertices: sortedSet(vs),
      area: f.fit.area,
      sigma: f.fit.sigma,
      centroid: f.fit.centroid,
      normal: f.fit.normal,
      neighbours: [],
    }
  })
  for (const [key, m] of meets) {
    const a = Math.floor(key / nf), b = key - a * nf
    faces[a].neighbours.push({ id: b, edges: m.edges, convex: m.convex * 2 >= m.edges })
  }
  for (const f of faces) f.neighbours.sort((x, y) => y.edges - x.edges)
  return { faces, faceOfTriangle, faceOfVertex, noise, spacing }
}

/**
 * Neighbouring faces joined while together they are one round surface: the
 * strips a crease-bounded split leaves of a coarsely meshed bore or a
 * scanned round, each too narrow to show its curve, are one cylinder, cone
 * or sphere when fitted together (a cone is let take in too much: the
 * chamfered rim all round a plate reads as one). The largest face first takes in its
 * neighbours, one at a time, while the union still fits; a large flat never
 * joins, nor a pair whose union is no round surface.
 */
function joinRounds(out: { tris: Uint32Array; fit: Fitted }[], fitter: Fitter, across: Int32Array, tn: number): void {
  const owner = new Int32Array(tn).fill(-1)
  out.forEach((f, k) => {
    for (const t of f.tris) owner[t] = k
  })
  let total = 0
  for (const f of out) total += f.fit.area
  const flatBig = (k: number) => out[k].fit.shape.kind === 'plane' && out[k].fit.area >= JOIN_FLAT_SHARE * total
  const alive = new Uint8Array(out.length).fill(1)
  const neighboursOf = (k: number): number[] => {
    const seen = new Set<number>()
    for (const t of out[k].tris)
      for (let c = 0; c < 3; c++) {
        const o = across[t * 3 + c]
        if (o < 0) continue
        const j = owner[(o / 3) | 0]
        if (j !== k && j >= 0) seen.add(j)
      }
    return [...seen]
  }
  const failed = new Set<number>()
  const grown = new Set<number>()
  let tries = 0
  const order = out.map((_, k) => k).sort((a, b) => out[b].fit.area - out[a].fit.area)
  for (const k of order) {
    if (!alive[k] || flatBig(k)) continue
    for (;;) {
      const next = neighboursOf(k)
        .filter((j) => alive[j] && !flatBig(j) && !failed.has(Math.min(j, k) * out.length + Math.max(j, k)))
        .sort((a, b) => out[b].fit.area - out[a].fit.area)
      if (!next.length || tries >= JOIN_TRIES) break
      let joined = false
      for (const j of next) {
        if (tries >= JOIN_TRIES) break
        tries++
        const tris = new Uint32Array(out[k].tris.length + out[j].tris.length)
        tris.set(out[k].tris)
        tris.set(out[j].tris, out[k].tris.length)
        const fit = fitter.fit(tris, true)
        // A cone takes in too much — a plate's chamfered rim all round reads
        // as one — so strips join only as a cylinder or a sphere.
        const kind = fit.shape.kind
        if (kind !== 'cylinder' && kind !== 'sphere') {
          failed.add(Math.min(j, k) * out.length + Math.max(j, k))
          continue
        }
        out[k] = { tris, fit }
        for (const t of out[j].tris) owner[t] = k
        alive[j] = 0
        grown.add(k)
        joined = true
        break
      }
      if (!joined) break
    }
  }
  for (const k of grown) if (alive[k]) out[k] = { tris: out[k].tris, fit: fitter.fit(out[k].tris) }
  let w = 0
  for (let k = 0; k < out.length; k++) if (alive[k]) out[w++] = out[k]
  out.length = w
}

/** Per member of a union-find, its set's number, counted from 0. */
function labelsOf(parent: Int32Array): Int32Array {
  const label = new Int32Array(parent.length).fill(-1)
  const id = new Int32Array(parent.length).fill(-1)
  let next = 0
  for (let t = 0; t < parent.length; t++) {
    const r = findRoot(parent, t)
    if (id[r] < 0) id[r] = next++
    label[t] = id[r]
  }
  return label
}

/** The triangles of each label, in label order. */
function groupsOf(label: Int32Array): Uint32Array[] {
  let n = 0
  for (let t = 0; t < label.length; t++) n = Math.max(n, label[t] + 1)
  const count = new Uint32Array(n + 1)
  for (let t = 0; t < label.length; t++) if (label[t] >= 0) count[label[t] + 1]++
  for (let k = 0; k < n; k++) count[k + 1] += count[k]
  const flat = new Uint32Array(count[n])
  const at = count.slice(0, n)
  for (let t = 0; t < label.length; t++) if (label[t] >= 0) flat[at[label[t]]++] = t
  const out: Uint32Array[] = []
  for (let k = 0; k < n; k++) if (count[k + 1] > count[k]) out.push(flat.subarray(count[k], count[k + 1]))
  return out
}

/** Labels of fewer than `least` triangles given to the label they share most
 *  edges with, round after round until none is left that has a neighbour. */
function mergeSmall(label: Int32Array, across: Int32Array, areas: Float32Array, least: number): Int32Array {
  for (let round = 0; round < 8; round++) {
    let n = 0
    for (let t = 0; t < label.length; t++) n = Math.max(n, label[t] + 1)
    const size = new Uint32Array(n)
    for (let t = 0; t < label.length; t++) size[label[t]]++
    const votes = new Map<number, Map<number, number>>()
    for (let s = 0; s < across.length; s++) {
      const o = across[s]
      if (o < 0) continue
      const a = label[(s / 3) | 0], b = label[(o / 3) | 0]
      if (a === b || size[a] >= least) continue
      let m = votes.get(a)
      if (!m) votes.set(a, (m = new Map()))
      m.set(b, (m.get(b) ?? 0) + areas[(o / 3) | 0] + 1e-9)
    }
    if (!votes.size) break
    const into = new Int32Array(n)
    for (let k = 0; k < n; k++) into[k] = k
    for (const [a, m] of votes) {
      let bestB = -1, bestW = -1
      for (const [b, w] of m) if (w > bestW && !(size[b] < least && b < a)) {
        bestW = w
        bestB = b
      }
      if (bestB >= 0) into[a] = bestB
    }
    // Chains of small labels into each other settle on where they end.
    const root = (k: number) => {
      let guard = 0
      while (into[k] !== k && guard++ < n) k = into[k]
      return k
    }
    const parent = new Int32Array(label.length)
    for (let t = 0; t < label.length; t++) parent[t] = root(label[t])
    const renumber = new Int32Array(n).fill(-1)
    let next = 0
    for (let t = 0; t < label.length; t++) {
      const r = parent[t]
      if (renumber[r] < 0) renumber[r] = next++
      label[t] = renumber[r]
    }
  }
  return label
}

/** The scan's planar regions and runs, and per vertex the one it is in: a
 *  run's number, or a region alone's after the runs; −1 for neither. */
function segmentation(g: MeshGraph, noise: number): { s: Segmentation; group: Int32Array } {
  const s = segmentPlanes(g, { minArea: (0.01 * g.bboxDiag) ** 2, maxRms: Math.max(FIT_TOL, FIT_NOISE * noise), maxDeg: 15 })
  const group = new Int32Array(g.vertexCount).fill(-1)
  s.regions.forEach((r, k) => {
    const id = r.run !== undefined ? r.run : s.runs.length + k
    for (let i = s.offsets[k]; i < s.offsets[k + 1]; i++) group[s.vertices[i]] = id
  })
  return { s, group }
}

/** A patch cut where the scan's regions part it: each triangle goes with
 *  the region most of its corners are in, the pieces are the connected runs
 *  of one region (or of none), and a piece of fewer than PATCH_LEAST
 *  triangles goes into its neighbour. */
function cutBySegments(g: MeshGraph, tris: Uint32Array, group: Int32Array, across: Int32Array, areas: Float32Array): Uint32Array[] {
  const local = new Map<number, number>()
  tris.forEach((t, i) => local.set(t, i))
  const own = new Int32Array(tris.length)
  for (let i = 0; i < tris.length; i++) {
    const t = tris[i]
    const a = group[g.indices[t * 3]], b = group[g.indices[t * 3 + 1]], c = group[g.indices[t * 3 + 2]]
    own[i] = a === b || a === c ? a : b === c ? b : a >= 0 ? a : b >= 0 ? b : c
  }
  const parent = new Int32Array(tris.length)
  for (let i = 0; i < tris.length; i++) parent[i] = i
  const localAcross = new Int32Array(tris.length * 3).fill(-1)
  for (let i = 0; i < tris.length; i++) {
    const t = tris[i]
    for (let k = 0; k < 3; k++) {
      const o = across[t * 3 + k]
      if (o < 0) continue
      const j = local.get((o / 3) | 0)
      if (j === undefined) continue
      localAcross[i * 3 + k] = j * 3 + (o % 3)
      if (own[i] !== own[j]) continue
      const ri = findRoot(parent, i), rj = findRoot(parent, j)
      if (ri !== rj) parent[ri] = rj
    }
  }
  const localAreas = new Float32Array(tris.length)
  for (let i = 0; i < tris.length; i++) localAreas[i] = areas[tris[i]]
  const label = mergeSmall(labelsOf(parent), localAcross, localAreas, PATCH_LEAST)
  return groupsOf(label).map((ls) => Uint32Array.from(ls, (i) => tris[i]))
}

interface Fitted {
  shape: FaceShape
  sigma: number
  area: number
  centroid: Vec3
  normal: Vec3
}

/** The surface fits over one patch at a time, the patch's own normals per
 *  vertex (its triangles' alone, so a vertex on a crease is not bent by the
 *  face across it). */
class Fitter {
  private pn: Float32Array
  constructor(private g: MeshGraph, private tN: Float32Array, private tA: Float32Array, private noise: number) {
    this.pn = new Float32Array(g.vertexCount * 3)
  }

  /** The simplest surface that holds over the triangles. `quick`: on fewer
   *  points, and a cylinder or a sphere only — the join's question. */
  fit(tris: Uint32Array, quick = false): Fitted {
    const { g, tN, tA, pn } = this
    const p = g.positions
    let area = 0
    const c: Vec3 = [0, 0, 0]
    const n: Vec3 = [0, 0, 0]
    const vs: number[] = []
    for (const t of tris) {
      for (let k = 0; k < 3; k++) {
        const v = g.indices[t * 3 + k]
        pn[v * 3] = pn[v * 3 + 1] = pn[v * 3 + 2] = 0
      }
    }
    for (const t of tris) {
      const a = tA[t]
      area += a
      for (let k = 0; k < 3; k++) {
        const v = g.indices[t * 3 + k]
        if (pn[v * 3] === 0 && pn[v * 3 + 1] === 0 && pn[v * 3 + 2] === 0) vs.push(v)
        for (let j = 0; j < 3; j++) {
          pn[v * 3 + j] += a * tN[t * 3 + j] + 1e-30
          c[j] += (a * p[v * 3 + j]) / 3
        }
      }
      for (let j = 0; j < 3; j++) n[j] += a * tN[t * 3 + j]
    }
    for (const v of vs) {
      const u = unit3([pn[v * 3], pn[v * 3 + 1], pn[v * 3 + 2]])
      pn[v * 3] = u[0]
      pn[v * 3 + 1] = u[1]
      pn[v * 3 + 2] = u[2]
    }
    const centroid: Vec3 = area > 0 ? [c[0] / area, c[1] / area, c[2] / area] : [p[vs[0] * 3], p[vs[0] * 3 + 1], p[vs[0] * 3 + 2]]
    const normal = unit3(n)
    const step = Math.max(1, vs.length / (quick ? QUICK_SAMPLE : FIT_SAMPLE))
    const sample: number[] = []
    for (let i = 0; i < vs.length; i += step) sample.push(vs[Math.floor(i)])
    const base = { area, centroid, normal }
    const tol = (r: number) => Math.max(FIT_TOL, FIT_NOISE * this.noise, FIT_SHARE * r)
    const flat = fitPlaneTLS(p, sample)
    const flatSigma = flat ? rmsOver(p, sample, (x, y, z) => planeResidual(flat, x, y, z)) : Infinity
    if (flat && flatSigma <= tol(0)) {
      const s = flat.nx * normal[0] + flat.ny * normal[1] + flat.nz * normal[2] >= 0 ? 1 : -1
      return { ...base, sigma: flatSigma, shape: { kind: 'plane', point: centroid, normal: [s * flat.nx, s * flat.ny, s * flat.nz] } }
    }
    if (sample.length < 12) return { ...base, sigma: flatSigma, shape: { kind: 'freeform' } }
    const big = ROUND_MAX_OF_DIAG * g.bboxDiag

    // The three round surfaces, each held to its tolerance.
    let cyl: { shape: FaceShape; sigma: number } | null = null
    const axis = axisFromNormals(pn, sample)
    if (axis) {
      const start = fitCylinderOnAxis(p, sample, axis)
      const cy = start && refineCylinderGeometric(p, sample, start, 30)
      if (cy && cy.r > 0 && cy.r < big) {
        const sigma = rmsOver(p, sample, (x, y, z) => cylinderResidual(cy, x, y, z))
        if (sigma <= tol(cy.r)) {
          const ax: Vec3 = [cy.ax, cy.ay, cy.az]
          const { inward, arcDeg } = roundOf(p, pn, sample, [cy.px, cy.py, cy.pz], ax)
          cyl = { sigma, shape: { kind: 'cylinder', point: [cy.px, cy.py, cy.pz], axis: ax, radius: cy.r, inward, arcDeg } }
        }
      }
    }
    let cone: { shape: FaceShape; sigma: number } | null = null
    const cAxis = quick ? null : coneAxisFromNormals(pn, sample)
    if (cAxis) {
      const start = fitConeOnAxis(p, sample, cAxis)
      const fit = start && fitConeClipped(p, sample, start, 0)
      if (fit && fit.cone.r > 0 && fit.cone.r < big && fit.sigma <= tol(fit.cone.r)) {
        const k = fit.cone
        const half = Math.abs(k.phi) / DEG
        if (half >= CONE_LEAST_DEG && half < 80) {
          const ax: Vec3 = [k.ax, k.ay, k.az]
          const { inward, arcDeg } = roundOf(p, pn, sample, [k.px, k.py, k.pz], ax)
          cone = { sigma: fit.sigma, shape: { kind: 'cone', point: [k.px, k.py, k.pz], axis: ax, radius: k.r, halfAngleDeg: half, inward, arcDeg } }
        }
      }
    }
    let ball: { shape: FaceShape; sigma: number } | null = null
    const sph = fitSphereClipped(p, sample, 0)
    if (sph && sph.sphere.r < big && sph.sigma <= tol(sph.sphere.r)) {
      const s = sph.sphere
      let out = 0
      for (const v of sample) out += pn[v * 3] * (p[v * 3] - s.cx) + pn[v * 3 + 1] * (p[v * 3 + 1] - s.cy) + pn[v * 3 + 2] * (p[v * 3 + 2] - s.cz)
      ball = { sigma: sph.sigma, shape: { kind: 'sphere', center: [s.cx, s.cy, s.cz], radius: s.r, inward: out < 0 } }
    }
    // The simplest that holds: a sphere over a cylinder that fits no better,
    // a cylinder over a cone unless the cone is clearly nearer.
    let pick = cyl
    if (cone && (!pick || cone.sigma < CONE_OVER_CYLINDER * pick.sigma)) pick = cone
    if (ball && (!pick || ball.sigma <= pick.sigma)) pick = ball
    if (pick && flatSigma >= ROUND_OVER_FLAT * pick.sigma) return { ...base, sigma: pick.sigma, shape: pick.shape }
    return { ...base, sigma: flatSigma, shape: { kind: 'freeform' } }
  }
}

/** Whether a round face's normals point at its axis, and how far round the
 *  axis it reaches, degrees (in steps of 360 / ARC_BINS). */
function roundOf(p: Float32Array, pn: Float32Array, vs: number[], point: Vec3, axis: Vec3): { inward: boolean; arcDeg: number } {
  const a = unit3(axis)
  const ref = Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]
  const e1 = unit3([a[1] * ref[2] - a[2] * ref[1], a[2] * ref[0] - a[0] * ref[2], a[0] * ref[1] - a[1] * ref[0]])
  const e2: Vec3 = [a[1] * e1[2] - a[2] * e1[1], a[2] * e1[0] - a[0] * e1[2], a[0] * e1[1] - a[1] * e1[0]]
  const bins = new Uint8Array(ARC_BINS)
  let out = 0
  for (const v of vs) {
    const x = p[v * 3] - point[0], y = p[v * 3 + 1] - point[1], z = p[v * 3 + 2] - point[2]
    const t = x * a[0] + y * a[1] + z * a[2]
    const rx = x - t * a[0], ry = y - t * a[1], rz = z - t * a[2]
    out += pn[v * 3] * rx + pn[v * 3 + 1] * ry + pn[v * 3 + 2] * rz
    const ang = Math.atan2(rx * e2[0] + ry * e2[1] + rz * e2[2], rx * e1[0] + ry * e1[1] + rz * e1[2])
    bins[Math.min(ARC_BINS - 1, Math.floor(((ang + Math.PI) / (2 * Math.PI)) * ARC_BINS))] = 1
  }
  let filled = 0
  for (const b of bins) filled += b
  return { inward: out < 0, arcDeg: (filled * 360) / ARC_BINS }
}
