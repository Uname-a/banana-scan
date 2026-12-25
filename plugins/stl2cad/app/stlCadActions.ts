// SPDX-License-Identifier: AGPL-3.0-only
// What the STL to CAD panel's buttons and the agent's commands do: find the
// faces of the mesh on screen, build the solid, save it as STEP. The panel
// and the commands go through the same functions, so an agent sees what a
// person would.

import { wordsOf } from '../../../src/i18n'
import { saveBuilt, textBytes, type BuiltFile } from '../../../src/app/exports'
import type { SceneManager } from '../../../src/viewer/SceneManager'
import { useStore } from '../../../src/state/store'
import { stlCadClient } from '../worker/stlCadClient'
import type { Rigid } from '../../../src/core/deviation/rigid'
import { MOST_TRIANGLES } from '../core/faces'
import { facesFit, movedSurface } from '../core/keptFaces'
import { movedClosing } from '../core/openings'
import { useStlCad, type FoundFaces } from '../state/stlCadStore'
import { msg } from '../words'
import { withPatches, workMesh } from './workMesh'

/** Find the faces of the mesh on screen. Resolves to the faces, or null when
 *  there was no mesh or it failed (the store's error says why). */
export async function findFaces(scene: SceneManager | null): Promise<FoundFaces | null> {
  const st = useStlCad.getState()
  const mesh = workMesh(scene)
  if (!mesh) {
    st.setError(msg('stl2cad.error.noMesh'))
    return null
  }
  if (mesh.indices.length / 3 > MOST_TRIANGLES) {
    st.setError(msg('stl2cad.error.large', { n: mesh.indices.length / 3, most: MOST_TRIANGLES }))
    return null
  }
  st.setError(null)
  st.setRunning('find')
  let found: FoundFaces | null = null
  try {
    const answer = await stlCadClient().find(mesh.positions, mesh.indices, { smoothDeg: st.smoothDeg, tolerance: st.tolerance ?? undefined })
    found = { faceOf: answer.faceOf, faces: answer.faces, tolerance: answer.tolerance, smoothDeg: answer.smoothDeg, seconds: answer.seconds, edits: 0, of: mesh.indices }
    stlCadClient().nowHolds(found)
  } catch (e) {
    useStlCad.getState().setError(wordsOf(e))
  } finally {
    // Before the step is made: the history refuses one while it runs.
    useStlCad.getState().setRunning(null)
  }
  if (found) useStlCad.getState().setFound(found)
  return found
}

/** Build the solid from the faces found. Resolves to the report, or null. */
export async function buildSolid(scene: SceneManager | null) {
  const st = useStlCad.getState()
  const mesh = workMesh(scene)
  if (!st.found || !mesh || mesh.indices !== st.found.of) {
    st.setError(msg('stl2cad.error.noFaces'))
    return null
  }
  st.setError(null)
  st.setRunning('build')
  try {
    await stlCadClient().hold(mesh, st.found)
    const answer = await stlCadClient().build()
    useStlCad.getState().setSolid({ report: answer.report, step: answer.step, mesh: answer.mesh })
    return answer.report
  } catch (e) {
    useStlCad.getState().setError(wordsOf(e))
    return null
  } finally {
    useStlCad.getState().setRunning(null)
  }
}

/** Stop what the workspace is at, whichever it is; whether it was at anything.
 *  Faces and openings stay as they were. A solid built before goes with the
 *  worker that held it, and is said to be gone where it is asked for. */
export function stopWork(): boolean {
  if (useStlCad.getState().running === null) return false
  stlCadClient().stop()
  return true
}

/** The file's name without its extension, for the STEP's. */
function baseName(): string {
  const name = useStore.getState().fileName ?? 'part'
  return name.replace(/\.[^.]+$/, '') || 'part'
}

/** The solid as a STEP file, not yet saved; null with no solid, or with one
 *  whose file did not read back as it. */
export async function stepFile(): Promise<BuiltFile | null> {
  const st = useStlCad.getState()
  if (!st.solid?.report.ok) {
    st.setError(msg('stl2cad.error.noSolid'))
    return null
  }
  if (!st.solid.step?.ok) {
    st.setError(st.solid.step?.why ?? msg('stl2cad.error.solidGone'))
    return null
  }
  st.setRunning('step')
  try {
    const answer = await stlCadClient().step()
    if (answer.text === null) {
      useStlCad.getState().setError(msg('stl2cad.error.solidGone'))
      return null
    }
    const name = `${baseName()}.step`
    return { name, mimeType: 'model/step', bytes: textBytes(answer.text), status: msg('stl2cad.saved', { name }) }
  } catch (e) {
    useStlCad.getState().setError(wordsOf(e))
    return null
  } finally {
    useStlCad.getState().setRunning(null)
  }
}

export async function saveStep(): Promise<void> {
  const file = await stepFile()
  if (file) saveBuilt(file)
}

/** The mesh read again, or another put in its place: the faces stay where
 *  they are this one's too — an undo across an edit of the mesh brings back
 *  the mesh they were found on as a fresh read of it — and go where not. */
export function meshPutInPlace(scene: SceneManager | null): void {
  const { found, closed, offer } = useStlCad.getState()
  const mesh = scene?.scanMesh()
  if (offer && offer.of !== mesh?.indices) useStlCad.setState({ offer: null })
  const of = closed?.of ?? found?.of
  if (!of || mesh?.indices === of) return
  if (!mesh) return meshGone()
  if (closed && !(closed.of.length === mesh.indices.length && closed.of.every((v, i) => v === mesh.indices[i]))) return meshGone()
  const now = closed && withPatches(mesh.indices, closed.closing)
  const indices = now?.indices ?? mesh.indices
  if (found && !facesFit(found, mesh.positions, indices)) return meshGone()
  useStlCad.setState({ closed: now, found: found && { ...found, of: indices }, solid: null })
}

/** The mesh was moved, in an alignment: its faces move with it. The solid
 *  stands where the mesh was, and goes. */
export function meshMoved(scene: SceneManager | null, by: Rigid): void {
  const { found, closed, solid, show } = useStlCad.getState()
  const mesh = scene?.scanMesh()
  if (!mesh || (!found && !closed)) return
  // The patches are by the mesh's own vertices, and go with them.
  const now = closed && { ...closed, of: mesh.indices, closing: movedClosing(closed.closing, by) }
  if (!found) return useStlCad.setState({ closed: now, offer: null })
  const faces = found.faces.map((f) => ({ ...f, surface: movedSurface(f.surface, by) }))
  useStlCad.setState({
    offer: null,
    closed: now,
    found: { ...found, faces, of: now?.indices ?? mesh.indices },
    solid: null,
    note: solid ? msg('stl2cad.moved') : null,
    show: show === 'mesh' ? show : 'faces',
  })
}

/** The mesh went: what was found on it goes too. */
export function meshGone(): void {
  useStlCad.getState().reset()
  void stlCadClient().forget().catch(() => undefined)
}
