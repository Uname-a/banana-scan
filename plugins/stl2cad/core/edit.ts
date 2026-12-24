// SPDX-License-Identifier: AGPL-3.0-only
// The faces found, changed by hand: triangles made into a face of their own
// (which merges the faces they came from), given to a face, taken out of
// theirs, and loose ones given to the face beside them that holds them best.
// Pure: a finding and the mesh in, another finding out, the first untouched.
//
// Whatever the edit, a face stays one piece joined over edges: the solid is
// built from faces with one outline each, so a face that falls into pieces
// becomes as many faces on the same surface.

import { triangleAdjacency, triangleNormals } from '../../../src/core/geometry/triangleAdjacency'
import type { FaceFinding, FoundFace } from './faces'
import { covering, fitHelicoid } from './helicoid'
import { SURFACE_KINDS, fitAxialAs, fitPlane, fitSphere, fitTorusPatch, maxDistance, surfaceNormal, type Surface, type SurfaceKind } from './surfaces'

export type FaceEdit =
  /** The triangles, one new face; `auto` takes the simplest surface that
   *  holds them. Whole faces' triangles merge the faces. */
  | { op: 'make'; triangles: Uint32Array; kind: SurfaceKind | 'auto' }
  /** The triangles go over to a face, which keeps its kind. */
  | { op: 'add'; triangles: Uint32Array; face: number }
  /** The triangles leave their faces and are on none. */
  | { op: 'remove'; triangles: Uint32Array }
  /** Every loose triangle goes to the face beside it that holds it best. */
  | { op: 'absorb' }

/** What an edit did, for the words about it. */
export interface EditNote {
  /** The faces it made or changed, by their new ids. */
  touched: number[]
  /** `auto` found no surface within the tolerance: the nearest one, and how
   *  far off it was. */
  nearest: { kind: SurfaceKind; off: number } | null
  /** Triangles on no face after it. */
  loose: number
}

/** Why an edit was not made. */
export type EditFault = 'nothing' | 'noFace' | 'noFit'
export type EditResult = { ok: true; finding: FaceFinding; note: EditNote } | { ok: false; fault: EditFault }

/** The mesh with what every edit reads off it, worked out once. */
export interface EditMesh {
  positions: Float32Array
  indices: Uint32Array
  normals: Float64Array
  across: Int32Array
}

export function editMesh(positions: Float32Array, indices: Uint32Array): EditMesh {
  return { positions, indices, normals: triangleNormals(positions, indices), across: triangleAdjacency(positions, indices).across }
}

const areaOf = ({ positions: p, indices }: EditMesh, t: number): number => {
  const a = 3 * indices[3 * t], b = 3 * indices[3 * t + 1], c = 3 * indices[3 * t + 2]
  const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2]
  const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2]
  return 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx)
}

const verticesOf = (m: EditMesh, triangles: ArrayLike<number>): Uint32Array => {
  const seen = new Set<number>()
  for (let i = 0; i < triangles.length; i++) for (let c = 0; c < 3; c++) seen.add(m.indices[3 * triangles[i] + c])
  return Uint32Array.from(seen)
}

/** The triangles on no face, but for those with no area, which no edit can
 *  use and the solid does not miss. */
export function looseTriangles(indices: Uint32Array, normals: Float64Array, faceOf: Int32Array): number {
  let n = 0
  for (let t = 0; t < faceOf.length && 3 * t < indices.length; t++) {
    if (faceOf[t] < 0 && normals[3 * t] ** 2 + normals[3 * t + 1] ** 2 + normals[3 * t + 2] ** 2 > 0.5) n++
  }
  return n
}

/** The best surface of one kind through the triangles, however far off;
 *  null where none can be fitted. */
export function fitKind(kind: SurfaceKind, m: EditMesh, triangles: ArrayLike<number>): Surface | null {
  const { positions, indices, normals } = m
  const verts = verticesOf(m, triangles)
  switch (kind) {
    case 'plane': {
      const plane = fitPlane(positions, verts)
      return plane && { kind, plane }
    }
    case 'cylinder':
    case 'cone':
      return fitAxialAs(kind, positions, indices, normals, triangles, verts)
    case 'sphere': {
      const sphere = fitSphere(positions, verts)
      return sphere && { kind, sphere }
    }
    case 'torus': {
      // The normals at the vertices, over the triangles in hand alone.
      const at = new Float32Array(positions.length)
      for (let i = 0; i < triangles.length; i++) {
        const t = triangles[i]
        const a = areaOf(m, t)
        for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) at[3 * indices[3 * t + c] + k] += a * normals[3 * t + k]
      }
      for (const v of verts) {
        const l = Math.hypot(at[3 * v], at[3 * v + 1], at[3 * v + 2])
        if (l > 0) for (let k = 0; k < 3; k++) at[3 * v + k] /= l
      }
      const s = fitTorusPatch(positions, at, verts)
      return s?.kind === 'torus' ? s : null
    }
    case 'helix': {
      const helix = fitHelicoid(positions, indices, normals, triangles, verts)
      return helix && { kind, helix }
    }
    case 'freeform':
      return { kind }
  }
}

/** The kinds in the order they are tried: a simpler surface that holds the
 *  vertices goes before one with more freedoms, which would hold them too. */
const SIMPLEST_FIRST = SURFACE_KINDS.filter((k) => k !== 'freeform')
/** How many vertices each kind needs before holding them says anything. */
const ENOUGH: Record<SurfaceKind, number> = { plane: 3, cylinder: 8, cone: 10, sphere: 7, torus: 12, helix: 14, freeform: 0 }

/** Whether the triangles face the way the surface does where they lie. A big
 *  flat face has vertices only round its rim, and a torus can pass through
 *  them all and through a round's besides. Slivers face anyhow: a hundredth
 *  of the area may. */
function facesAlong(s: Surface, m: EditMesh, triangles: ArrayLike<number>): boolean {
  let all = 0, off = 0
  for (let i = 0; i < triangles.length; i++) {
    const t = triangles[i]
    const [x, y, z] = [0, 1, 2].map((k) => (m.positions[3 * m.indices[3 * t] + k] + m.positions[3 * m.indices[3 * t + 1] + k] + m.positions[3 * m.indices[3 * t + 2] + k]) / 3)
    const a = areaOf(m, t)
    const n = surfaceNormal(s, x, y, z)
    all += a
    if (!n || Math.abs(n[0] * m.normals[3 * t] + n[1] * m.normals[3 * t + 1] + n[2] * m.normals[3 * t + 2]) < FACING) off += a
  }
  return off <= 0.01 * all
}
/** 45°: a round cut into eight has facets that turn by 22.5° at their rims. */
const FACING = Math.SQRT1_2

function fitAuto(m: EditMesh, triangles: ArrayLike<number>, tol: number): { surface: Surface; nearest: EditNote['nearest'] } {
  const verts = verticesOf(m, triangles)
  let nearest: EditNote['nearest'] = null
  for (const kind of SIMPLEST_FIRST) {
    if (verts.length < ENOUGH[kind]) continue
    const s = fitKind(kind, m, triangles)
    if (!s) continue
    const off = maxDistance(s, m.positions, verts)
    if (!facesAlong(s, m, triangles)) continue
    if (off <= tol) return { surface: s, nearest: null }
    if (!nearest || off < nearest.off) nearest = { kind, off }
  }
  return { surface: { kind: 'freeform' }, nearest }
}

/** The triangles in pieces joined over edges, largest first. */
export function piecesOf(across: Int32Array, triangles: Iterable<number>): number[][] {
  const left = new Set(triangles)
  const out: number[][] = []
  for (const seed of left) {
    left.delete(seed)
    const piece = [seed]
    for (let i = 0; i < piece.length; i++) {
      for (let k = 0; k < 3; k++) {
        const o = across[3 * piece[i] + k]
        const t = o < 0 ? -1 : Math.floor(o / 3)
        if (t >= 0 && left.delete(t)) piece.push(t)
      }
    }
    out.push(piece)
  }
  return out.sort((a, b) => b.length - a.length)
}

interface Draft {
  surface: Surface
  triangles: Uint32Array
  /** The face as it was, where nothing of it changed. */
  was: FoundFace | null
  touched: boolean
}

export function editFaces(m: EditMesh, found: FaceFinding, edit: FaceEdit): EditResult {
  const { positions, across } = m
  const faceOf = found.faceOf.slice()
  const count = found.faces.length
  // Each face's surface after the edit; a new face comes after the old.
  const surfaces: Surface[] = found.faces.map((f) => f.surface)
  const touched = new Set<number>()
  const changed = new Set<number>()
  let nearest: EditNote['nearest'] = null
  const take = (triangles: Uint32Array, to: number): boolean => {
    let any = false
    for (const t of triangles) {
      if (t >= faceOf.length || faceOf[t] === to) continue
      if (faceOf[t] >= 0) changed.add(faceOf[t])
      faceOf[t] = to
      any = true
    }
    return any
  }

  switch (edit.op) {
    case 'make': {
      const list = edit.triangles.filter((t) => t < faceOf.length)
      if (list.length === 0) return { ok: false, fault: 'nothing' }
      if (edit.kind === 'auto') {
        const got = fitAuto(m, list, found.tolerance)
        surfaces.push(got.surface)
        nearest = got.nearest
      } else {
        const s = fitKind(edit.kind, m, list)
        if (!s) return { ok: false, fault: 'noFit' }
        surfaces.push(s)
      }
      take(list, count)
      changed.add(count)
      touched.add(count)
      break
    }
    case 'add': {
      const face = found.faces[edit.face]
      if (!face) return { ok: false, fault: 'noFace' }
      if (!take(edit.triangles, edit.face)) return { ok: false, fault: 'nothing' }
      changed.add(edit.face)
      touched.add(edit.face)
      const all: number[] = []
      for (let t = 0; t < faceOf.length; t++) if (faceOf[t] === edit.face) all.push(t)
      surfaces[edit.face] = closest(m, face.surface, fitKind(face.surface.kind, m, all), all)
      break
    }
    case 'remove':
      if (!take(edit.triangles, -1)) return { ok: false, fault: 'nothing' }
      for (const f of changed) touched.add(f)
      break
    case 'absorb': {
      const off = (f: number, t: number) => (surfaces[f].kind === 'freeform' ? found.tolerance : maxDistance(surfaces[f], positions, verticesOf(m, [t])))
      // Outward from the faces, the closest fit first, so that a triangle
      // is offered to every face that reaches it before one far off has it.
      let edge: { t: number; f: number; off: number }[] = []
      const offer = (t: number) => {
        for (let k = 0; k < 3; k++) {
          const o = across[3 * t + k]
          const f = o < 0 ? -1 : faceOf[Math.floor(o / 3)]
          if (f >= 0) edge.push({ t, f, off: off(f, t) })
        }
      }
      for (let t = 0; t < faceOf.length; t++) if (faceOf[t] < 0) offer(t)
      let any = false
      while (edge.length > 0) {
        edge.sort((a, b) => a.off - b.off)
        const round = edge
        edge = []
        const reached: number[] = []
        // Those a surface holds first; the rest only once none is left.
        const limit = Math.max(found.tolerance, round[0].off)
        for (const e of round) {
          if (faceOf[e.t] >= 0) continue
          if (e.off > limit) {
            edge.push(e)
            continue
          }
          faceOf[e.t] = e.f
          changed.add(e.f)
          touched.add(e.f)
          any = true
          reached.push(e.t)
        }
        for (const t of reached) {
          for (let k = 0; k < 3; k++) {
            const o = across[3 * t + k]
            const u = o < 0 ? -1 : Math.floor(o / 3)
            if (u >= 0 && faceOf[u] < 0) edge.push({ t: u, f: faceOf[t], off: off(faceOf[t], u) })
          }
        }
      }
      if (!any) return { ok: false, fault: 'nothing' }
      break
    }
  }

  const lists: number[][] = surfaces.map(() => [])
  for (let t = 0; t < faceOf.length; t++) if (faceOf[t] >= 0) lists[faceOf[t]].push(t)
  const drafts: Draft[] = []
  surfaces.forEach((surface, f) => {
    if (lists[f].length === 0) return
    if (!changed.has(f)) {
      drafts.push({ surface, triangles: found.faces[f].triangles, was: found.faces[f], touched: false })
      return
    }
    for (const piece of piecesOf(across, lists[f])) drafts.push({ surface, triangles: Uint32Array.from(piece).sort(), was: null, touched: touched.has(f) })
  })
  const faces = drafts.map((d, id): FoundFace => {
    for (const t of d.triangles) faceOf[t] = id
    if (d.was) return d.was.id === id ? d.was : { ...d.was, id }
    const verts = verticesOf(m, d.triangles)
    const surface: Surface = d.surface.kind === 'helix' ? { kind: 'helix', helix: covering(d.surface.helix, positions, verts) } : d.surface
    let area = 0
    for (const t of d.triangles) area += areaOf(m, t)
    return { id, surface, triangles: d.triangles, area, error: surface.kind === 'freeform' ? 0 : maxDistance(surface, positions, verts) }
  })
  return {
    ok: true,
    finding: { ...found, faceOf, faces },
    note: { touched: drafts.flatMap((d, id) => (d.touched ? [id] : [])), nearest, loose: looseTriangles(m.indices, m.normals, faceOf) },
  }
}

/** Of a face's surface as it was and as fitted again, the one its vertices
 *  lie closer to. */
function closest(m: EditMesh, was: Surface, now: Surface | null, triangles: number[]): Surface {
  if (!now || was.kind === 'freeform') return was
  const verts = verticesOf(m, triangles)
  return maxDistance(now, m.positions, verts) < maxDistance(was, m.positions, verts) ? now : was
}

export type PickUnit = 'face' | 'flat' | 'triangle'

/** The triangles a click on one takes: its face, the flat patch it lies in,
 *  or itself. A loose triangle's face is the loose patch it is in. */
export function reachOf(m: EditMesh, found: FaceFinding, t: number, unit: PickUnit): Uint32Array {
  if (unit === 'triangle') return Uint32Array.of(t)
  const f = found.faceOf[t]
  if (unit === 'face' && f >= 0) return found.faces[f].triangles
  const n = [m.normals[3 * t], m.normals[3 * t + 1], m.normals[3 * t + 2]]
  const p = 3 * m.indices[3 * t]
  const d = n[0] * m.positions[p] + n[1] * m.positions[p + 1] + n[2] * m.positions[p + 2]
  const flat = (u: number) => {
    for (let c = 0; c < 3; c++) {
      const q = 3 * m.indices[3 * u + c]
      if (Math.abs(n[0] * m.positions[q] + n[1] * m.positions[q + 1] + n[2] * m.positions[q + 2] - d) > found.tolerance) return false
    }
    return n[0] * m.normals[3 * u] + n[1] * m.normals[3 * u + 1] + n[2] * m.normals[3 * u + 2] > 0.999
  }
  return spread(m.across, [t], (_, u) => (unit === 'face' ? found.faceOf[u] < 0 : flat(u)))
}

/** The triangles and all that is reached from them over edges no sharper
 *  than `smoothDeg`. */
export function grownOverSmooth(m: EditMesh, triangles: Uint32Array, smoothDeg: number): Uint32Array {
  const least = Math.cos((smoothDeg * Math.PI) / 180)
  const n = m.normals
  return spread(m.across, triangles, (t, u) => n[3 * t] * n[3 * u] + n[3 * t + 1] * n[3 * u + 1] + n[3 * t + 2] * n[3 * u + 2] > least)
}

function spread(across: Int32Array, from: Iterable<number>, on: (t: number, u: number) => boolean): Uint32Array {
  const inside = new Set(from)
  const queue = [...inside]
  for (let i = 0; i < queue.length; i++) {
    for (let k = 0; k < 3; k++) {
      const o = across[3 * queue[i] + k]
      const u = o < 0 ? -1 : Math.floor(o / 3)
      if (u < 0 || inside.has(u) || !on(queue[i], u)) continue
      inside.add(u)
      queue.push(u)
    }
  }
  return Uint32Array.from(queue).sort()
}
