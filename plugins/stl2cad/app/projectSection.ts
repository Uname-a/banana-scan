// SPDX-License-Identifier: AGPL-3.0-only
// i18n-ok-file: lists of the file's field names; what is said on screen goes through msg().
// The STL to CAD workspace's part of a project file, under the key `stl2cad`:
// the patches its openings are closed with, the faces, found and changed by
// hand, and the settings they are found with. The patches' triangles, and
// which face each triangle is on, are members of their own. Both are kept only
// with the scan, which they are about, and shown again only on the mesh they
// were found on: one that is another now — its file changed, or
// read another way — is told of, and its old faces are not drawn on it.
//
// The solid is not kept: it is built again from the faces with a click, and
// is read back as it is. Absent in projects saved before this, and in one
// saved with nothing of it to keep.

import { sceneOf } from '../../../src/commands/host'
import type { ProjectSection } from '../../../src/app/projectSections'
import { array, fields, invalid, isMemberName, object, vector, type RecordValue } from '../../../src/core/project/validation'
import { DEFAULT_SMOOTH_DEG } from '../core/faces'
import { connectivity, facesFit, type KeptFace } from '../core/keptFaces'
import type { Closing, Opening } from '../core/openings'
import type { Surface } from '../core/surfaces'
import { useStlCad, type FoundFaces } from '../state/stlCadStore'
import { msg } from '../words'
import { withPatches } from './workMesh'

interface KeptClosing {
  /** The member with the patches' triangles, by the mesh's vertices, as
   *  uint32. */
  patches: string
  /** The indices of the mesh they were laid on, in one number. */
  connectivity: number
  closed: Opening[]
  left: Opening[]
  stray: number
  size: number
}

interface KeptFound {
  /** The member with each triangle's face, −1 for none, as int32. */
  faceOf: string
  /** The mesh's triangles, and their indices in one number. */
  triangles: number
  connectivity: number
  faces: Omit<KeptFace, 'id'>[]
  tolerance: number
  smoothDeg: number
  seconds: number
  /** The edits by hand since the faces were found. */
  edits: number
}

export interface StlCadPart {
  smoothDeg: number
  /** Null for the tolerance the mesh's size suggests. */
  tolerance: number | null
  /** Left out where the mesh's size suggests it. */
  openingSize?: number
  closed?: KeptClosing
  found?: KeptFound
}

const FACE_OF = 'stl2cad-faces.i32'
const PATCHES = 'stl2cad-patches.u32'
const bytesOf = (a: Int32Array | Uint32Array) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength).slice()

/** The patches as read from a file, checked but for the mesh they are on. */
function closingOf(value: unknown, members: ReadonlyMap<string, Uint8Array>): Closing {
  const path = 'stl2cad.closed'
  const c = object(value, path)
  fields(c, 'connectivity stray', 'number', path)
  positive(c, 'size', path)
  for (const list of ['closed', 'left']) {
    array(c[list], `${path}.${list}`).forEach((x) => {
      const o = object(x, path)
      positive(o, 'across edges', path)
      vector(o.centre, 3, path)
      vector(o.facing, 3, path)
      fields(o, 'flat', 'boolean', path)
    })
  }
  const bytes = typeof c.patches === 'string' && isMemberName(c.patches) ? members.get(c.patches) : undefined
  if (!bytes || bytes.byteLength === 0 || bytes.byteLength % 12 !== 0) invalid(`${path}.patches`)
  const { closed, left, stray, size } = c as unknown as KeptClosing
  return { patches: new Uint32Array(bytes!.slice().buffer), closed, left, stray, size }
}

/** A direction: three numbers, one long. */
function unit(value: unknown, path: string): void {
  vector(value, 3, path)
  const [x, y, z] = value as number[]
  if (Math.abs(Math.hypot(x, y, z) - 1) > 1e-6) invalid(path)
}

function positive(value: RecordValue, names: string, path: string): void {
  fields(value, names, 'number', path)
  for (const n of names.split(' ')) if (!((value[n] as number) > 0)) invalid(`${path}.${n}`)
}

/** A surface as read from a file, checked. */
function surfaceOf(value: unknown, path: string): Surface {
  const s = object(value, path)
  const shape = () => object(s[s.kind as string], `${path}.${String(s.kind)}`)
  switch (s.kind) {
    case 'plane': {
      const p = shape()
      fields(p, 'nx ny nz d', 'number', path)
      unit([p.nx, p.ny, p.nz], path)
      break
    }
    case 'cylinder': {
      const c = shape()
      fields(c, 'px py pz ax ay az', 'number', path)
      positive(c, 'r', path)
      unit([c.ax, c.ay, c.az], path)
      break
    }
    case 'cone': {
      const c = shape()
      vector(c.apex, 3, path)
      unit(c.axis, path)
      positive(c, 'half', path)
      if (!((c.half as number) < Math.PI / 2)) invalid(path)
      break
    }
    case 'sphere': {
      const c = shape()
      fields(c, 'cx cy cz', 'number', path)
      positive(c, 'r', path)
      break
    }
    case 'torus': {
      const c = shape()
      fields(c, 'cx cy cz ax ay az', 'number', path)
      positive(c, 'R r', path)
      unit([c.ax, c.ay, c.az], path)
      break
    }
    case 'helix': {
      const h = shape()
      vector(h.origin, 3, path)
      unit(h.axis, path)
      unit(h.start, path)
      fields(h, 'lead slope r0 r1 t0 t1', 'number', path)
      if (h.lead === 0) invalid(path)
      break
    }
    case 'freeform':
      return { kind: 'freeform' }
    default:
      invalid(`${path}.kind`)
  }
  return s as unknown as Surface
}

/** The part as read from a file, checked, with its member's numbers. */
function partOf(value: unknown, members: ReadonlyMap<string, Uint8Array>): { part: StlCadPart; closing: Closing | null; faceOf: Int32Array | null } {
  const part = object(value, 'stl2cad')
  positive(part, 'smoothDeg', 'stl2cad')
  if (part.tolerance !== null) positive(part, 'tolerance', 'stl2cad')
  if (part.openingSize !== undefined) positive(part, 'openingSize', 'stl2cad')
  const closing = part.closed === undefined ? null : closingOf(part.closed, members)
  if (part.found === undefined) return { part: part as unknown as StlCadPart, closing, faceOf: null }
  const f = object(part.found, 'stl2cad.found')
  positive(f, 'triangles tolerance smoothDeg', 'stl2cad.found')
  fields(f, 'connectivity seconds edits', 'number', 'stl2cad.found')
  const faces = array(f.faces, 'stl2cad.found.faces')
  faces.forEach((x, i) => {
    const path = `stl2cad.found.faces.${i}`
    const face = object(x, path)
    surfaceOf(face.surface, path)
    fields(face, 'triangles area error', 'number', path)
  })
  const bytes = typeof f.faceOf === 'string' && isMemberName(f.faceOf) ? members.get(f.faceOf) : undefined
  if (!bytes || bytes.byteLength !== 4 * (f.triangles as number)) invalid('stl2cad.found.faceOf')
  const faceOf = new Int32Array(bytes!.slice().buffer)
  const count = new Uint32Array(faces.length)
  for (const id of faceOf) {
    if (id < -1 || id >= faces.length) invalid('stl2cad.found.faceOf')
    if (id >= 0) count[id]++
  }
  faces.forEach((x, i) => {
    if ((x as KeptFace).triangles !== count[i]) invalid(`stl2cad.found.faces.${i}.triangles`)
  })
  return { part: part as unknown as StlCadPart, closing, faceOf }
}

export const stlCadSection: ProjectSection<StlCadPart> = {
  key: 'stl2cad',
  collect({ scanSaved, addMember }) {
    const { found, closed, smoothDeg, tolerance, openingSize } = useStlCad.getState()
    const kept = scanSaved ? found : null
    const shut = scanSaved ? closed : null
    if (!kept && !shut && smoothDeg === DEFAULT_SMOOTH_DEG && tolerance === null && openingSize === null) return undefined
    const part: StlCadPart = { smoothDeg, tolerance, ...(openingSize === null ? {} : { openingSize }) }
    if (shut) {
      const { patches, ...rest } = shut.closing
      addMember(PATCHES, bytesOf(patches))
      part.closed = { patches: PATCHES, connectivity: connectivity(shut.of), ...rest }
    }
    if (kept) {
      addMember(FACE_OF, bytesOf(kept.faceOf))
      part.found = {
        faceOf: FACE_OF,
        triangles: kept.faceOf.length,
        connectivity: connectivity(kept.of),
        faces: kept.faces.map(({ surface, triangles, area, error }) => ({ surface, triangles, area, error })),
        tolerance: kept.tolerance,
        smoothDeg: kept.smoothDeg,
        seconds: kept.seconds,
        edits: kept.edits,
      }
    }
    return part
  },
  members: (part) => [...(part.closed ? [part.closed.patches] : []), ...(part.found ? [part.found.faceOf] : [])],
  prepare(value, { members }) {
    const part = value === undefined ? null : partOf(value, members).part
    return () => {
      useStlCad.getState().reset()
      useStlCad.setState({ smoothDeg: part?.smoothDeg ?? DEFAULT_SMOOTH_DEG, tolerance: part?.tolerance ?? null, openingSize: part?.openingSize ?? null })
    }
  },
  restore(value, { manifest, members }) {
    const { part, closing, faceOf } = partOf(value, members)
    if (!manifest.scan) return Promise.resolve()
    const scan = sceneOf()?.scanMesh()
    let mesh = scan
    if (closing && part.closed) {
      const nVerts = (scan?.positions.length ?? 0) / 3
      if (scan && connectivity(scan.indices) === part.closed.connectivity && closing.patches.every((v) => v < nVerts)) {
        const closed = withPatches(scan.indices, closing)
        useStlCad.setState({ closed, show: 'mesh' })
        mesh = { ...scan, indices: closed.indices }
      } else if (!part.found) useStlCad.setState({ error: msg('stl2cad.project.patchesGone'), show: 'mesh' })
    }
    if (!part.found || !faceOf) return Promise.resolve()
    const { connectivity: was, seconds, edits, tolerance, smoothDeg } = part.found
    const faces = part.found.faces.map((f, id) => ({ id, ...f }))
    if (mesh && connectivity(mesh.indices) === was && facesFit({ faceOf, faces, tolerance }, mesh.positions, mesh.indices)) {
      const found: FoundFaces = { faceOf, faces, tolerance, smoothDeg, seconds, edits, of: mesh.indices }
      useStlCad.setState({ found, show: 'faces' })
    } else {
      useStlCad.setState({ closed: null, error: msg('stl2cad.project.noLongerFit', { n: faces.length }), show: 'mesh' })
    }
    return Promise.resolve()
  },
  // Faces found are found again with a click; those changed by hand are not.
  hasContent: () => false,
  holdsWork: () => (useStlCad.getState().found?.edits ?? 0) > 0,
  holds: () => ({ faceEdits: useStlCad.getState().found?.edits ?? 0 }),
  // The faces are read off the mesh at the size it has.
  scaleHolds: () => {
    const n = useStlCad.getState().found?.edits ?? 0
    return n > 0 ? [msg('stl2cad.project.scaleHolds', { n })] : []
  },
  watch: (changed) =>
    useStlCad.subscribe((s, was) => {
      if (s.found !== was.found || s.closed !== was.closed || s.openingSize !== was.openingSize || s.smoothDeg !== was.smoothDeg || s.tolerance !== was.tolerance) changed()
    }),
}
