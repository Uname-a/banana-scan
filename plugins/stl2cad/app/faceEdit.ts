// SPDX-License-Identifier: AGPL-3.0-only
// Selecting triangles of the faces found and editing the faces by hand: what
// the viewport's clicks, the panel's card and the agent's commands do.

import { sentences, wordsOf, type Words } from '../../../src/i18n'
import { boundLength } from '../../../src/app/useUnits'
import { usePrefs } from '../../../src/state/prefsStore'
import type { SceneManager } from '../../../src/viewer/SceneManager'
import type { EditFault, EditNote, FaceEdit, PickUnit } from '../core/edit'
import type { Surface } from '../core/surfaces'
import { EDIT_ACTION, useStlCad, type FoundFaces } from '../state/stlCadStore'
import { stlCadClient } from '../worker/stlCadClient'
import { msg } from '../words'
import { surfaceWords } from './surfaceWords'
import { workMesh } from './workMesh'

const NONE = new Uint32Array(0)

/** The mesh and its faces, handed to the worker if it has others. Null when
 *  no faces stand for the mesh on screen. */
async function held(scene: SceneManager | null): Promise<FoundFaces | null> {
  const found = useStlCad.getState().found
  const mesh = workMesh(scene)
  if (!found || !mesh || mesh.indices !== found.of) return null
  await stlCadClient().hold(mesh, found)
  return found
}

/** The faces' ids the triangles lie on, −1 for none, ascending. */
export function facesOf(found: FoundFaces, triangles: ArrayLike<number>): number[] {
  const seen = new Set<number>()
  for (let i = 0; i < triangles.length; i++) seen.add(found.faceOf[triangles[i]])
  return [...seen].sort((a, b) => a - b)
}

/** The one face the selection is exactly, or null. */
export function wholeFace(found: FoundFaces | null, selected: Uint32Array): number | null {
  if (!found || selected.length === 0) return null
  const [f, ...more] = facesOf(found, selected)
  return more.length === 0 && f >= 0 && found.faces[f].triangles === selected.length ? f : null
}

/** How many of the triangles are on no face. */
export const looseCount = (found: FoundFaces): number => found.faceOf.length - found.faces.reduce((n, f) => n + f.triangles, 0)

/** How many triangles a face has on average, or an exact one by itself, for it
 *  to say anything, and how many exact ones there are beside a freeform face:
 *  a scan cut flat at its foot has one. */
const MANY = 20
const EXACT_FACES = 3

/** Whether the faces found speak for a CAD part, whatever its triangles looked
 *  like: a handful, each of many triangles. A threaded rod has next to no two
 *  neighbours in one plane, as a scan has, nor has a part that is mostly one
 *  freeform face; but no scan has many triangles on one exact surface. */
export function readsAsCad(found: FoundFaces): boolean {
  if (found.faces.length === 0 || found.faceOf.length < MANY * found.faces.length) return false
  const exact = found.faces.filter((f) => f.surface.kind !== 'freeform')
  return exact.length === found.faces.length || exact.filter((f) => f.triangles >= MANY).length >= EXACT_FACES
}

/** The triangles of one or more faces, ascending. */
export function trianglesOf(found: FoundFaces, faces: Iterable<number>): Uint32Array {
  const want = new Set(faces)
  const out: number[] = []
  for (let t = 0; t < found.faceOf.length; t++) if (want.has(found.faceOf[t])) out.push(t)
  return Uint32Array.from(out)
}

/** The selection with these added — or, all in it already, taken from it. */
export function toggled(selected: Uint32Array, triangles: Uint32Array): Uint32Array {
  const has = new Set(selected)
  if (triangles.every((t) => has.has(t))) for (const t of triangles) has.delete(t)
  else for (const t of triangles) has.add(t)
  return Uint32Array.from(has).sort()
}

/** What a click on a triangle takes by the unit chosen. */
export async function reach(scene: SceneManager | null, triangle: number, unit: PickUnit): Promise<Uint32Array | null> {
  const found = useStlCad.getState().found
  if (!found) return null
  if (unit === 'triangle') return Uint32Array.of(triangle)
  if (unit === 'face' && found.faceOf[triangle] >= 0) return trianglesOf(found, [found.faceOf[triangle]])
  return (await held(scene)) ? stlCadClient().reach({ triangle, unit }) : null
}

/** A click on a triangle: it names the face the selection goes to, or it
 *  selects. */
export async function clickTriangle(scene: SceneManager | null, triangle: number, additive: boolean): Promise<void> {
  const st = useStlCad.getState()
  if (!st.found || st.running) return
  if (st.adding) {
    const face = st.found.faceOf[triangle]
    if (face >= 0) await editFaces(scene, { op: 'add', triangles: st.selected, face })
    return
  }
  try {
    const got = await reach(scene, triangle, st.unit)
    const now = useStlCad.getState()
    // The faces may have changed while the worker looked.
    if (!got || now.found !== st.found || now.running) return
    now.setSelected(additive ? toggled(now.selected, got) : got)
  } catch (e) {
    useStlCad.getState().setError(wordsOf(e))
  }
}

/** The selection grown over smooth edges. */
export async function growSelection(scene: SceneManager | null): Promise<void> {
  const st = useStlCad.getState()
  if (st.selected.length === 0 || st.running) return
  try {
    if (!(await held(scene))) return
    const got = await stlCadClient().reach({ triangles: st.selected, smoothDeg: st.smoothDeg })
    if (useStlCad.getState().found === st.found) useStlCad.getState().setSelected(got)
  } catch (e) {
    useStlCad.getState().setError(wordsOf(e))
  }
}

const FAULTS: Record<EditFault, Words> = {
  nothing: msg('stl2cad.edit.fault.nothing'),
  noFace: msg('stl2cad.edit.fault.noFace'),
  noFit: msg('stl2cad.edit.fault.noFit'),
}

/** What an edit came to: the surface its face lies on and how closely. */
function editNote(edit: FaceEdit, found: FoundFaces, note: EditNote): Words | null {
  if ((edit.op !== 'make' && edit.op !== 'add') || note.touched.length === 0) return null
  const len = boundLength(usePrefs.getState().units)
  const words = (s: Surface) => surfaceWords(s, (mm) => len.fmt(mm, 3))
  const { surface } = found.faces[note.touched[0]]
  // In pieces, each has its own farthest vertex: the farthest of all is said.
  const off = Math.max(...note.touched.map((f) => found.faces[f].error))
  const tolerance = len.fmt(found.tolerance, 4)
  const parts: Words[] = []
  if (surface.kind !== 'freeform') {
    const params = { surface: words(surface), off: len.fmt(off, 4) }
    parts.push(off <= found.tolerance ? msg('stl2cad.edit.did.held', params) : msg('stl2cad.edit.did.off', { ...params, tolerance }))
  } else if (note.nearest) {
    parts.push(msg('stl2cad.edit.did.nearest', { tolerance, surface: msg(`stl2cad.edit.kind.${note.nearest.kind}`), off: len.fmt(note.nearest.off, 4) }))
  } else parts.push(msg('stl2cad.edit.did.freeform'))
  if (edit.op === 'make' && note.touched.length > 1) parts.push(msg('stl2cad.edit.did.pieces', { n: note.touched.length }))
  return sentences(parts)
}

export interface EditDone {
  found: FoundFaces
  note: EditNote
}

/** Make an edit: one step of the undo history. Null when it was not made;
 *  the store's error says why. */
export async function editFaces(scene: SceneManager | null, edit: FaceEdit): Promise<EditDone | null> {
  const st = useStlCad.getState()
  if (st.running) return null
  if (!st.found) {
    st.setError(msg('stl2cad.error.noFaces'))
    return null
  }
  st.setError(null)
  st.setRunning('edit')
  let done: (EditDone & { selected: Uint32Array }) | null = null
  try {
    const before = await held(scene)
    if (!before) throw new Error('The faces are of another mesh.')
    const answer = await stlCadClient().edit(edit)
    if (answer.fault !== null) {
      useStlCad.getState().setError(FAULTS[answer.fault])
      return null
    }
    const found: FoundFaces = { ...before, faceOf: answer.faceOf, faces: answer.faces, edits: before.edits + 1 }
    stlCadClient().nowHolds(found)
    // A face made stays selected, to be looked at; what was given away or
    // taken out does not.
    done = { found, note: answer.note, selected: edit.op === 'make' ? trianglesOf(found, answer.note.touched) : NONE }
  } catch (e) {
    useStlCad.getState().setError(wordsOf(e))
  } finally {
    // Before the step is made: the history refuses one while it runs.
    useStlCad.getState().setRunning(null)
  }
  if (!done) return null
  useStlCad.getState()[EDIT_ACTION[edit.op]]({ found: done.found, note: editNote(edit, done.found, done.note), selected: done.selected })
  return { found: done.found, note: done.note }
}
